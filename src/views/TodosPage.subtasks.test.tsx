/** The To-dos page with the real provider: sub-tasks from the click to what is saved, and back with Undo. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData, todoTree, type AppData } from '../core/model';
import { ConfirmProvider } from '../components/ui/ConfirmProvider';
import { ToastProvider } from '../components/ui/Toast';

vi.mock('../providers/AccountContext', () => ({ useAccount: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../components/ui/RichTextEditor', () => ({ RichTextEditor: () => null }));

import { AppDataProvider, useAppData } from '../providers/AppDataContext';
import { TodosPage } from './TodosPage';

const TS = '2026-01-01T00:00:00.000Z';
const task = (id: string, sortOrder: number, over: object = {}) => ({
  id, groupId: 'work', title: `Task ${id}`, status: 'todo', done: false, sortOrder, createdAt: TS, updatedAt: TS, ...over,
});
const RICH = JSON.stringify({
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Bring ' }, { type: 'text', marks: [{ type: 'bold' }], text: 'two' }, { type: 'text', text: ' lamps' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
    { type: 'image', attrs: { src: 'cadence-attachment://todo-abc-111111111111', attachmentId: 'todo-abc-111111111111', alt: null, width: 40, height: 30 } },
  ],
});
/** Single tasks with every shape of details that is stored. */
const DETAILED = [
  task('rich', 10, { groupId: 'home', body: RICH, bodyFormat: 'prosemirror', bodyPlainText: 'Plan\n\nBring two lamps\n\none', priority: 'high', status: 'in_progress', dueAt: '2030-01-02T09:00:00.000Z', remindAt: '2030-01-02T09:00:00.000Z' }),
  task('md', 20, { groupId: 'home', body: '# Plan\n\n- **one**\n', bodyFormat: 'markdown' }),
  task('old', 30, { groupId: 'home', body: 'Written long ago\n\nwith two lines' }),
];
const seed = () =>
  normalizeData({
    ...normalizeData(null),
    todoGroups: [
      { id: 'work', name: 'Work', sortOrder: 0, createdAt: TS },
      { id: 'home', name: 'Home', sortOrder: 1, createdAt: TS },
    ],
    todoItems: [
      task('p', 0, { body: 'Parent text' }),
      task('a', 10, { parentId: 'p', body: 'Text of a' }),
      task('b', 20, { parentId: 'p', status: 'done', done: true }),
      task('x', 30),
      task('h', 0, { groupId: 'home' }),
      ...DETAILED,
    ],
  });

let api: ReturnType<typeof useAppData>;
let saved: AppData[];
function Probe() {
  api = useAppData();
  return null;
}
const row = (id: string) => document.querySelector<HTMLElement>(`[data-todo-id="${id}"]`);
const rows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-todo-id]')).map((r) => r.dataset.todoId);
const item = (id: string) => api.getLatestSnapshot().todoItems.find((t) => t.id === id);
const flush = () => act(async () => void (await api.flushPendingSave()));

beforeEach(async () => {
  window.localStorage.clear();
  saved = [];
  (window as unknown as { cadence: unknown }).cadence = {
    loadDataResult: vi.fn(async () => ({ ok: true, data: seed(), writeGeneration: 1 })),
    saveData: vi.fn(async (payload: AppData) => {
      saved.push(payload);
      return { ok: true, writeGeneration: saved.length + 1 };
    }),
  };
  render(
    <MemoryRouter>
      <ToastProvider>
        <ConfirmProvider>
          <AppDataProvider>
            <Probe />
            <TodosPage />
          </AppDataProvider>
        </ConfirmProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(row('p')).toBeTruthy());
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('sub-tasks on the To-dos page', () => {
  it('adds one, folds the group, and remembers it', async () => {
    fireEvent.click(within(row('p')!).getByRole('button', { name: 'Add sub-task' }));
    const input = screen.getByLabelText('New sub-task of Task p');
    fireEvent.change(input, { target: { value: 'Write the test' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const added = await screen.findByText('Write the test');
    const id = added.closest<HTMLElement>('[data-todo-id]')!.dataset.todoId!;
    expect(item(id)).toMatchObject({ parentId: 'p', groupId: 'work' });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Hide sub-tasks of Task p' }));
    expect(rows()).toEqual(expect.arrayContaining(['p', 'x', 'h']));
    expect(rows()).not.toContain('a');
    await flush();
    expect(normalizeData(saved.at(-1)).todoItems.find((t) => t.id === id)?.parentId).toBe('p');
  });

  it('deleting the parent always asks; Undo brings everything back as it was', async () => {
    const before = api.getLatestSnapshot().todoItems;
    fireEvent.click(within(row('p')!).getByRole('button', { name: /^Delete/ }));
    const dialog = await screen.findByRole('dialog');
    expect(api.getLatestSnapshot().todoItems).toBe(before);
    expect(document.activeElement?.textContent).toBe('Cancel');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.getLatestSnapshot().todoItems).toBe(before);

    fireEvent.click(within(row('p')!).getByRole('button', { name: /^Delete/ }));
    const all = within(await screen.findByRole('dialog')).getAllByRole('button').find((b) => /2 sub-tasks/.test(b.textContent ?? ''));
    fireEvent.click(all!);
    await waitFor(() => expect(rows()).toEqual(['x', 'h', 'rich', 'md', 'old']));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(row('a')).toBeTruthy());
    for (const id of ['p', 'a', 'b']) expect(item(id)).toEqual(before.find((t) => t.id === id));
    await flush();
    const disk = normalizeData(saved.at(-1)).todoItems;
    expect(disk).toHaveLength(8);
    expect(todoTree(disk).childrenOf.get('p')).toHaveLength(2);
  });

  it.each(['rich', 'md', 'old'])('a single task (%s) comes back with Undo exactly as it was: details, format, place and all', async (id) => {
    const before = rows();
    const others = () => api.getLatestSnapshot().todoItems.filter((t) => t.id !== id);
    const rest = others();
    const task = item(id)!;
    expect(task.body).toBeTruthy();
    const remove = () => fireEvent.click(within(row(id)!).getByRole('button', { name: /^(Delete|Click again to confirm delete)$/ }));
    remove();
    expect(item(id)).toBeDefined();
    remove();
    expect(item(id)).toBeUndefined();
    await flush();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(item(id)).toEqual(task);
    expect(others()).toEqual(rest);
    expect(rows()).toEqual(before);
    await flush();
    expect(saved[saved.length - 1]!.todoItems.find((t) => t.id === id)).toEqual(task);
  });

  it('finishing the parent asks about the open sub-task first', async () => {
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark done: Task p' }));
    const dialog = await screen.findByRole('dialog');
    expect(item('p')?.status).toBe('todo');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(item('p')?.status).toBe('todo');
    expect(item('a')?.status).toBe('todo');
  });
});
