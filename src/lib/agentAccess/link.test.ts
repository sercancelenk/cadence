import { describe, expect, it } from 'vitest';
import { linkNoteTodo, removeNote, unlinkNoteTodo, updateTodoItem } from '../../core/actions';
import { appDataToPersistJson, emptyData, normalizeData, type AppData, type Note, type NoteGroup, type TodoGroup, type TodoItem } from '../../core/model';
import { agentNoteBody, agentTaskBody } from './noteBody';
import type { AgentGrants } from './scope';
import { AGENT_LINKS_MAX, answerAgent } from './view';
import { AGENT_NOTES_ADD_MAX, agentSteps, parseAgentUndo, undoForAgent, writeForAgent, type AgentWriteRequest } from './write';

const AT = '2026-12-20T09:00:00.000Z';
const NOW = new Date();
/** In the title and text of everything that is closed. */
const X = 'zebrafish';
const note = (id: string, groupId: string | undefined, extra: Partial<Note> = {}): Note => ({
  id, title: `Note ${id}`, body: 'text', bodyFormat: 'markdown', locked: false, groupId, createdAt: AT, updatedAt: AT, ...extra,
});
const task = (id: string, groupId: string, extra: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId, title: `Task ${id}`, status: 'todo', done: false, createdAt: AT, updatedAt: AT, sortOrder: 0, ...extra,
});
const base = (over: Partial<AppData> = {}): AppData => ({
  ...emptyData(),
  noteGroups: ['open', 'closed', 'old'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT, archived: id === 'old' }) as NoteGroup),
  notes: [
    note('n', 'open'),
    note('n2', 'open'),
    note('locked', 'open', { title: X, locked: true }),
    note('cipher', 'open', { title: X, cipher: { ivB64: 'a', cipherB64: 'b' } }),
    note('archived', 'open', { title: X, archived: true }),
    note('hiddenNote', 'open', { title: X }),
    note('inClosed', 'closed', { title: X }),
    note('inOld', 'old', { title: X }),
    note('loose', undefined, { title: X }),
  ],
  todoGroups: ['work', 'readOnly', 'home'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT }) as unknown as TodoGroup),
  todoItems: [
    task('t', 'work'), task('ro', 'readOnly'),
    task('h', 'home', { title: X }), task('hid', 'work', { title: X }), task('arch', 'work', { title: X, archived: true }),
  ],
  ...over,
});
const CLOSED_NOTES = ['locked', 'cipher', 'archived', 'hiddenNote', 'inClosed', 'inOld', 'loose'];
const CLOSED_TASKS = ['h', 'hid', 'arch'];
/** The notes are open for reading only. */
const grants: AgentGrants = {
  noteLists: ['open', 'old'], unlistedNotes: false, taskLists: ['work', 'readOnly'], hiddenNotes: ['hiddenNote'], hiddenTasks: ['hid'],
  write: { noteLists: [], unlistedNotes: false, taskLists: ['work'] },
};
const write = (d: AppData, r: AgentWriteRequest, g = grants) =>
  writeForAgent(d, g, r, { now: NOW, newId: crypto.randomUUID(), noteBody: agentNoteBody, taskBody: agentTaskBody });
const ok = (o: ReturnType<typeof write>) => {
  if (!o.ok) throw new Error(o.error);
  return o;
};
const link = (d: AppData, id: string, noteId: string, g = grants) => write(d, { tool: 'link_note', id, noteId }, g);
const read = (d: AppData, id: string) => answerAgent(d, grants, { tool: 'read', id }, NOW);
const pairs = (d: AppData) => (d.noteTodoLinks ?? []).map((l) => `${l.noteId}-${l.todoId}`);
const reloaded = (d: AppData) => normalizeData(JSON.parse(appDataToPersistJson(d)));

describe('linking a note to a task', () => {
  it('adds one link and changes neither the note nor the task', () => {
    const d = base();
    const o = ok(link(d, 't', 'n'));
    expect(pairs(o.data)).toEqual(['n-t']);
    expect(o.data.notes).toBe(d.notes);
    expect(o.data.todoItems).toBe(d.todoItems);
    expect(o.answer).toMatchObject({ result: { task: { id: 't', updatedAt: AT }, linkedNoteIds: ['n'] }, recordIds: ['t'] });
    expect(o.answer.result.unchanged).toBeUndefined();
    expect(reloaded(o.data).noteTodoLinks).toEqual(o.data.noteTodoLinks);
  });

  it('says so when they are linked already, whoever did it, and offers no undo', () => {
    const mine = linkNoteTodo(base(), 'n', 't');
    const o = ok(link(mine, 't', 'n'));
    expect(o.data).toBe(mine);
    expect(o).toMatchObject({ undo: null, answer: { result: { unchanged: true, linkedNoteIds: ['n'] } } });
  });

  it.each([...CLOSED_NOTES, 'nope', 't'])('answers for the note %s like for one that is missing', (noteId) => {
    expect(link(base(), 't', noteId)).toEqual({ ok: false, error: 'not_found' });
    // Also when the user linked them: a link is no way to learn that it is there.
    expect(link(linkNoteTodo(base(), noteId, 't'), 't', noteId)).toEqual({ ok: false, error: 'not_found' });
    expect(write(base(), { tool: 'add_task', title: 'x', listId: 'work', noteIds: ['n', noteId] })).toEqual({ ok: false, error: 'not_found' });
    // Nor does a task it may only read tell a closed note from a missing one.
    expect(link(base(), 'ro', noteId)).toEqual({ ok: false, error: 'read_only' });
  });

  it.each([...CLOSED_TASKS, 'nope', 'n'])('answers for the task %s like for one that is missing', (id) => {
    expect(link(base(), id, 'n')).toEqual({ ok: false, error: 'not_found' });
  });

  it('needs write on the list of the task, and ids', () => {
    expect(link(base(), 'ro', 'n')).toEqual({ ok: false, error: 'read_only' });
    const { write: _none, ...readOnly } = grants;
    expect(link(base(), 't', 'n', readOnly)).toEqual({ ok: false, error: 'read_only' });
    // Write on the note's list does not make up for it.
    expect(link(base(), 'ro', 'n', { ...grants, write: { noteLists: ['open'], unlistedNotes: false, taskLists: [] } })).toEqual({ ok: false, error: 'read_only' });
    for (const bad of [{ id: 't' }, { noteId: 'n' }, { id: 't', noteId: ['n'] }, { id: { a: 1 }, noteId: 'n' }]) {
      expect(write(base(), { tool: 'link_note', ...bad } as never)).toEqual({ ok: false, error: 'bad_request' });
    }
  });
});

describe('adding a task with notes', () => {
  const add = { tool: 'add_task', title: 'From a note', listId: 'work', noteIds: ['n', 'n2', 'n'] } as const;
  const request = { ...add, noteIds: [...add.noteIds] };

  it('links the new task, not its sub-tasks, in the same change, and a retry finds it', () => {
    const o = ok(write(base(), { ...request, subtasks: ['One'], box: 'do_first' }));
    const id = (o.answer.result.task as { id: string }).id;
    expect(pairs(o.data)).toEqual([`n-${id}`, `n2-${id}`]);
    expect(parseAgentUndo(o.undo)).toMatchObject({ kind: 'added_task', links: 2, subtasks: [{}] });
    expect(o.answer.result).toMatchObject({ linkedNoteIds: ['n', 'n2'], task: { planning: 'do_first' } });
    const again = ok(write(o.data, { ...request, subtasks: ['One'], box: 'do_first' }));
    expect(again.data).toBe(o.data);
    expect(again.answer.result).toMatchObject({ alreadyThere: true, linkedNoteIds: ['n', 'n2'] });
  });

  it('does not answer "already there" for a task without those links', () => {
    const plain = ok(write(base(), { ...request, noteIds: undefined }));
    const o = ok(write(plain.data, request));
    expect(o.answer.result.alreadyThere).toBeUndefined();
    expect(pairs(o.data)).toHaveLength(2);
  });

  it('also under a parent, and refuses what is no list of ids', () => {
    expect(pairs(ok(write(base(), { tool: 'add_task', title: 'x', parentId: 't', noteIds: ['n'] })).data)).toHaveLength(1);
    for (const noteIds of [[], 'n', [1], [null], Array.from({ length: AGENT_NOTES_ADD_MAX + 1 }, () => 'n')]) {
      expect(write(base(), { ...request, noteIds: noteIds as string[] })).toEqual({ ok: false, error: 'bad_request' });
    }
  });

  it('is undone by archiving the task; its links stay with it and the notes stay as they were', () => {
    const d = base();
    const o = ok(write(d, request));
    const back = undoForAgent(o.data, o.undo!);
    if (!back.ok) throw new Error(back.error);
    expect(back.data.todoItems[0]).toMatchObject({ title: 'From a note', archived: true });
    expect(back.data.noteTodoLinks).toEqual(o.data.noteTodoLinks);
    expect(back.data.notes).toBe(d.notes);
    expect(read(back.data, 'n').result.linkedTasks).toBeUndefined();
  });
});

describe('reading what is linked', () => {
  const all = () => {
    let d = base();
    for (const n of ['n', 'n2', ...CLOSED_NOTES]) d = linkNoteTodo(d, n, 't');
    for (const t of ['ro', ...CLOSED_TASKS]) d = linkNoteTodo(d, 'n', t);
    return d;
  };

  it('names both sides, and nothing the agent cannot see', () => {
    const d = all();
    expect(read(d, 't')).toMatchObject({ result: { linkedNotes: [{ id: 'n', title: 'Note n' }, { id: 'n2', title: 'Note n2' }] }, recordIds: ['t', 'n', 'n2'] });
    expect(read(d, 'n')).toMatchObject({
      result: { linkedTasks: [{ id: 't', title: 'Task t', status: 'todo' }, { id: 'ro', title: 'Task ro', status: 'todo' }] }, recordIds: ['n', 't', 'ro'],
    });
    for (const id of ['t', 'n']) {
      const text = JSON.stringify(read(d, id));
      expect(text).not.toContain(X);
      for (const closed of [...CLOSED_NOTES, ...CLOSED_TASKS]) expect(text).not.toContain(`"${closed}"`);
    }
  });

  it('answers exactly as without the link when only closed records are linked', () => {
    let d = base();
    for (const n of CLOSED_NOTES) d = linkNoteTodo(d, n, 't');
    for (const t of CLOSED_TASKS) d = linkNoteTodo(d, 'n', t);
    d = { ...d, noteTodoLinks: [...d.noteTodoLinks!, { id: 'gone', noteId: 'deleted', todoId: 't', createdAt: AT }] };
    for (const id of ['t', 'n']) expect(read(d, id)).toEqual(read(base(), id));
  });

  it('masks the titles it names', () => {
    const d = base({ notes: [note('n', 'open', { title: 'password: hunter2x' })], todoItems: [task('t', 'work', { title: 'password: hunter3x' })] });
    const linked = linkNoteTodo(d, 'n', 't');
    expect(JSON.stringify([read(linked, 't'), read(linked, 'n')])).not.toMatch(/hunter/);
    expect(JSON.stringify(read(linked, 't').result.linkedNotes)).toContain('⟦hidden:');
  });

  it('names a limited number and says there are more', () => {
    const notes = Array.from({ length: AGENT_LINKS_MAX + 1 }, (_, i) => note(`m${i}`, 'open'));
    let d = base({ notes });
    for (const n of notes) d = linkNoteTodo(d, n.id, 't');
    expect(read(d, 't').result).toMatchObject({ linkedNotesMore: true });
    expect(read(d, 't').result.linkedNotes).toHaveLength(AGENT_LINKS_MAX);
  });
});

describe('taking a link back', () => {
  it('removes only the link it made', () => {
    const mine = linkNoteTodo(linkNoteTodo(base(), 'n2', 't'), 'n', 'ro');
    const o = ok(link(mine, 't', 'n'));
    // The undo comes back from a file.
    const undo = parseAgentUndo(JSON.parse(JSON.stringify(o.undo)))!;
    const back = undoForAgent(reloaded(o.data), undo);
    if (!back.ok) throw new Error(back.error);
    expect(back.data.noteTodoLinks).toEqual(mine.noteTodoLinks);
    expect(back.step).toBeUndefined();
    expect(undoForAgent(back.data, undo)).toEqual({ ok: false, error: 'gone' });
  });

  it('leaves a link the user made again, and says so when the note is gone', () => {
    const o = ok(link(base(), 't', 'n'));
    const again = linkNoteTodo(unlinkNoteTodo(o.data, 'n', 't'), 'n', 't');
    expect(undoForAgent(again, o.undo!)).toEqual({ ok: false, error: 'gone' });
    expect(undoForAgent(removeNote(o.data, 'n'), o.undo!)).toEqual({ ok: false, error: 'gone' });
  });

  it('works after the task was changed or archived, and keeps the note it came from', () => {
    const from = base({ todoItems: [task('t', 'work', { sourceNoteId: 'n' })] });
    const o = ok(link(from, 't', 'n'));
    const back = undoForAgent(updateTodoItem(o.data, 't', { title: 'Mine', archived: true }), o.undo!);
    if (!back.ok) throw new Error(back.error);
    expect(pairs(back.data)).toEqual([]);
    expect(back.data.todoItems[0]).toMatchObject({ title: 'Mine', sourceNoteId: 'n' });
    // The link the user's own `sourceNoteId` stands for is there again after a restart.
    expect(pairs(reloaded(back.data))).toEqual(['n-t']);
  });

  it('is not a change of the task, and a malformed line is no undo', () => {
    const undo = { kind: 'link', id: 't', noteId: 'n', linkId: 'l' };
    expect(agentSteps([{ undo }], 't')).toEqual([]);
    for (const bad of [{ noteId: 1 }, { linkId: undefined }, { linkId: 'x'.repeat(201) }]) expect(parseAgentUndo({ ...undo, ...bad })).toBeNull();
  });
});
