/**
 * The Notes page no longer lists archived notes, but an archived note can still
 * be opened by id (`/notes?id=` from global search, `?focus=` from a task
 * backlink). It is then selected while absent from the sidebar, and what the
 * user types into it must land on that note and on no other.
 *
 * The workspace is a small real store driven by the real `patchNote` action, so
 * the assertions are on the resulting data, not on mock call shapes.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useSyncExternalStore } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateNoteGroup } from '../core/actions';
import { emptyData, type AppData, type Note } from '../core/model';
import { ConfirmProvider } from '../components/ui/ConfirmProvider';
import { runBeforeFlushHooks } from '../lib/pendingSaveFlush';

vi.mock('../components/ui/RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));
vi.mock('../components/ui/Toast', () => ({
  useOptionalToast: () => null,
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() }),
}));
vi.mock('../components/SavedFlash', () => ({ SavedFlashConnected: () => null }));
vi.mock('../providers/AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../providers/NotesUnlockContext', () => ({
  useNotesUnlock: () => ({ masterKey: null, isUnlocked: false, remember: () => {}, clear: () => {}, read: () => null }),
}));

// A tiny workspace store standing in for the persisted AppData provider.
const store = vi.hoisted(() => ({
  data: null as unknown as AppData,
  listeners: new Set<() => void>(),
  /** What the archived note held at the end of each flush-to-disk request. */
  flushed: [] as string[],
}));
const setData = (next: AppData) => {
  store.data = next;
  store.listeners.forEach((l) => l());
};

vi.mock('../providers/AppDataContext', async () => {
  const actions = await import('../core/actions');
  const update = (fn: (d: AppData) => AppData) => {
    setData(fn(store.data));
    return true;
  };
  const api = {
    update,
    addNote: () => 'new-note',
    addNoteGroup: () => 'new-group',
    moveNoteGroup: () => true,
    updateNoteGroup: (id: string, p: Parameters<typeof actions.updateNoteGroup>[2]) => update((d) => actions.updateNoteGroup(d, id, p)),
    removeNoteGroup: () => true,
    patchNote: (id: string, p: Parameters<typeof actions.patchNote>[2]) => update((d) => actions.patchNote(d, id, p)),
    replaceNote: () => true,
    removeNote: () => true,
    setNotesLock: () => true,
    flushPendingSave: async () => undefined,
    flushIfPending: async () => {
      // Same contract as the provider: the open editor hands its buffer over first.
      const { runBeforeFlushHooks: run } = await import('../lib/pendingSaveFlush');
      await run();
      store.flushed.push(store.data.notes.find((n) => n.id === 'arch')?.bodyPlainText ?? '');
    },
    getLatestSnapshot: () => store.data,
    linkNoteTodo: () => true,
    unlinkNoteTodo: () => true,
  };
  return {
    useAppDataActions: () => api,
    useAppDataSelector: <T,>(sel: (d: AppData) => T, eq: (a: T, b: T) => boolean = Object.is): T => {
      const snap = useSyncExternalStore(
        (cb) => {
          store.listeners.add(cb);
          return () => store.listeners.delete(cb);
        },
        () => store.data,
      );
      const prev = useRef<T | undefined>(undefined);
      const next = sel(snap);
      if (prev.current === undefined || !eq(prev.current, next)) prev.current = next;
      return prev.current;
    },
    usePersistStatus: () => ({ lastSavedAt: null }),
  };
});

import { NotesPage } from './NotesPage';

const TS = '2026-01-01T00:00:00.000Z';
const PM = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const mk = (id: string, over: Partial<Note> = {}): Note => ({
  id,
  title: id,
  body: PM(`body of ${id}`),
  bodyFormat: 'prosemirror',
  bodyPlainText: `body of ${id}`,
  locked: false,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});

const workspace = (): AppData => ({
  ...emptyData(),
  notes: [
    mk('active-a', { updatedAt: '2026-03-01T00:00:00.000Z' }),
    mk('active-b', { updatedAt: '2026-02-01T00:00:00.000Z' }),
    mk('arch', { archived: true, archivedAt: '2026-02-02T00:00:00.000Z', pinned: true, updatedAt: '2026-01-15T00:00:00.000Z' }),
  ],
});

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}
const mount = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <ConfirmProvider>
        <NotesPage />
        <Where />
      </ConfirmProvider>
    </MemoryRouter>,
  );

type TiptapDom = HTMLElement & { editor?: { commands: { insertContent: (c: string) => boolean } } };
const editorDom = (c: HTMLElement) => c.querySelector('.ProseMirror') as TiptapDom | null;
const typeInto = (c: HTMLElement, text: string) => {
  const dom = editorDom(c);
  if (!dom?.editor) throw new Error('editor not mounted');
  dom.editor.commands.insertContent(text);
};
const noteById = (id: string) => store.data.notes.find((n) => n.id === id)!;
const flushAll = () => act(async () => { await runBeforeFlushHooks(); });
const sidebar = (c: HTMLElement) => c.querySelector('aside') as HTMLElement;
const rowTexts = (c: HTMLElement) =>
  Array.from(sidebar(c).querySelectorAll('.notes-page__list-item')).map((r) => r.textContent ?? '');
const clickRow = (c: HTMLElement, text: string) => {
  const row = Array.from(sidebar(c).querySelectorAll('.notes-page__list-item')).find((r) => (r.textContent ?? '').includes(text));
  if (!row) throw new Error(`no sidebar row for ${text}`);
  fireEvent.click(row);
};
const editorShows = (c: HTMLElement, text: string) => waitFor(() => expect(editorDom(c)?.textContent ?? '').toContain(text));

// jsdom does not implement scrollIntoView; NotesListRow calls it from an animation frame
// that can fire before the row is unmounted. Kept for the whole file so no late frame hits the gap.
const realScrollIntoView = Element.prototype.scrollIntoView;
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});
afterAll(() => {
  Element.prototype.scrollIntoView = realScrollIntoView;
});

beforeEach(() => {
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
  store.flushed = [];
  setData(workspace());
  localStorage.clear();
});
afterEach(async () => {
  cleanup();
  // Let any frame already queued by the unmounted page run while the stubs are still in place.
  await new Promise((r) => requestAnimationFrame(() => r(undefined)));
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Notes page with a stored "archived" view mode from an older release', () => {
  it('opens on the active notes, hides archived ones, and leaves the stored preferences alone', async () => {
    localStorage.setItem('cadence.notes.viewMode.v1:u1', 'archived');
    localStorage.setItem('cadence.notes.sortMode.v1:u1', 'title');

    const { container } = mount('/notes');

    await editorShows(container, 'body of active-a');
    const rows = rowTexts(container);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('body of active-a');
    expect(rows[1]).toContain('body of active-b');
    expect(screen.queryByRole('group', { name: 'Notes view' })).toBeNull();
    expect(localStorage.getItem('cadence.notes.viewMode.v1:u1')).toBe('archived');
    expect(localStorage.getItem('cadence.notes.sortMode.v1:u1')).toBe('title');
    // Nothing was written to the workspace just by opening the page.
    expect(store.data.notes).toEqual(workspace().notes);
  });
});

describe.each([['id'], ['focus']])('an archived note opened with ?%s=', (param) => {
  it('is shown in the editor while the sidebar keeps listing only active notes', async () => {
    const { container } = mount(`/notes?${param}=arch`);

    await editorShows(container, 'body of arch');
    expect(rowTexts(container).some((t) => t.includes('body of arch'))).toBe(false);
    expect(rowTexts(container)).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Unarchive' })).not.toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/notes');
    // Selection repair did not swap it for the first active note.
    expect(editorDom(container)?.textContent).not.toContain('body of active-a');
  });

  it('stays on the archived note once its own edit has reached the workspace', async () => {
    const { container } = mount(`/notes?${param}=arch`);
    await editorShows(container, 'body of arch');

    await act(async () => typeInto(container, 'ARCHEDIT '));
    await flushAll();

    expect(noteById('arch').body).toContain('ARCHEDIT');
    expect(editorDom(container)?.textContent).toContain('ARCHEDIT');
    expect(editorDom(container)?.textContent).not.toContain('body of active-a');
    expect(rowTexts(container).some((t) => t.includes('body of arch'))).toBe(false);
  });

  it('lands an edit on the archived note when another note is selected afterwards', async () => {
    const { container } = mount(`/notes?${param}=arch`);
    await editorShows(container, 'body of arch');
    const before = { a: noteById('active-a'), b: noteById('active-b') };

    await act(async () => typeInto(container, 'ARCHEDIT '));
    clickRow(container, 'body of active-b');
    await editorShows(container, 'body of active-b');
    await flushAll();

    // Switching notes asks for a flush to disk, and by then the edit is on the archived note.
    expect(store.flushed.length).toBeGreaterThan(0);
    expect(store.flushed.at(-1)).toContain('ARCHEDIT');
    expect(noteById('arch').body).toContain('ARCHEDIT');
    expect(noteById('arch').bodyPlainText).toContain('ARCHEDIT');
    expect(noteById('arch').archived).toBe(true);
    expect(noteById('arch').pinned).toBe(true);
    expect(noteById('active-a')).toEqual(before.a);
    expect(noteById('active-b')).toEqual(before.b);
  });

  it('lands an edit on the archived note when the page is left', async () => {
    const view = mount(`/notes?${param}=arch`);
    await editorShows(view.container, 'body of arch');
    const before = { a: noteById('active-a'), b: noteById('active-b') };

    await act(async () => typeInto(view.container, 'LEAVING '));
    await act(async () => view.unmount());

    // Leaving the page asks for a flush to disk, and by then the edit is on the archived note.
    expect(store.flushed.length).toBeGreaterThan(0);
    expect(store.flushed.at(-1)).toContain('LEAVING');
    expect(noteById('arch').body).toContain('LEAVING');
    expect(noteById('arch').archived).toBe(true);
    expect(noteById('active-a')).toEqual(before.a);
    expect(noteById('active-b')).toEqual(before.b);
  });
});

describe('notes that leave the sidebar while open', () => {
  it('keeps what was typed on that note, flagged archived, and touches no other note', async () => {
    const { container } = mount('/notes');
    await editorShows(container, 'body of active-a');
    const before = { b: noteById('active-b'), arch: noteById('arch') };

    await act(async () => typeInto(container, 'LASTWORDS '));
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await flushAll();

    const a = noteById('active-a');
    expect(a.archived).toBe(true);
    expect(a.body).toContain('LASTWORDS');
    expect(a.bodyPlainText).toContain('LASTWORDS');
    expect(noteById('active-b')).toEqual(before.b);
    expect(noteById('arch')).toEqual(before.arch);
    expect(store.data.notes).toHaveLength(3);
  });

  it('an edit to a note opened from an archived list lands on it and does not change its own archive flag', async () => {
    // An archived list: its notes are hidden from the sidebar but open by id.
    setData({
      ...workspace(),
      noteGroups: [{ id: 'g', name: 'Old list', sortOrder: 0, createdAt: TS }],
      notes: [...workspace().notes, mk('inList', { groupId: 'g' })],
    });
    setData(updateNoteGroup(store.data, 'g', { archived: true }));
    const { container } = mount('/notes?id=inList');

    await editorShows(container, 'body of inList');
    await act(async () => typeInto(container, 'INLIST '));
    clickRow(container, 'body of active-a');
    await editorShows(container, 'body of active-a');
    await flushAll();

    expect(noteById('inList').body).toContain('INLIST');
    expect(noteById('inList').groupId).toBe('g');
    expect(noteById('inList').archived).toBeUndefined();
    expect(store.data.notes).toHaveLength(4);
  });
});

describe('NotesPage: ordering lists', () => {
  const names = (c: HTMLElement) =>
    Array.from(c.querySelectorAll('.notes-page__group-name')).map((x) => x.textContent);
  const list = (id: string, sortOrder: number) => ({ id, name: id, sortOrder, createdAt: TS });

  it('saves the new order, and text typed in the open note is kept', async () => {
    setData({
      ...workspace(),
      noteGroups: [list('first', 0), list('second', 1)],
      notes: workspace().notes.map((n) => (n.id === 'active-a' ? { ...n, groupId: 'first' } : n)),
    });
    const { container } = mount('/notes?id=active-a');
    await waitFor(() => expect(editorDom(container)?.editor).toBeTruthy());
    expect(names(container)).toEqual(['first', 'second']);
    act(() => typeInto(container, 'UNSAVED '));

    fireEvent.contextMenu(container.querySelector('.notes-page__group-head')!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));

    expect(names(container)).toEqual(['second', 'first']);
    await flushAll();
    expect(noteById('active-a').bodyPlainText).toContain('UNSAVED');
    expect(noteById('active-a').groupId).toBe('first');
    expect(store.data.notes.map((n) => n.id).sort()).toEqual(['active-a', 'active-b', 'arch']);
    expect(store.data.noteGroups.map((g) => [g.id, g.sortOrder])).toEqual([['first', 1], ['second', 0]]);
  });
});
