/**
 * A new user's only note, deleted from the page itself, with the real provider and the real empty-overwrite rule;
 * and what "New note" does while saving is blocked.
 */
import { createRequire } from 'node:module';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData } from '../core/model';
import { ConfirmProvider } from '../components/ui/ConfirmProvider';

const stable = vi.hoisted(() => ({
  account: { user: { id: 'u1' } },
  unlock: { masterKey: null, isUnlocked: false, remember: () => {}, clear: () => {}, read: () => null },
  toast: { showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() },
}));
vi.mock('../components/ui/RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));
vi.mock('../components/ui/Toast', () => ({ useOptionalToast: () => null, useToast: () => stable.toast }));
vi.mock('../components/SavedFlash', () => ({ SavedFlashConnected: () => null }));
vi.mock('../providers/AccountContext', () => ({ useAccount: () => stable.account }));
vi.mock('../providers/NotesUnlockContext', () => ({ useNotesUnlock: () => stable.unlock }));

import { AppDataProvider, useAppData } from '../providers/AppDataContext';
import { NotesPage } from './NotesPage';

const rule = createRequire(import.meta.url)('../../electron/persistence/dataIntegrity.cjs') as {
  isCatastrophicEmptyOverwrite: (a: unknown, b: unknown) => boolean;
  isEveryRemovalAccountedFor: (a: unknown, b: unknown) => boolean;
};

let api: ReturnType<typeof useAppData>;
function WhenReady() {
  api = useAppData();
  return api.ready ? <NotesPage /> : null;
}
let disk: AppData;
let conflict: boolean;
/** In the order they reached the main process. */
let calls: string[];

function installCadence() {
  disk = emptyData();
  conflict = false;
  calls = [];
  let generation = 1;
  (window as unknown as { cadence: unknown }).cadence = {
    loadDataResult: vi.fn(async () => ({ ok: true, data: disk, writeGeneration: generation })),
    saveData: vi.fn(async (payload: AppData, _uid: string, _gen: number, removed?: string[]) => {
      if (conflict) return { ok: false, reason: 'write-conflict', writeGeneration: generation + 1 };
      if (rule.isCatastrophicEmptyOverwrite(disk, payload) && !rule.isEveryRemovalAccountedFor(disk, removed)) {
        return { ok: false, reason: 'suspicious-empty-overwrite', writeGeneration: generation };
      }
      disk = JSON.parse(JSON.stringify(payload)) as AppData;
      calls.push(`saved ${disk.notes.length}`);
      generation += 1;
      return { ok: true, writeGeneration: generation };
    }),
    noteHistoryAppend: vi.fn(async () => ({ ok: true })),
    noteHistoryPurge: vi.fn(async () => {
      calls.push('history erased');
      return { ok: true };
    }),
  };
}

const button = (name: string | RegExp) => {
  const found = Array.from(document.querySelectorAll('button')).find((b) => {
    const label = b.getAttribute('aria-label') ?? b.textContent ?? '';
    return typeof name === 'string' ? label.trim() === name : name.test(label);
  });
  if (!found) throw new Error(`no button ${name}`);
  return found;
};
const click = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
const save = () => act(async () => { await api.flushPendingSave().catch(() => undefined); });
const editor = () => document.querySelector('.ProseMirror');
const mount = async (shown: () => unknown = () => button('Create your first note')) => {
  render(
    <MemoryRouter initialEntries={['/notes']}>
      <ConfirmProvider>
        <AppDataProvider>
          <WhenReady />
        </AppDataProvider>
      </ConfirmProvider>
    </MemoryRouter>,
  );
  await waitFor(shown);
};
async function deleteFromHeader() {
  await click('Delete note');
  await act(async () => {
    const dialog = document.querySelector('[role="dialog"]')!;
    const confirm = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Delete')!;
    fireEvent.click(confirm);
  });
}

const realScrollIntoView = Element.prototype.scrollIntoView;
beforeAll(() => { Element.prototype.scrollIntoView = () => {}; });
afterAll(() => { Element.prototype.scrollIntoView = realScrollIntoView; });

describe('NotesPage: the only note of a new user', () => {
  beforeEach(() => {
    localStorage.clear();
    installCadence();
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false, media: query, onchange: null, dispatchEvent: () => false,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    }));
  });
  afterEach(async () => {
    cleanup();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    delete (window as unknown as { cadence?: unknown }).cadence;
  });

  it('can be deleted, and the next note opens; its history goes only after the delete is saved', async () => {
    await mount();
    await click('Create your first note');
    await waitFor(() => expect(editor()).not.toBeNull());
    await save();
    expect(disk.notes).toHaveLength(1);

    calls.length = 0;
    await deleteFromHeader();
    await waitFor(() => expect(calls).toContain('history erased'));
    expect(calls).toEqual(['saved 0', 'history erased']);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await click('Create your first note');
    await waitFor(() => expect(editor()).not.toBeNull());
    await save();
    expect(disk.notes).toHaveLength(1);
  });

  it('keeps the old title in the version history, and an emptied title takes the first line', async () => {
    const now = new Date().toISOString();
    disk.notes = [{ id: 'n1', title: 'Budget 2027', body: 'Rent first\nthen food', createdAt: now, updatedAt: now } as unknown as AppData['notes'][number]];
    await mount(() => expect(editor()).not.toBeNull());
    const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Note title"]')!;
    const type = (value: string) => act(async () => { fireEvent.change(field(), { target: { value } }); });
    const append = (window as unknown as { cadence: { noteHistoryAppend: ReturnType<typeof vi.fn> } }).cadence.noteHistoryAppend;
    const kept = () => append.mock.calls.map((c) => JSON.stringify(c)).filter((c) => c.includes('Before title change'));

    await waitFor(() => expect(field()?.value).toBe('Budget 2027'));
    await act(async () => { fireEvent.focus(field()); });
    await type('Costs');
    await type('');
    await waitFor(() => expect(kept()).toHaveLength(1));
    expect(kept()[0]).toContain('Budget 2027');
    await act(async () => { fireEvent.blur(field()); });
    await save();
    expect(disk.notes[0].title).toBe('Rent first');
    expect(disk.notes[0].body).toContain('then food');
  });

  it('keeps the history of a note whose delete is refused, and says so instead of waiting for a note that never comes', async () => {
    await mount();
    await click('Create your first note');
    await waitFor(() => expect(editor()).not.toBeNull());
    await save();
    conflict = true;
    calls.length = 0;
    await deleteFromHeader();
    await waitFor(() => expect(api.isPersistBlocked()).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(calls).toEqual([]);

    await click('Create your first note');
    expect(stable.toast.showWarning).toHaveBeenCalledWith('Note not created', expect.any(String));
    expect(editor()).toBeNull();
  });
});
