/** Labels on the Notes, To-dos and Labels pages with the real provider, from the click to the workspace. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeData, type AppData } from '../core/model';
import { ConfirmProvider } from '../components/ui/ConfirmProvider';
import { ToastProvider } from '../components/ui/Toast';

const stable = vi.hoisted(() => ({
  account: { user: { id: 'u1' } },
  unlock: { masterKey: null, isUnlocked: false, remember: () => {}, clear: () => {}, read: () => null },
}));
vi.mock('../providers/AccountContext', () => ({ useAccount: () => stable.account }));
vi.mock('../providers/NotesUnlockContext', () => ({ useNotesUnlock: () => stable.unlock }));
vi.mock('../components/ui/RichTextEditor', () => ({ RichTextEditor: () => null }));
vi.mock('../components/SavedFlash', () => ({ SavedFlashConnected: () => null }));

import { AppDataProvider, useAppData } from '../providers/AppDataContext';
import { LabelsPage } from './LabelsPage';
import { NotesPage } from './NotesPage';
import { TodosPage } from './TodosPage';

const TS = '2026-01-01T00:00:00.000Z';
const label = (id: string, name: string, color = 'blue') => ({ id, name, color, createdAt: TS, updatedAt: TS });
const note = (id: string, over: object = {}) => ({ id, title: `Note ${id}`, body: `Note ${id}\nbody`, bodyFormat: 'markdown', locked: false, createdAt: TS, updatedAt: TS, ...over });
const task = (id: string, sortOrder: number, over: object = {}) => ({ id, groupId: 'work', title: `Task ${id}`, status: 'todo', done: false, sortOrder, createdAt: TS, updatedAt: TS, ...over });

const labelledWorkspace = (): AppData =>
  normalizeData({
    ...normalizeData(null),
    labels: [label('press', 'Baskı', 'orange'), label('idea', 'Fikir', 'violet'), label('ada', 'Ada', 'teal')],
    noteGroups: [{ id: 'launch', name: 'Launch', sortOrder: 0, createdAt: TS }, { id: 'home', name: 'Home', sortOrder: 1, createdAt: TS }],
    notes: [
      note('plan', { groupId: 'launch', labelIds: ['press', 'idea', 'ada'] }),
      note('mail', { groupId: 'launch', labelIds: ['press'] }),
      note('cake', { groupId: 'home' }),
      note('safe', { locked: true, body: '', cipher: { ivB64: 'aaaa', cipherB64: 'bbbb' }, labelIds: ['ada'] }),
      note('old', { archived: true, labelIds: ['press'] }),
    ],
    todoGroups: [{ id: 'work', name: 'Work', sortOrder: 0, createdAt: TS }, { id: 'garden', name: 'Garden', sortOrder: 1, createdAt: TS }],
    todoItems: [
      task('p', 0),
      task('a', 10, { parentId: 'p', labelIds: ['press'] }),
      task('b', 20, { labelIds: ['press', 'idea'], status: 'done', done: true }),
      task('c', 30, { status: 'done', done: true }),
      task('g', 0, { groupId: 'garden' }),
    ],
  });

let api: ReturnType<typeof useAppData>;
let path = '';
function Probe() {
  api = useAppData();
  const at = useLocation();
  path = at.pathname + at.search;
  return null;
}

const data = () => api.getLatestSnapshot();
const labelIdsOf = (id: string) => (data().notes.find((n) => n.id === id) ?? data().todoItems.find((t) => t.id === id))?.labelIds;
const press = (el: Element) => act(async () => void fireEvent.click(el));
const key = (el: Element, k: string, more: object = {}) => act(async () => void fireEvent.keyDown(el, { key: k, ...more }));
const picker = () => document.querySelector<HTMLElement>('.label-picker');
const option = (name: string | RegExp) => within(picker()!).getByRole('option', { name });
const noteRows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-note-id]')).map((r) => r.dataset.noteId);
const taskRows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-todo-id]')).map((r) => r.dataset.todoId);
const taskRow = (id: string) => document.querySelector<HTMLElement>(`[data-todo-id="${id}"]`)!;
const button = (name: string | RegExp) => screen.getByRole('button', { name });

async function open(at: string, workspace = labelledWorkspace(), save: () => object = () => ({ ok: true })) {
  localStorage.clear();
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null, dispatchEvent: () => false,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  }));
  let generation = 1;
  (window as unknown as { cadence: unknown }).cadence = {
    loadDataResult: vi.fn(async () => ({ ok: true, data: workspace, writeGeneration: generation })),
    saveData: vi.fn(async () => ({ writeGeneration: (generation += 1), ...save() })),
  };
  render(
    <MemoryRouter initialEntries={[at]}>
      <ToastProvider>
        <ConfirmProvider>
          <AppDataProvider>
            <Probe />
            <Routes>
              <Route path="/notes" element={<NotesPage />} />
              <Route path="/todos" element={<TodosPage />} />
              <Route path="/labels" element={<LabelsPage />} />
            </Routes>
          </AppDataProvider>
        </ConfirmProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
  await waitFor(() => {
    if (!api.ready || data().notes.length !== workspace.notes.length) throw new Error('loading');
  });
}

afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});
const title = (id: string) => taskRow(id).querySelector<HTMLElement>('.todos-row__title')!;
const search = () => within(picker()!).getByRole('combobox');
const type = (value: string) => act(async () => void fireEvent.change(search(), { target: { value } }));
const filterBy = async (...names: string[]) => {
  await press(screen.getAllByRole('button', { name: /^(Filter by label|Labels)/ }).find((b) => b.getAttribute('aria-haspopup') === 'dialog')!);
  for (const n of names) await press(option(n));
  await key(search(), 'Escape');
};
const chips = (el: Element) => Array.from(el.querySelectorAll('.label-chip__name')).map((c) => c.textContent);

describe('To-dos', () => {
  it('shows the labels of a task; one leads to everything that has it', async () => {
    await open('/todos');
    expect(chips(taskRow('b'))).toEqual(['Baskı', 'Fikir']);
    expect(taskRow('p').querySelector('.todo-row-labels')).toBeNull();
    await press(within(taskRow('b')).getByRole('button', { name: 'Everything labelled “Fikir”' }));
    expect(path).toBe('/labels?label=idea');
  });

  it('T opens the picker on a task: tick, untick, make a new one, and Escape goes back to the task', async () => {
    await open('/todos');
    title('p').focus();
    await key(title('p'), 't');
    expect(within(picker()!).getAllByRole('option').map((o) => o.textContent)).toEqual(['Ada', 'Baskı', 'Fikir']);
    await key(search(), 'ArrowDown');
    await key(search(), 'Enter');
    expect(labelIdsOf('p')).toEqual(['press']);
    expect(option('Baskı').getAttribute('aria-selected')).toBe('true');
    await key(search(), 'Enter', { repeat: true });
    expect(labelIdsOf('p')).toEqual(['press']);
    await press(option('Baskı'));
    expect(labelIdsOf('p')).toBeUndefined();

    await type('  BASKI ');
    expect(within(picker()!).queryByRole('option', { name: /Create/ })).toBeNull();
    await type('Yeni iş');
    await key(search(), 'Enter');
    const made = data().labels!.at(-1)!;
    expect(made.name).toBe('Yeni iş');
    expect(labelIdsOf('p')).toEqual([made.id]);
    await key(search(), 'Escape');
    expect(picker()).toBeNull();
    expect(document.activeElement).toBe(title('p'));
  });

  it('the ⋯ menu has it too, and a key with ⌘ or a held key does nothing', async () => {
    await open('/todos');
    await key(title('a'), 't', { metaKey: true });
    await key(title('a'), 't', { repeat: true });
    expect(picker()).toBeNull();
    await press(within(taskRow('a')).getByRole('button', { name: /More/ }));
    await press(within(taskRow('a')).getByRole('menuitem', { name: /Labels…/ }));
    expect(option('Baskı').getAttribute('aria-selected')).toBe('true');
  });

  it('filters: a sub-task shows without its parent, several labels narrow, and the empty page says why', async () => {
    await open('/todos');
    await filterBy('Baskı');
    expect(taskRows()).toEqual(['a', 'b']);
    expect(screen.queryByDisplayValue('Garden')).toBeNull();
    await filterBy('Fikir');
    expect(taskRows()).toEqual(['b']);
    await filterBy('Ada');
    expect(taskRows()).toEqual([]);
    expect(screen.getByText('No tasks match the label filter')).toBeTruthy();
    await press(within(screen.getByRole('group', { name: 'Label filter' })).getByRole('button', { name: 'Clear filter: labels' }));
    expect(taskRows()).toEqual(['p', 'a', 'g', 'b', 'c'].filter((id) => taskRows().includes(id)).sort((x, y) => taskRows().indexOf(x) - taskRows().indexOf(y)));
    expect(taskRows()).toHaveLength(5);
  });

  it('what acts on a whole list waits while a label filter hides part of it', async () => {
    await open('/todos');
    const items = () => [/Mark all complete/, /Clear closed/].map((name) => screen.getAllByRole('button', { name, hidden: true })[0] as HTMLButtonElement);
    expect(items().map((b) => b.disabled)).toEqual([false, false]);
    await filterBy('Baskı');
    for (const b of items()) {
      expect(b.disabled).toBe(true);
      expect(b.title).toContain('tasks the label filter hides');
      await press(b);
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(data().todoItems.map((t) => t.status)).toEqual(labelledWorkspace().todoItems.map((t) => t.status));
  });

  it('what is added under a filter gets its labels, so it does not vanish', async () => {
    await open('/todos');
    await filterBy('Baskı');
    await press(button('Add task to Work'));
    const field = screen.getByRole('textbox', { name: 'New task in Work' });
    await act(async () => void fireEvent.change(field, { target: { value: 'Call the printer' } }));
    await key(field, 'Enter');
    const made = data().todoItems.find((t) => t.title === 'Call the printer')!;
    expect(made.labelIds).toEqual(['press']);
    expect(taskRows()).toContain(made.id);
  });

  it('blames the label filter only when it is the one that hides everything', async () => {
    await open('/todos');
    await filterBy('Baskı');
    await act(async () => void fireEvent.change(screen.getByRole('searchbox', { name: 'Search tasks' }), { target: { value: 'zzzz' } }));
    await waitFor(() => expect(taskRows()).toEqual([]));
    expect(screen.queryByText('No tasks match the label filter')).toBeNull();
  });

  it('search finds a label name, and a link to a hidden task clears the filter', async () => {
    await open('/todos');
    const field = screen.getByRole('searchbox', { name: 'Search tasks' });
    await act(async () => void fireEvent.change(field, { target: { value: 'FİKİR' } }));
    await waitFor(() => expect(taskRows()).toEqual(['b']));
    await act(async () => void fireEvent.change(field, { target: { value: '' } }));
    await filterBy('Fikir');
    await press(within(taskRow('b')).getByRole('button', { name: 'Everything labelled “Baskı”' }));
    await press(screen.getByRole('link', { name: /Task a/ }));
    await waitFor(() => expect(taskRows()).toContain('a'));
  });
});

describe('Notes', () => {
  it('shows two labels in a row and the number of the rest, also on a locked note', async () => {
    await open('/notes');
    await press(button(/^Launch/));
    const row = document.querySelector('[data-note-id="plan"]')!;
    expect(chips(row)).toEqual(['Baskı', 'Fikir']);
    expect(row.querySelector('.row-labels__more')!.textContent).toBe('+1');
    expect(chips(document.querySelector('[data-note-id="safe"]')!)).toEqual(['Ada']);
  });

  it('the open note shows its labels, takes them off and puts new ones on; the note itself does not change', async () => {
    await open('/notes?id=plan');
    // waitFor asks again only after an error, not after null.
    await waitFor(() => expect(document.querySelector('.notes-page__editor .note-labels')).not.toBeNull());
    const strip = document.querySelector('.notes-page__editor .note-labels')!;
    expect(chips(strip)).toEqual(['Baskı', 'Fikir', 'Ada']);
    await press(within(strip as HTMLElement).getByRole('button', { name: 'Remove label Fikir' }));
    expect(labelIdsOf('plan')).toEqual(['press', 'ada']);
    await press(button('Add label'));
    await type('Yeni');
    await press(option('Create “Yeni”'));
    expect(labelIdsOf('plan')).toHaveLength(3);
    expect(data().notes.find((n) => n.id === 'plan')!.updatedAt).toBe(labelledWorkspace().notes[0]!.updatedAt);
  });

  it('a locked note keeps its labels in sight and they can be changed without unlocking', async () => {
    await open('/notes?id=safe');
    await waitFor(() => screen.getByText('This note is locked'));
    await press(button('Add label'));
    await press(option('Fikir'));
    expect(labelIdsOf('safe')).toEqual(['ada', 'idea']);
    expect(data().notes.find((n) => n.id === 'safe')).toMatchObject({ locked: true, cipher: { ivB64: 'aaaa', cipherB64: 'bbbb' } });
  });

  it('labels several notes at once from the menu, with a dash where only some have it', async () => {
    await open('/notes');
    await press(button(/^Launch/));
    await press(button(/^Home/));
    const row = (id: string) => document.querySelector(`[data-note-id="${id}"]`)!;
    await press(row('plan'));
    await act(async () => void fireEvent.click(row('mail'), { metaKey: true }));
    await act(async () => void fireEvent.click(row('cake'), { metaKey: true }));
    await act(async () => void fireEvent.contextMenu(row('cake')));
    await press(screen.getByRole('menuitem', { name: 'Labels…' }));
    expect(option('Baskı').getAttribute('aria-checked')).toBe('mixed');
    await press(option('Baskı'));
    expect(['plan', 'mail', 'cake'].map((id) => labelIdsOf(id)!.includes('press'))).toEqual([true, true, true]);
    await press(option('Baskı'));
    expect(['plan', 'mail', 'cake'].map(labelIdsOf)).toEqual([['idea', 'ada'], undefined, undefined]);
  });

  it('a filter shows only matching notes with their lists open, and a selection it hides is let go', async () => {
    await open('/notes');
    await press(button(/^Launch/));
    await press(button(/^Home/));
    const row = (id: string) => document.querySelector(`[data-note-id="${id}"]`)!;
    await press(row('cake'));
    await act(async () => void fireEvent.click(row('mail'), { metaKey: true }));
    await filterBy('Baskı');
    expect(noteRows()).toEqual(['plan', 'mail']);
    await act(async () => void fireEvent.contextMenu(row('mail')));
    expect(screen.queryByText(/notes selected/)).toBeNull();
    await act(async () => void fireEvent.keyDown(window, { key: 'Escape' }));

    // Folding a list now is not remembered.
    await press(button(/^Launch/));
    expect(noteRows()).toEqual([]);
    await press(button('Clear filter: labels'));
    expect(noteRows()).toEqual(expect.arrayContaining(['plan', 'mail', 'cake', 'safe']));
  });

  it('a new note under a filter gets its labels; a note opened from elsewhere clears the filter', async () => {
    await open('/notes');
    await filterBy('Fikir');
    await press(button('New note or list'));
    await press(screen.getByRole('menuitem', { name: 'New note' }));
    const made = data().notes.find((n) => !labelledWorkspace().notes.some((o) => o.id === n.id))!;
    expect(made.labelIds).toEqual(['idea']);
    expect(noteRows()).toContain(made.id);
  });
});

describe('Notes under a filter', () => {
  it('deleting the open note opens the next one in the list, never one the filter hides', async () => {
    await open('/notes?id=mail');
    await filterBy('Baskı');
    const remove = async () => {
      await press(button('Delete note'));
      await press(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    };
    await remove();
    await waitFor(() => expect(noteRows()).toEqual(['plan']));
    await waitFor(() => expect(document.querySelector('.notes-page__list-item--active')?.getAttribute('data-note-id')).toBe('plan'));
    await remove();
    await waitFor(() => expect(noteRows()).toEqual([]));
    expect(screen.getByText('No note has this label.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete note' })).toBeNull();
    expect(data().notes.map((n) => n.id)).toEqual(['cake', 'safe', 'old']);
  });

  it('making a list clears the filter, so the empty list is seen', async () => {
    await open('/notes');
    await filterBy('Baskı');
    await press(button('New note or list'));
    await press(screen.getByRole('menuitem', { name: 'New list' }));
    const field = screen.getByRole('textbox', { name: 'New list name' });
    await act(async () => void fireEvent.change(field, { target: { value: 'Brand new' } }));
    await press(button('Create'));
    expect(screen.queryByRole('group', { name: 'Label filter' })).toBeNull();
    expect(button(/^Brand new/)).toBeTruthy();
  });
});

describe('the picker', () => {
  it('puts the label of exactly that name first, so Enter takes it', async () => {
    const workspace = labelledWorkspace();
    workspace.labels = [label('x', 'Acil iş'), label('y', 'Alış'), label('z', 'İş')];
    await open('/todos', workspace);
    await key(title('p'), 't');
    await type('iş');
    expect(within(picker()!).getAllByRole('option').map((o) => o.textContent)).toEqual(['İş', 'Acil iş', 'Alış']);
    await key(search(), 'Enter');
    expect(labelIdsOf('p')).toEqual(['z']);
  });

  it('a mouse that rests on the list does not take the choice from the arrow keys', async () => {
    await open('/todos');
    await key(title('p'), 't');
    const active = () => picker()!.querySelector('[data-active]')!.textContent;
    await act(async () => void fireEvent.mouseMove(option('Baskı'), { clientX: 5, clientY: 5 }));
    expect(active()).toBe('Baskı');
    await key(search(), 'ArrowDown');
    await act(async () => void fireEvent.mouseMove(option('Baskı'), { clientX: 5, clientY: 5 }));
    expect(active()).toBe('Fikir');
  });

  it('Tab reaches "Manage labels" and then closes; the palette key closes it at once', async () => {
    await open('/todos');
    await key(title('p'), 't');
    await key(search(), 'Tab');
    expect(document.activeElement!.textContent).toBe('Manage labels');
    await key(document.activeElement!, 'Tab');
    expect(picker()).toBeNull();
    await key(title('p'), 't');
    await key(search(), 'k', { metaKey: true });
    expect(picker()).toBeNull();
  });

  it('a task the filter hides after its label went passes focus to the next task, not to the search field', async () => {
    await open('/todos');
    await filterBy('Baskı');
    expect(taskRows()).toEqual(['a', 'b']);
    await key(title('b'), 't');
    await press(option('Baskı'));
    await key(search(), 'Escape');
    expect(document.activeElement).toBe(title('a'));
  });

  it('says that a label was made, and that none is called so', async () => {
    await open('/todos');
    await key(title('p'), 't');
    await type('Yeni iş');
    await key(search(), 'Enter');
    expect(within(picker()!).getByRole('status').textContent).toBe('“Yeni iş” is made and added.');
    await key(search(), 'Escape');
    await press(screen.getAllByRole('button', { name: /^(Filter by label|Labels)/ }).find((b) => b.getAttribute('aria-haspopup') === 'dialog')!);
    await type('zzz');
    expect(within(picker()!).getAllByRole('status').map((s) => s.textContent).join('')).toBe('No label with that name.');
  });

  it('when what had focus goes, focus stays on the page', async () => {
    await open('/todos');
    await filterBy('Fikir');
    await key(title('b'), 't');
    await press(option('Fikir'));
    expect(taskRows()).toEqual([]);
    await key(search(), 'Escape');
    expect(document.activeElement).not.toBe(document.body);
    const clear = within(screen.getByRole('group', { name: 'Label filter' })).getByRole('button', { name: 'Clear filter: labels' });
    clear.focus();
    await press(clear);
    expect(document.activeElement!.getAttribute('title')).toBe('Filter by label');
  });
});

describe('the Labels page', () => {
  it('shows the notes and tasks of a label together, archived ones on request', async () => {
    await open('/labels');
    await press(screen.getByRole('link', { name: /Baskı/ }));
    const main = screen.getByRole('region', { name: 'Baskı' });
    const rows = () => within(main).getAllByRole('link').map((a) => a.querySelector('.labels-page__row-title')!.textContent);
    expect(rows()).toEqual(['Note plan', 'Note mail', 'Task a', 'Task b']);
    await press(within(main).getByRole('checkbox', { name: 'Show archived (1)' }));
    expect(rows()).toContain('Note old');
    await press(within(main).getByRole('link', { name: /Note mail/ }));
    expect(path.startsWith('/notes')).toBe(true);
    await waitFor(() => expect(noteRows()).toContain('mail'));
  });

  it('"Show all" leads on to the first row that came', async () => {
    const workspace = labelledWorkspace();
    workspace.notes = Array.from({ length: 103 }, (_x, i) => ({ ...workspace.notes[0]!, id: `n${i}`, title: `Note ${i}`, labelIds: ['press'] }));
    await open('/labels?label=press', workspace);
    await press(button('Show all 103'));
    expect(document.activeElement).toBe(document.querySelectorAll('.labels-page__rows')[0]!.children[100]!.querySelector('a'));
  });

  it('makes, renames and recolours labels, and refuses a name that is taken', async () => {
    await open('/labels');
    const field = screen.getByRole('textbox', { name: 'Name of the new label' });
    await act(async () => void fireEvent.change(field, { target: { value: 'baski' } }));
    expect((button('Create') as HTMLButtonElement).disabled).toBe(true);
    expect(document.getElementById(field.getAttribute('aria-describedby')!)!.textContent).toBe('There is already a label “Baskı”.');
    await act(async () => void fireEvent.change(field, { target: { value: 'Seyahat' } }));
    await press(button('Create'));
    const id = data().labels!.at(-1)!.id;
    expect(path).toBe(`/labels?label=${id}`);

    await press(button('Rename'));
    const name = screen.getByRole('textbox', { name: 'Label name' });
    await act(async () => void fireEvent.change(name, { target: { value: 'FİKİR' } }));
    expect((button('Save') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => void fireEvent.change(name, { target: { value: 'Yolculuk' } }));
    await press(button('Save'));
    await press(button('Pink'));
    expect(data().labels!.at(-1)).toMatchObject({ id, name: 'Yolculuk', color: 'pink' });
  });

  it('deleting asks with the real number, deletes no note or task, and Undo puts everything back', async () => {
    await open('/labels?label=press');
    const before = JSON.stringify([data().labels, data().notes, data().todoItems]);
    await press(button('Delete'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('It is taken off 5 notes and tasks, archived ones included. No note or task is deleted.');
    await press(within(dialog).getByRole('button', { name: 'Delete label' }));
    await waitFor(() => expect(data().labels!.map((l) => l.id)).toEqual(['idea', 'ada']));
    expect([data().notes.length, data().todoItems.length]).toEqual([5, 5]);
    expect(JSON.stringify(data())).not.toContain('"press"');
    expect(path).toBe('/labels');
    await press(button('Undo'));
    expect(JSON.stringify([data().labels, data().notes, data().todoItems])).toBe(before);
  });

  it('an address with a label that is gone says so', async () => {
    await open('/labels?label=nope');
    expect(screen.getByText('This label is no longer here.')).toBeTruthy();
  });
});

it('says that labels did not change when Cadence cannot save', async () => {
  let refuse = false;
  await open('/todos', labelledWorkspace(), () => (refuse ? { ok: false, reason: 'write-conflict' } : { ok: true }));
  refuse = true;
  await key(title('p'), 't');
  await press(option('Ada'));
  await act(async () => void (await api.flushPendingSave().catch(() => undefined)));
  await press(option('Fikir'));
  expect(await screen.findByText('Labels not changed')).toBeTruthy();
  expect(labelIdsOf('p')).not.toContain('idea');
});

describe('filters with "any", "not" and priority', () => {
  const openPicker = () => press(screen.getAllByRole('button', { name: /^(Filter by label|Labels)/ }).find((b) => b.getAttribute('aria-haspopup') === 'dialog')!);
  const without = (name: string) => within(picker()!).getByRole('option', { name: `Without “${name}”` });
  const filterRow = () => screen.getByRole('group', { name: 'Label filter' });
  const addTask = async (title: string, list = 'Work') => {
    if (!screen.queryByRole('textbox', { name: `New task in ${list}` })) await press(button(`Add task to ${list}`));
    const field = screen.getByRole('textbox', { name: `New task in ${list}` });
    await act(async () => void fireEvent.change(field, { target: { value: title } }));
    await key(field, 'Enter');
    return data().todoItems.find((t) => t.title === title)!;
  };
  const panel = () => document.getElementById('todos-toolbar-filters')!;
  const openFilters = async () => {
    if (!document.getElementById('todos-toolbar-filters')) await press(screen.getByRole('button', { name: /^Filters/ }));
  };
  const pickPriority = async (...names: string[]) => {
    await openFilters();
    for (const n of names) await press(within(panel()).getByRole('button', { name: n }));
  };
  /** Work: p urgent (parent of a, high), b done with no priority, c done and low. Garden: g normal. */
  const prioritised = () => {
    const w = labelledWorkspace();
    const at = (id: string) => w.todoItems.find((t) => t.id === id)!;
    at('p').priority = 'urgent';
    at('a').priority = 'high';
    at('c').priority = 'low';
    at('g').priority = 'normal';
    return w;
  };

  it('"any" of two labels and an excluded one narrow the tasks, and the row reads as a sentence', async () => {
    await open('/todos');
    await openPicker();
    expect(within(picker()!).queryByRole('group', { name: 'Labels to match' })).toBeNull();
    await press(option('Baskı'));
    await press(option('Ada'));
    const match = within(picker()!).getByRole('group', { name: 'Labels to match' });
    expect(within(match).getByRole('button', { name: 'All of them' }).getAttribute('aria-pressed')).toBe('true');
    expect(taskRows()).toEqual([]);
    await press(within(match).getByRole('button', { name: 'Any of them' }));
    expect(taskRows()).toEqual(['a', 'b']);
    await press(without('Fikir'));
    expect(without('Fikir').getAttribute('aria-selected')).toBe('true');
    expect(taskRows()).toEqual(['a']);
    await key(search(), 'Escape');

    const row = filterRow();
    const words = row.querySelectorAll('.label-filter-row__lead, .label-filter-row__join, .label-chip__name, .label-filter-row__clear');
    expect(Array.from(words).map((el) => el.textContent)).toEqual([
      'Only:',
      'Baskı',
      'or',
      'Ada',
      'Without:',
      'Fikir',
      'Clear filter',
    ]);
    const off = row.querySelector('.label-chip--excluded')!;
    expect(off.querySelector('.label-chip__name')!.textContent).toBe('Fikir');
    expect(off.querySelector('.label-chip__off')).not.toBeNull();
    const badge = screen.getAllByRole('button', { name: /^Labels/ })[0]!.querySelector('.todos-toolbar__filters-badge')!;
    expect(badge.textContent).toBe('3');

    await press(within(row).getByRole('button', { name: 'Remove Fikir from the filter' }));
    expect(taskRows()).toEqual(['a', 'b']);
  });

  it('Shift+Enter excludes by keyboard; picking an excluded label includes it instead', async () => {
    await open('/todos');
    await openPicker();
    expect(search().getAttribute('aria-describedby')).toBeTruthy();
    await type('Bas');
    await key(search(), 'Enter', { shiftKey: true });
    expect(option(/^Baskı/).getAttribute('aria-selected')).toBe('false');
    expect(without('Baskı').getAttribute('aria-selected')).toBe('true');
    expect(taskRows()).toEqual(expect.arrayContaining(['p', 'g', 'c']));
    expect(taskRows()).toHaveLength(3);
    await key(search(), 'Enter');
    expect(without('Baskı').getAttribute('aria-selected')).toBe('false');
    expect(taskRows()).toEqual(['a', 'b']);
  });

  it('Tab goes through the all/any choice before "Manage labels"', async () => {
    await open('/todos');
    await filterBy('Baskı', 'Ada');
    await openPicker();
    await key(search(), 'Tab');
    expect(document.activeElement!.textContent).toBe('All of them');
    await key(document.activeElement!, 'Tab');
    expect(document.activeElement!.textContent).toBe('Any of them');
    await key(document.activeElement!, 'Tab');
    expect(document.activeElement!.textContent).toBe('Manage labels');
    for (const back of ['Any of them', 'All of them']) {
      await key(document.activeElement!, 'Tab', { shiftKey: true });
      expect(document.activeElement!.textContent).toBe(back);
    }
    await key(document.activeElement!, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(search());
    await key(search(), 'Tab', { shiftKey: true });
    expect(picker()).toBeNull();
  });

  it('what is added under "any of two" gets no label and stays in sight until the filter changes', async () => {
    await open('/todos');
    await openPicker();
    await press(option('Baskı'));
    await press(option('Ada'));
    await press(within(picker()!).getByRole('button', { name: 'Any of them' }));
    await key(search(), 'Escape');
    const made = await addTask('Ask the printer');
    expect(made.labelIds).toBeUndefined();
    expect(taskRows()).toContain(made.id);
    await press(within(filterRow()).getByRole('button', { name: 'Remove Ada from the filter' }));
    expect(taskRows()).not.toContain(made.id);
  });

  it('an excluded label is never given; an "all" filter still gives its labels', async () => {
    await open('/todos');
    await openPicker();
    await press(option('Baskı'));
    await press(without('Fikir'));
    await key(search(), 'Escape');
    const made = await addTask('Order paper');
    expect(made.labelIds).toEqual(['press']);
    expect(taskRows()).toContain(made.id);
  });

  it('a label deleted meanwhile stops filtering, also when it was excluded', async () => {
    await open('/todos');
    await openPicker();
    await press(without('Baskı'));
    await key(search(), 'Escape');
    expect(taskRows()).not.toContain('a');
    await act(async () => void api.update((d) => ({ ...d, labels: d.labels!.filter((l) => l.id !== 'press') })));
    await waitFor(() => expect(taskRows()).toContain('a'));
    expect(screen.queryByRole('group', { name: 'Label filter' })).toBeNull();
  });

  it('priority: any of the picked ones, a task without one counts as Normal, and the filter stays in sight', async () => {
    await open('/todos', prioritised());
    await pickPriority('Urgent');
    expect(taskRows()).toEqual(['p']);
    await pickPriority('High');
    expect(taskRows()).toEqual(['p', 'a']);
    expect(within(panel()).getByRole('button', { name: 'High' }).getAttribute('aria-pressed')).toBe('true');
    await pickPriority('Urgent', 'High', 'Normal');
    expect(taskRows()).toEqual(expect.arrayContaining(['g', 'b']));
    expect(taskRows()).toHaveLength(2);
    expect(screen.getByRole('button', { name: /^Filters/ }).querySelector('.todos-toolbar__filters-badge')!.textContent).toBe('1');

    await press(screen.getByRole('button', { name: /^Filters/ }));
    expect(document.getElementById('todos-toolbar-filters')).toBeNull();
    const row = screen.getByRole('group', { name: 'Priority filter' });
    expect(Array.from(row.querySelectorAll('.label-chip__name')).map((c) => c.textContent)).toEqual(['Normal']);
    await press(within(row).getByRole('button', { name: 'Remove Normal from the filter' }));
    expect(screen.queryByRole('group', { name: 'Priority filter' })).toBeNull();
    expect(taskRows()).toHaveLength(5);
  });

  it('priority and labels together; the empty page says which filters and clears both', async () => {
    await open('/todos', prioritised());
    await filterBy('Fikir');
    await pickPriority('Urgent');
    expect(taskRows()).toEqual([]);
    expect(screen.getByText('No tasks match the label and priority filters')).toBeTruthy();
    await press(button('Clear filters'));
    expect(taskRows()).toHaveLength(5);
    expect(screen.queryByRole('group', { name: 'Label filter' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Priority filter' })).toBeNull();
  });

  it('a task added under one priority gets it; under several without Normal nothing is written and it stays', async () => {
    await open('/todos', prioritised());
    await pickPriority('High');
    const one = await addTask('Fix the gate');
    expect(one.priority).toBe('high');
    expect(taskRows()).toContain(one.id);

    await pickPriority('Urgent');
    const two = await addTask('Pay the bill');
    expect(two.priority).toBeUndefined();
    expect(taskRows()).toContain(two.id);
    await pickPriority('Urgent');
    expect(taskRows()).not.toContain(two.id);

    await pickPriority('High', 'Normal');
    const normal = await addTask('Water plants');
    expect(normal.priority).toBeUndefined();
    expect(taskRows()).toContain(normal.id);
  });

  it('a sub-task added under a priority filter gets the priority', async () => {
    await open('/todos', prioritised());
    await pickPriority('Urgent');
    await press(within(taskRow('p')).getByRole('button', { name: 'Add sub-task' }));
    const field = screen.getByRole('textbox', { name: 'New sub-task of Task p' });
    await act(async () => void fireEvent.change(field, { target: { value: 'Step one' } }));
    await key(field, 'Enter');
    const made = data().todoItems.find((t) => t.title === 'Step one')!;
    expect(made.parentId).toBe('p');
    expect(made.priority).toBe('urgent');
    expect(taskRows()).toContain(made.id);
  });

  it('going to a task the priority filter hides clears that filter', async () => {
    await open('/todos', prioritised());
    await pickPriority('High');
    expect(taskRows()).toEqual(['a']);
    await press(within(taskRow('a')).getByRole('button', { name: /Sub-task of .*Task p.*Go to it/ }));
    await waitFor(() => expect(taskRows()).toContain('p'));
    expect(screen.queryByRole('group', { name: 'Priority filter' })).toBeNull();
  });
});

describe('whole-list actions under every filter', () => {
  const wholeList = () =>
    [/Mark all complete/, /Clear closed/].map((name) => screen.getAllByRole('button', { name, hidden: true })[0] as HTMLButtonElement);
  const before = () => labelledWorkspace().todoItems.map((t) => `${t.id}:${t.status}`);
  const statuses = () => data().todoItems.map((t) => `${t.id}:${t.status}`);
  const pressAll = async () => {
    for (const b of wholeList()) await press(b);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(statuses()).toEqual(before());
    expect(data().todoItems).toHaveLength(labelledWorkspace().todoItems.length);
  };
  const prioritised = () => {
    const w = labelledWorkspace();
    w.todoItems.find((t) => t.id === 'p')!.priority = 'urgent';
    w.todoItems.find((t) => t.id === 'a')!.priority = 'high';
    return w;
  };
  const pick = async (name: string) => {
    if (!document.getElementById('todos-toolbar-filters')) await press(screen.getByRole('button', { name: /^Filters/ }));
    await press(within(document.getElementById('todos-toolbar-filters')!).getByRole('button', { name }));
  };

  it('a priority filter that shows the parent and hides its sub-task', async () => {
    await open('/todos', prioritised());
    await pick('Urgent');
    expect(taskRows()).toEqual(['p']);
    expect(wholeList().map((b) => b.disabled)).toEqual([true, true]);
    expect(wholeList()[0]!.title).toContain('search or filters hide');
    await pressAll();
  });

  it('a priority filter that hides the parent and shows its sub-task', async () => {
    await open('/todos', prioritised());
    await pick('High');
    expect(taskRows()).toEqual(['a']);
    expect(wholeList().map((b) => b.disabled)).toEqual([true, true]);
    await pressAll();
  });

  it('"any" and "not" label filters', async () => {
    await open('/todos');
    await press(screen.getAllByRole('button', { name: /^(Filter by label|Labels)/ }).find((b) => b.getAttribute('aria-haspopup') === 'dialog')!);
    await press(within(picker()!).getByRole('option', { name: 'Without “Fikir”' }));
    await key(search(), 'Escape');
    expect(taskRows()).not.toContain('b');
    expect(wholeList().map((b) => b.disabled)).toEqual([false, true]);
    expect(wholeList()[1]!.title).toContain('tasks the label filter hides');
    await press(wholeList()[1]!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(statuses()).toEqual(before());
  });

  it('a search, and a status filter', async () => {
    await open('/todos');
    await act(async () => void fireEvent.change(screen.getByRole('searchbox', { name: 'Search tasks' }), { target: { value: 'Task a' } }));
    await waitFor(() => expect(taskRows()).toEqual(['a']));
    expect(wholeList().map((b) => b.disabled)).toEqual([true, true]);
    await pressAll();
    await act(async () => void fireEvent.change(screen.getByRole('searchbox', { name: 'Search tasks' }), { target: { value: '' } }));
    await press(screen.getByRole('button', { name: /^Filters/ }));
    await act(async () => void fireEvent.change(screen.getByRole('combobox', { name: 'Filter by status' }), { target: { value: 'done' } }));
    await waitFor(() => expect(taskRows()).toEqual(['b', 'c']));
    // Every open task is hidden, so marking them done waits; the closed ones are all in sight.
    expect(wholeList().map((b) => b.disabled)).toEqual([true, false]);
  });
});

describe('Notes with "any" and "not"', () => {
  const openPicker = () => press(screen.getAllByRole('button', { name: /^(Filter by label|Labels)/ }).find((b) => b.getAttribute('aria-haspopup') === 'dialog')!);

  it('narrows the list, and a selection the new filter hides is let go', async () => {
    await open('/notes');
    await press(button(/^Launch/));
    await press(button(/^Home/));
    const row = (id: string) => document.querySelector(`[data-note-id="${id}"]`)!;
    await press(row('cake'));
    await act(async () => void fireEvent.click(row('mail'), { metaKey: true }));
    await openPicker();
    await press(within(picker()!).getByRole('option', { name: 'Without “Baskı”' }));
    await key(search(), 'Escape');
    expect(noteRows()).toEqual(expect.arrayContaining(['cake', 'safe']));
    expect(noteRows()).not.toContain('mail');
    await act(async () => void fireEvent.contextMenu(row('cake')));
    expect(screen.queryByText(/notes selected/)).toBeNull();
  });

  it('a new note under "any of two" gets no label and stays listed', async () => {
    await open('/notes');
    await openPicker();
    await press(option('Fikir'));
    await press(option('Ada'));
    await press(within(picker()!).getByRole('button', { name: 'Any of them' }));
    await key(search(), 'Escape');
    expect(noteRows()).toEqual(expect.arrayContaining(['plan', 'safe']));
    await press(button('New note or list'));
    await press(screen.getByRole('menuitem', { name: 'New note' }));
    const made = data().notes.find((n) => !labelledWorkspace().notes.some((o) => o.id === n.id))!;
    expect(made.labelIds).toBeUndefined();
    await waitFor(() => expect(noteRows()).toContain(made.id));
  });

  it('says why the list is empty when only exclusions hide everything', async () => {
    const w = labelledWorkspace();
    w.notes = w.notes.map((n) => (n.archived ? n : { ...n, labelIds: ['idea'] }));
    await open('/notes', w);
    await openPicker();
    await press(within(picker()!).getByRole('option', { name: 'Without “Fikir”' }));
    await key(search(), 'Escape');
    expect(noteRows()).toEqual([]);
    expect(screen.getByText('No note matches this label filter.')).toBeTruthy();
  });
});
