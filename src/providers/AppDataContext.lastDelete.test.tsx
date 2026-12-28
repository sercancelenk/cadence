/**
 * Deleting the last thing in a workspace is a normal edit: it is saved, and everything after it is too.
 *
 * The fake bridge applies the REAL rule of the main process (`electron/persistence/dataIntegrity.cjs`). A bridge
 * that accepts every save, as other tests use, cannot show a refused one.
 */
import { createRequire } from 'node:module';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData } from '../core/model';

vi.mock('./AccountContext', () => {
  const account = { user: { id: 'user-1' } };
  return { useAccount: () => account };
});

import { AppDataProvider, useAppData } from './AppDataContext';

const { isCatastrophicEmptyOverwrite, isEveryRemovalAccountedFor } = createRequire(import.meta.url)(
  '../../electron/persistence/dataIntegrity.cjs',
) as {
  isCatastrophicEmptyOverwrite: (a: unknown, b: unknown) => boolean;
  isEveryRemovalAccountedFor: (a: unknown, b: unknown) => boolean;
};

type Api = ReturnType<typeof useAppData>;
let api: Api;
function Probe() {
  api = useAppData();
  return null;
}

let disk: AppData;
function install(initial: AppData) {
  disk = initial;
  let generation = 1;
  const write = (payload: AppData, _uid?: string, _gen?: number, removed?: string[]) => {
    if (isCatastrophicEmptyOverwrite(disk, payload) && !isEveryRemovalAccountedFor(disk, removed)) {
      return { ok: false, reason: 'suspicious-empty-overwrite', error: 'refused', writeGeneration: generation };
    }
    disk = JSON.parse(JSON.stringify(payload)) as AppData;
    generation += 1;
    return { ok: true, writeGeneration: generation };
  };
  (window as unknown as { cadence: unknown }).cadence = {
    loadDataResult: vi.fn(async () => ({ ok: true, data: JSON.parse(JSON.stringify(disk)), writeGeneration: generation })),
    saveData: vi.fn(async (...args: Parameters<typeof write>) => write(...args)),
    flushPendingSaveSync: vi.fn(write),
  };
}

async function mount(initial: AppData = emptyData()) {
  install(initial);
  render(
    <AppDataProvider>
      <Probe />
    </AppDataProvider>,
  );
  await waitFor(() => expect(api.ready).toBe(true));
}
const save = () => act(async () => { await api.flushPendingSave(); });

/** The workspace is empty on disk, nothing is reported, and the next note is saved. */
async function expectStillWorking() {
  expect(api.isPersistBlocked()).toBe(false);
  expect(api.lastSaveError).toBeNull();
  let id = '';
  act(() => { id = api.addNote(); });
  await save();
  expect(disk.notes.map((n) => n.id)).toContain(id);
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('deleting the last content of a workspace', () => {
  it('a new user adds one note, deletes it and adds another, again and again', async () => {
    await mount();
    for (let i = 0; i < 3; i += 1) {
      let id = '';
      act(() => { id = api.addNote(); });
      await save();
      act(() => { api.removeNote(id); });
      await save();
      expect(disk.notes).toEqual([]);
      expect(api.isPersistBlocked()).toBe(false);
    }
    await expectStillWorking();
  });

  it('the last note in a list', async () => {
    await mount();
    let id = '';
    act(() => { id = api.addNote(api.addNoteGroup('Work')); });
    await save();
    act(() => { api.removeNote(id); });
    await save();
    expect(disk.noteGroups.some((g) => g.name === 'Work')).toBe(true);
    await expectStillWorking();
  });

  it('a workspace from an earlier session, note by note', async () => {
    const mk = (id: string) => ({ id, title: id, body: '', locked: false, createdAt: TS, updatedAt: TS });
    await mount({ ...emptyData(), notes: [mk('a'), mk('b')] } as AppData);
    act(() => { api.removeNote('a'); });
    await save();
    act(() => { api.removeNote('b'); });
    await save();
    expect(disk.notes).toEqual([]);
    await expectStillWorking();
  });

  it('the last task, its undo, and the delete again', async () => {
    await mount();
    let id: string | null = null;
    act(() => {
      const group = api.data!.todoGroups[0]?.id ?? api.addTodoGroup('Tasks')!;
      api.addTodoItem(group, 'Only task');
    });
    await save();
    id = disk.todoItems[0]!.id;
    let removed: ReturnType<Api['removeTodoItems']> = null;
    act(() => { removed = api.removeTodoItems([id!]); });
    await save();
    expect(disk.todoItems).toEqual([]);
    act(() => { api.restoreTodoItems(removed!); });
    await save();
    expect(disk.todoItems.map((t) => t.id)).toEqual([id]);
    act(() => { api.removeTodoItems([id!]); });
    await save();
    expect(disk.todoItems).toEqual([]);
    await expectStillWorking();
  });

  const TS = '2026-01-01T00:00:00.000Z';
  const teamItem = () => ({
    ...emptyData(),
    teams: [{ id: 'team', name: 'Team' }],
    people: [{ id: 'person', teamId: 'team', name: 'P' }],
    items: [{ id: 'item', personId: 'person', kind: 'task', title: 'x', createdAt: TS, updatedAt: TS }],
  }) as unknown as AppData;
  const doneTask = () => ({
    ...emptyData(),
    todoGroups: [{ id: 'list', name: 'List', sortOrder: 0 }],
    todoItems: [{ id: 'task', groupId: 'list', title: 'x', done: true, status: 'done', sortOrder: 0, createdAt: TS, updatedAt: TS }],
  }) as unknown as AppData;
  it.each<[string, () => AppData, (a: Api) => void]>([
    ['removeTeam', teamItem, (a) => a.removeTeam('team')],
    ['removePerson', teamItem, (a) => a.removePerson('person')],
    ['removeItem', teamItem, (a) => a.removeItem('item')],
    ['removeTodoItem', doneTask, (a) => a.removeTodoItem('task')],
    ['clearCompletedInGroup', doneTask, (a) => a.clearCompletedInGroup('list')],
  ])('%s of the last thing is saved', async (_name, initial, remove) => {
    await mount(initial());
    act(() => remove(api));
    expect(api.data!.items.length + api.data!.todoItems.length).toBe(0);
    await save();
    expect(disk.items.length + disk.todoItems.length).toBe(0);
    await expectStillWorking();
  });

  it('a workspace of locked notes only, after a forgotten passphrase', async () => {
    const locked = { id: 'a', title: 'a', body: '', locked: true, cipher: { ivB64: 'AA', cipherB64: 'AA' }, createdAt: TS, updatedAt: TS };
    await mount({ ...emptyData(), notes: [locked], notesLock: { v: 1 } } as unknown as AppData);
    act(() => { api.deleteLockedNotesAndLock(); });
    await save();
    expect(disk.notes).toEqual([]);
    expect(disk.notesLock).toBeUndefined();
    await expectStillWorking();
  });

  it('closing the window right after the delete', async () => {
    await mount();
    let id = '';
    act(() => { id = api.addNote(); });
    await save();
    act(() => { api.removeNote(id); });
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(disk.notes).toEqual([]);
  });

  it('still refuses an edit other than a delete that leaves nothing behind (a bug)', async () => {
    await mount(doneTask());
    act(() => { api.update((d) => ({ ...d, todoItems: [] })); });
    await act(async () => { await api.flushPendingSave().catch(() => undefined); });
    expect(disk.todoItems.map((t) => t.id)).toEqual(['task']);
    expect(api.isPersistBlocked()).toBe(true);
  });

  it('still refuses an empty workspace that did not come from deletes', async () => {
    await mount({ ...emptyData(), notes: [{ id: 'a', title: 'a', body: '', locked: false, createdAt: TS, updatedAt: TS }] } as AppData);
    act(() => { api.replaceAll(emptyData()); });
    await act(async () => { await api.flushPendingSave().catch(() => undefined); });
    expect(disk.notes.map((n) => n.id)).toEqual(['a']);
    expect(api.isPersistBlocked()).toBe(true);
  });
});
