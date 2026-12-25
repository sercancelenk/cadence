/**
 * Leaving a note (page unmount or switching notes) must land the last typed
 * edit on disk without waiting for the slow typing interval.
 *
 * Unlike the other NotesPage tests this one runs the REAL AppDataProvider and
 * persist queue; only the disk bridge (`window.cadence`) is faked. It pins the
 * ordering between the editor's unmount hand-off and the page-leave flush.
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData, type Note } from '../core/model';
import { ConfirmProvider } from '../components/ui/ConfirmProvider';
import { STRUCTURAL_SAVE_DEBOUNCE_MS } from '../lib/saveTiming';

vi.mock('../components/ui/RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));
vi.mock('../components/ui/Toast', () => ({
  useOptionalToast: () => null,
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() }),
}));
vi.mock('../components/SavedFlash', () => ({ SavedFlashConnected: () => null }));
// Stable identities: a fresh `user` / unlock object per render would re-trigger every effect keyed on them.
const stable = vi.hoisted(() => ({
  account: { user: { id: 'u1' } },
  unlock: { masterKey: null, isUnlocked: false, remember: () => {}, clear: () => {}, read: () => null },
}));
vi.mock('../providers/AccountContext', () => ({ useAccount: () => stable.account }));
vi.mock('../providers/NotesUnlockContext', () => ({
  useNotesUnlock: () => stable.unlock,
}));

import { AppDataProvider, useAppData } from '../providers/AppDataContext';
import { NotesPage } from './NotesPage';

const TS = '2026-01-01T00:00:00.000Z';
const PM = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const mk = (id: string, updatedAt: string): Note => ({
  id,
  title: id,
  body: PM(`body of ${id}`),
  bodyFormat: 'prosemirror',
  bodyPlainText: `body of ${id}`,
  locked: false,
  createdAt: TS,
  updatedAt,
});
const workspace = (): AppData => ({
  ...emptyData(),
  notes: [mk('note-a', '2026-03-01T00:00:00.000Z'), mk('note-b', '2026-02-01T00:00:00.000Z')],
});

type Saved = { notes: Note[] };
let saved: Saved[];

function installCadence() {
  saved = [];
  (window as unknown as { cadence: unknown }).cadence = {
    loadDataResult: vi.fn(async () => ({ ok: true, data: workspace(), writeGeneration: 1 })),
    saveData: vi.fn(async (payload: Saved) => {
      saved.push(JSON.parse(JSON.stringify(payload)) as Saved);
      return { ok: true, writeGeneration: saved.length + 1 };
    }),
  };
}

type TiptapDom = HTMLElement & { editor?: { commands: { insertContent: (c: string) => boolean } } };
const editorDom = (c: HTMLElement) => c.querySelector('.ProseMirror') as TiptapDom | null;
const typeInto = (c: HTMLElement, text: string) => {
  const dom = editorDom(c);
  if (!dom?.editor) throw new Error('editor not mounted');
  dom.editor.commands.insertContent(text);
};
const diskBody = (id: string) => saved.at(-1)?.notes.find((n) => n.id === id)?.body ?? '';
/**
 * How long a flush may take to reach the fake disk. Kept below the shortest
 * save timer the provider runs on its own (the structural debounce), and far
 * below the editor debounce and the typing interval, so a write seen within it
 * can only have come from the flush under test.
 */
const FLUSH_DEADLINE_MS = STRUCTURAL_SAVE_DEBOUNCE_MS - 100;
const flushed = (assertion: () => void) => waitFor(assertion, { timeout: FLUSH_DEADLINE_MS, interval: 10 });

/** The app only renders its routes once the workspace is loaded; do the same here. */
function WhenReady() {
  const { ready } = useAppData();
  return ready ? <NotesPage /> : null;
}

function Elsewhere() {
  return <div data-testid="elsewhere">another page</div>;
}
function GoElsewhere() {
  const navigate = useNavigate();
  return (
    <button type="button" data-testid="leave" onClick={() => navigate('/elsewhere')}>
      leave
    </button>
  );
}

/** The provider outlives the page, as in the app: only NotesPage unmounts when the route changes. */
const mount = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <ConfirmProvider>
        <AppDataProvider>
          <GoElsewhere />
          <Routes>
            <Route path="/notes" element={<WhenReady />} />
            <Route path="/elsewhere" element={<Elsewhere />} />
          </Routes>
        </AppDataProvider>
      </ConfirmProvider>
    </MemoryRouter>,
  );

// jsdom does not implement scrollIntoView; NotesListRow calls it from an animation frame.
const realScrollIntoView = Element.prototype.scrollIntoView;
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});
afterAll(() => {
  Element.prototype.scrollIntoView = realScrollIntoView;
});

describe('NotesPage flush ordering against the real AppDataProvider', () => {
  beforeEach(() => {
    try { localStorage.clear(); } catch { /* ignore */ }
    installCadence();
    // jsdom has no matchMedia; a wide desktop viewport.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    }));
  });
  afterEach(async () => {
    cleanup();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    vi.unstubAllGlobals();
    delete (window as unknown as { cadence?: unknown }).cadence;
  });

  it('writes the last edit when the user navigates to another route (page unmount), without waiting for the typing interval', async () => {
    const view = mount('/notes?id=note-a');
    await waitFor(() => expect(editorDom(view.container)?.textContent).toContain('body of note-a'));
    saved.length = 0;

    act(() => { typeInto(view.container, 'LEAVING '); });
    expect(saved).toHaveLength(0); // still inside the debounce / typing window
    act(() => { fireEvent.click(view.getByTestId('leave')); });
    expect(view.queryByTestId('elsewhere')).not.toBeNull(); // the page is gone, the provider is not
    await flushed(() => expect(diskBody('note-a')).toContain('LEAVING'));

    expect(diskBody('note-b')).toContain('body of note-b');
    expect(saved.at(-1)?.notes).toHaveLength(2);
  });

  it('writes the last edit when another note is selected, without waiting for the typing interval', async () => {
    const view = mount('/notes?id=note-a');
    await waitFor(() => expect(editorDom(view.container)?.textContent).toContain('body of note-a'));
    saved.length = 0;

    act(() => { typeInto(view.container, 'SWITCHING '); });
    expect(saved).toHaveLength(0);
    const row = Array.from(view.container.querySelectorAll('.notes-page__list-item')).find((r) =>
      (r.textContent ?? '').includes('body of note-b'),
    );
    if (!row) throw new Error('no row for note-b');
    act(() => { fireEvent.click(row); });
    await flushed(() => expect(diskBody('note-a')).toContain('SWITCHING'));

    expect(saved.at(-1)?.notes).toHaveLength(2);
  });
});
