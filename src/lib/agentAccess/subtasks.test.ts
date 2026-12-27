import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { emptyData, todoTree, type AppData, type TodoGroup, type TodoItem } from '../../core/model';
import { agentNoteBody, agentTaskBody } from './noteBody';
import { parseAgentGrants, type AgentGrants } from './scope';
import { answerAgent } from './view';
import { AGENT_MOVE_SUBTASKS_MAX } from './move';
import { agentSteps, AGENT_UNDO_MAX_CHARS, derivedId, parseAgentUndo, undoForAgent, writeForAgent, type AgentUndo, type AgentWriteRequest } from './write';

const { MAX_UNDO_CHARS } = createRequire(import.meta.url)('../../../electron/agentAccess/requestRelay.cjs') as { MAX_UNDO_CHARS: number };

const AT = '2026-12-20T09:00:00.000Z';
const NOW = new Date();
const task = (id: string, groupId: string, extra: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId, title: `Task ${id}`, status: 'todo', done: false, createdAt: AT, updatedAt: AT, sortOrder: 0, ...extra,
});
const base = (...items: TodoItem[]): AppData => ({
  ...emptyData(),
  todoGroups: ['work', 'home', 'readOnly', 'closed'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT }) as unknown as TodoGroup),
  todoItems: items,
});
const grants: AgentGrants = {
  noteLists: [], unlistedNotes: false, taskLists: ['work', 'home', 'readOnly'], hiddenNotes: [], hiddenTasks: ['hid'],
  write: { noteLists: [], unlistedNotes: false, taskLists: ['work', 'home'] },
};
const ctx = () => ({ now: NOW, newId: crypto.randomUUID(), noteBody: agentNoteBody, taskBody: agentTaskBody });
const write = (d: AppData, r: AgentWriteRequest, g = grants) => writeForAgent(d, g, r, ctx());
const ok = (o: ReturnType<typeof write>) => {
  if (!o.ok) throw new Error(o.error);
  return o;
};
const ask = (d: AppData, request: Parameters<typeof answerAgent>[2], g = grants) => answerAgent(d, g, request, NOW).result as Record<string, any>;
const tree = (d: AppData) => todoTree(d.todoItems);

/** A parent with three sub-tasks: one done, one hidden from agents, one archived. */
const family = () =>
  base(
    task('p', 'work'),
    task('c1', 'work', { parentId: 'p', status: 'done', done: true, sortOrder: 1 }),
    task('c2', 'work', { parentId: 'p', sortOrder: 2 }),
    task('hid', 'work', { parentId: 'p', sortOrder: 3 }),
    task('arch', 'work', { parentId: 'p', archived: true, sortOrder: 4 }),
    task('x', 'work'),
  );

describe('what an agent reads of sub-tasks', () => {
  it('names the parent and counts only the sub-tasks it may see', () => {
    const rows = ask(family(), { tool: 'tasks', status: 'all' }).tasks as Record<string, unknown>[];
    expect(rows.find((r) => r.id === 'p')).toMatchObject({ subtasks: { done: 1, total: 2 }, updatedAt: AT });
    expect(rows.find((r) => r.id === 'c2')).toMatchObject({ parentId: 'p' });
    expect(rows.find((r) => r.id === 'x')).not.toHaveProperty('subtasks');
    expect(JSON.stringify(rows)).not.toContain('hid');
  });

  it('does not mention a parent it cannot see', () => {
    const d = family();
    const hiddenParent = { ...grants, hiddenTasks: ['p'] };
    const c2 = (ask(d, { tool: 'tasks' }, hiddenParent).tasks as Record<string, unknown>[]).find((r) => r.id === 'c2')!;
    expect(c2).not.toHaveProperty('parentId');
    expect(JSON.stringify(ask(d, { tool: 'read', id: 'c2' }, hiddenParent))).not.toContain('"p"');
  });

  it('lists a parent’s visible sub-tasks when it is read', () => {
    const read = ask(family(), { tool: 'read', id: 'p' });
    expect(read.subtaskList).toEqual([
      { id: 'c1', title: 'Task c1', status: 'done' },
      { id: 'c2', title: 'Task c2', status: 'todo' },
    ]);
    expect(read).not.toHaveProperty('subtaskListMore');
    const many = base(task('p', 'work'), ...Array.from({ length: 55 }, (_v, i) => task(`c${i}`, 'work', { parentId: 'p', sortOrder: i + 1 })));
    expect(ask(many, { tool: 'read', id: 'p' })).toMatchObject({ subtaskListMore: true, subtasks: { done: 0, total: 55 } });
    expect(ask(many, { tool: 'read', id: 'p' }).subtaskList).toHaveLength(50);
  });

  it('gives Planning in pages of 50 per box, with counts', () => {
    const d = base(...Array.from({ length: 120 }, (_v, i) => task(`t${i}`, 'work', { planInHub: true, planImportant: true, planUrgent: true, planOrder: i })));
    const first = ask(d, { tool: 'planning' });
    expect(first.do_first).toHaveLength(50);
    expect(first.counts).toEqual({ do_first: 120, schedule: 0, delegate: 0, eliminate: 0, unsorted: 0 });
    expect(first.more).toEqual(['do_first']);
    const third = ask(d, { tool: 'planning', box: 'do_first', page: 3 });
    expect(Object.keys(third).sort()).toEqual(['counts', 'do_first', 'page']);
    expect(third.do_first).toHaveLength(20);
    expect(ask(d, { tool: 'planning', box: 'nope' as never })).toEqual({ error: 'bad_request' });
  });
});

describe('adding with sub-tasks', () => {
  it('adds under a parent, in its list, and only there', () => {
    const d = family();
    const o = ok(write(d, { tool: 'add_task', title: 'New child', parentId: 'p' }));
    const id = (o.undo as Extract<AgentUndo, { kind: 'added_task' }>).id;
    expect(tree(o.data).parentOf.get(id)).toBe('p');
    expect(o.answer.result).toMatchObject({ task: { parentId: 'p', listId: 'work' } });
    expect(write(d, { tool: 'add_task', title: 'x', parentId: 'p', listId: 'home' })).toEqual({ ok: false, error: 'bad_request' });
  });

  it('gives the same answer for a parent that is hidden, closed or missing', () => {
    const d = base(task('hid', 'work'), task('c', 'closed'), task('arch', 'work', { archived: true }));
    for (const parentId of ['hid', 'c', 'arch', 'gone']) {
      expect(write(d, { tool: 'add_task', title: 'x', parentId }), parentId).toEqual({ ok: false, error: 'not_found' });
    }
    expect(write(base(task('r', 'readOnly')), { tool: 'add_task', title: 'x', parentId: 'r' })).toEqual({ ok: false, error: 'read_only' });
  });

  it('keeps to one level', () => {
    const d = family();
    expect(write(d, { tool: 'add_task', title: 'x', parentId: 'c2' })).toEqual({ ok: false, error: 'one_level' });
    expect(write(d, { tool: 'add_task', title: 'x', parentId: 'p', subtasks: ['a'] })).toEqual({ ok: false, error: 'one_level' });
    // Under a sub-task whose parent the agent cannot see: as if it were not there.
    expect(write(d, { tool: 'add_task', title: 'x', parentId: 'c2' }, { ...grants, hiddenTasks: ['p'] })).toEqual({ ok: false, error: 'not_found' });
  });

  it('makes a task and its sub-tasks in one change, and a retry finds them', () => {
    const d = base(task('x', 'work'));
    const req: AgentWriteRequest = { tool: 'add_task', title: 'Release', listId: 'work', subtasks: ['Notes', 'Build', 'Ship'] };
    const o = ok(write(d, req));
    const undo = o.undo as Extract<AgentUndo, { kind: 'added_task' }>;
    expect(undo.subtasks).toHaveLength(3);
    expect(new Set([undo.id, ...undo.subtasks!.map((s) => s.id)]).size).toBe(4);
    expect(tree(o.data).childrenOf.get(undo.id)!.map((t) => t.title)).toEqual(['Notes', 'Build', 'Ship']);
    expect(o.answer.recordIds).toEqual([undo.id, ...undo.subtasks!.map((s) => s.id)]);
    expect(o.answer.result).toMatchObject({ task: { subtasks: { done: 0, total: 3 } } });
    expect(o.data.todoItems.filter((t) => t.quickCaptureId?.startsWith('agent-'))).toHaveLength(4);
    expect(write(o.data, req)).toMatchObject({ ok: true, undo: null, answer: { result: { alreadyThere: true } } });
    // Other sub-tasks are another task.
    expect(ok(write(o.data, { ...req, subtasks: ['Notes'] })).undo).not.toBeNull();
    expect(write(d, { ...req, subtasks: [] })).toEqual({ ok: false, error: 'bad_request' });
    expect(write(d, { ...req, subtasks: Array.from({ length: 21 }, (_v, i) => `s${i}`) })).toEqual({ ok: false, error: 'bad_request' });
    expect(write(d, { ...req, subtasks: ['pw ⟦hidden:password#1⟧'] })).toEqual({ ok: false, error: 'has_mask' });
  });

  it('derives ids that differ from the one main chose and from each other', () => {
    const id = '0f0f0f0f-0000-4000-8000-00000000ffff';
    const ids = [id, ...Array.from({ length: 20 }, (_v, i) => derivedId(id, i + 1))];
    expect(new Set(ids).size).toBe(21);
    expect(ids.every((x) => /^[0-9a-f-]{36}$/.test(x))).toBe(true);
  });

  it('is undone by archiving exactly those tasks, under one stamp', () => {
    const d = base(task('x', 'work'));
    const o = ok(write(d, { tool: 'add_task', title: 'Release', listId: 'work', subtasks: ['A', 'B'] }));
    const undo = o.undo as Extract<AgentUndo, { kind: 'added_task' }>;
    const back = undoForAgent(o.data, undo);
    if (!back.ok) throw new Error(back.error);
    const archived = back.data.todoItems.filter((t) => t.archived);
    expect(archived.map((t) => t.id).sort()).toEqual([undo.id, ...undo.subtasks!.map((s) => s.id)].sort());
    expect(new Set(archived.map((t) => t.archivedAt)).size).toBe(1);
    // Only its place in the list may be numbered anew, as when a person adds sub-tasks.
    const { sortOrder: _s, ...x } = d.todoItems[0]!;
    expect(back.data.todoItems.find((t) => t.id === 'x')).toMatchObject(x);

    const childChanged = { ...o.data, todoItems: o.data.todoItems.map((t) => (t.id === undo.subtasks![0]!.id ? { ...t, title: 'mine', updatedAt: '2030-01-01T00:00:00.000Z' } : t)) };
    expect(undoForAgent(childChanged, undo)).toEqual({ ok: false, error: 'changed' });
    const foreign = { ...o.data, todoItems: [...o.data.todoItems, task('f', 'work', { parentId: undo.id })] };
    expect(undoForAgent(foreign, undo)).toEqual({ ok: false, error: 'changed' });
    const anyway = undoForAgent(foreign, undo, { anyway: true });
    expect(anyway.ok && anyway.data.todoItems.find((t) => t.id === 'f')?.archived).toBeFalsy();
  });
});

describe('moving', () => {
  it('puts a task under a parent and takes it out again', () => {
    const d = family();
    const under = ok(write(d, { tool: 'move_task', id: 'x', parentId: 'p' }));
    expect(tree(under.data).parentOf.get('x')).toBe('p');
    const out = ok(write(under.data, { tool: 'move_task', id: 'x', parentId: null }));
    expect(tree(out.data).parentOf.get('x')).toBeUndefined();
    expect(write(d, { tool: 'move_task', id: 'x', parentId: null })).toMatchObject({ ok: true, undo: null });
  });

  it('moves a task from another list to its parent’s, with write on both', () => {
    const d = base(task('p', 'work'), task('h', 'home'), task('r', 'readOnly'));
    const o = ok(write(d, { tool: 'move_task', id: 'h', parentId: 'p' }));
    expect(o.data.todoItems.find((t) => t.id === 'h')).toMatchObject({ groupId: 'work', parentId: 'p' });
    expect(write(d, { tool: 'move_task', id: 'r', parentId: 'p' })).toEqual({ ok: false, error: 'read_only' });
    expect(write(d, { tool: 'move_task', id: 'h', parentId: 'p', listId: 'home' })).toEqual({ ok: false, error: 'bad_request' });
    const ro = ok(write(base(task('r', 'readOnly'), task('h', 'home')), { tool: 'move_task', id: 'h', listId: 'home' }));
    expect(ro.undo).toBeNull();
    expect(write(base(task('h', 'home')), { tool: 'move_task', id: 'h', listId: 'readOnly' })).toEqual({ ok: false, error: 'read_only' });
  });

  it('gives the same answer for a parent that is hidden, closed or missing', () => {
    const d = base(task('t', 'work'), task('hid', 'work'), task('c', 'closed'), task('arch', 'work', { archived: true }));
    for (const parentId of ['hid', 'c', 'arch', 'gone']) {
      expect(write(d, { tool: 'move_task', id: 't', parentId }), parentId).toEqual({ ok: false, error: 'not_found' });
    }
  });

  it('keeps to one level, and says so only about what the agent can see', () => {
    const d = family();
    expect(write(d, { tool: 'move_task', id: 'x', parentId: 'c2' })).toEqual({ ok: false, error: 'one_level' });
    const visibleParent = base(task('p', 'work'), task('c', 'work', { parentId: 'p' }), task('q', 'work'));
    expect(write(visibleParent, { tool: 'move_task', id: 'p', parentId: 'q' })).toEqual({ ok: false, error: 'one_level' });
    // p has a sub-task the agent cannot see: moving p under q is as if p were not there.
    expect(write(family(), { tool: 'move_task', id: 'p', parentId: 'x' })).toEqual({ ok: false, error: 'not_found' });
  });

  it('moves a parent to another list with its sub-tasks only when it may see all of them', () => {
    const d = base(task('p', 'work'), task('c1', 'work', { parentId: 'p' }), task('c2', 'work', { parentId: 'p' }), task('o', 'work'));
    const o = ok(write(d, { tool: 'move_task', id: 'p', listId: 'home' }));
    expect(o.data.todoItems.filter((t) => t.groupId === 'home').map((t) => t.id).sort()).toEqual(['c1', 'c2', 'p']);
    expect(tree(o.data).childrenOf.get('p')).toHaveLength(2);
    expect(o.data.todoItems.find((t) => t.id === 'o')).toBe(d.todoItems[3]);
    expect(write(family(), { tool: 'move_task', id: 'p', listId: 'home' })).toEqual({ ok: false, error: 'not_found' });
    const archivedChild = base(task('p', 'work'), task('a', 'work', { parentId: 'p', archived: true }));
    expect(write(archivedChild, { tool: 'move_task', id: 'p', listId: 'home' })).toEqual({ ok: false, error: 'not_found' });
    const many = base(task('p', 'work'), ...Array.from({ length: 21 }, (_v, i) => task(`c${i}`, 'work', { parentId: 'p' })));
    expect(write(many, { tool: 'move_task', id: 'p', listId: 'home' })).toEqual({ ok: false, error: 'too_many_subtasks' });
  });

  it('the undo of the largest move fits what main keeps', () => {
    const id = () => crypto.randomUUID();
    const [parent, work, home] = [id(), id(), id()];
    const d = {
      ...base(task(parent, work), ...Array.from({ length: AGENT_MOVE_SUBTASKS_MAX }, () => task(id(), work, { parentId: parent, sortOrder: 123_450 }))),
      todoGroups: [work, home].map((g) => ({ id: g, name: g, sortOrder: 0, createdAt: AT }) as unknown as TodoGroup),
    };
    const open = { ...grants, taskLists: [work, home], write: { ...grants.write!, taskLists: [work, home] } };
    const o = ok(write(d, { tool: 'move_task', id: parent, listId: home }, open));
    expect(JSON.stringify(o.undo).length).toBeLessThan(AGENT_UNDO_MAX_CHARS);
    expect(MAX_UNDO_CHARS).toBe(AGENT_UNDO_MAX_CHARS);
    expect(parseAgentUndo(JSON.parse(JSON.stringify(o.undo)))).toBeTruthy();
    const back = undoForAgent(o.data, o.undo!);
    expect(back.ok && back.data.todoItems.every((t) => t.groupId === work)).toBe(true);
  });

  it('does not take a sub-task away from a parent it cannot see', () => {
    const d = base(task('p', 'work', { archived: true }), task('c', 'work', { parentId: 'p' }));
    expect(write(d, { tool: 'move_task', id: 'c', listId: 'home' })).toEqual({ ok: false, error: 'not_found' });
    expect(write(d, { tool: 'move_task', id: 'c', parentId: null })).toMatchObject({ ok: true, undo: null });
  });

  it('takes a sub-task out of its parent when it goes to another list', () => {
    const o = ok(write(family(), { tool: 'move_task', id: 'c2', listId: 'home' }));
    expect(o.data.todoItems.find((t) => t.id === 'c2')).toMatchObject({ groupId: 'home', parentId: undefined });
    expect(o.data.todoItems.find((t) => t.id === 'p')).toEqual(family().todoItems.find((t) => t.id === 'p'));
  });

  it('sets the status of the named task only', () => {
    const d = family();
    const o = ok(write(d, { tool: 'set_status', id: 'p', status: 'done' }));
    expect(o.data.todoItems.filter((t) => t.status === 'done').map((t) => t.id).sort()).toEqual(['c1', 'p']);
  });

  it('is undone while every task is where the move put it', () => {
    const d = base(task('p', 'work'), task('c1', 'work', { parentId: 'p' }), task('h', 'home'));
    const listMove = ok(write(d, { tool: 'move_task', id: 'p', listId: 'home' }));
    expect(JSON.stringify(listMove.undo).length).toBeLessThan(1_000);
    const back = undoForAgent(listMove.data, listMove.undo!);
    if (!back.ok) throw new Error(back.error);
    expect(back.data.todoItems.filter((t) => t.groupId === 'work').map((t) => t.id).sort()).toEqual(['c1', 'p']);
    const moved = { ...listMove.data, todoItems: listMove.data.todoItems.map((t) => (t.id === 'c1' ? { ...t, groupId: 'work', parentId: undefined } : t)) };
    expect(undoForAgent(moved, listMove.undo!)).toEqual({ ok: false, error: 'changed' });
    const under = ok(write(d, { tool: 'move_task', id: 'h', parentId: 'p' }));
    const out = undoForAgent(under.data, under.undo!);
    expect(out.ok && out.data.todoItems.find((t) => t.id === 'h')).toMatchObject({ groupId: 'home', parentId: undefined });
  });
});

describe('task lists an agent makes', () => {
  const NEW = '00000000-0000-4000-8000-0000000000aa';
  const opened = (g: AgentGrants, id = NEW): AgentGrants => ({
    ...g,
    taskLists: [...g.taskLists, id],
    write: { ...g.write!, taskLists: [...g.write!.taskLists, id], createTaskLists: true, madeTaskLists: [id] },
  });
  const make = (d: AppData, name: string, g: AgentGrants, id = NEW, now = NOW) =>
    writeForAgent(d, g, { tool: 'add_task_list', name }, { ...ctx(), newId: id, now });

  it('needs the permission, and the id main opened for it', () => {
    const d = base();
    expect(make(d, 'Payments', grants)).toEqual({ ok: false, error: 'cannot_create_lists' });
    const noGrant = { ...grants, write: { ...grants.write!, createTaskLists: true } };
    expect(make(d, 'Payments', noGrant)).toEqual({ ok: false, error: 'bad_request' });
    const o = ok(make(d, '  Payments \n feature ', opened(grants)));
    expect(o.data.todoGroups.at(-1)).toMatchObject({ id: NEW, name: 'Payments feature' });
    expect(o.undo).toEqual({ kind: 'added_list', id: NEW });
    expect(ask(o.data, { tool: 'lists' }, opened(grants)).taskLists.at(-1)).toMatchObject({ id: NEW, canWrite: true });
    expect(ask(o.data, { tool: 'lists' }, opened(grants))).toMatchObject({ canCreateTaskLists: true });
  });

  it('limits the name, and refuses one that looks like a secret', () => {
    expect(make(base(), 'x'.repeat(81), opened(grants))).toEqual({ ok: false, error: 'bad_request' });
    expect(make(base(), 'key ⟦hidden:api-key#1⟧', opened(grants))).toEqual({ ok: false, error: 'has_mask' });
    expect(make(base(), 'ghp_abcdefghijklmnopqrstuvwxyz0123', opened(grants))).toEqual({ ok: false, error: 'hidden_value' });
  });

  it('finds the first one on a retry, and never names a closed list', () => {
    const first = ok(make(base(), 'Payments', opened(grants)));
    const OTHER = '00000000-0000-4000-8000-0000000000bb';
    const both: AgentGrants = { ...opened(grants), taskLists: [...opened(grants).taskLists, OTHER], write: { ...opened(grants).write!, taskLists: [...opened(grants).write!.taskLists, OTHER], madeTaskLists: [NEW, OTHER] } };
    expect(make(first.data, 'Payments', both, OTHER)).toMatchObject({ ok: true, undo: null, answer: { result: { alreadyThere: true, list: { id: NEW } } } });
    // A list the user made with that name is not revealed: a new one is made.
    expect(make(base(), 'closed', opened(grants))).toMatchObject({ ok: true, undo: { kind: 'added_list' } });
  });

  it('is undone while it holds only what agents added and nobody changed', () => {
    const g = opened(grants);
    const made = ok(make(base(), 'Payments', g));
    const added = ok(writeForAgent(made.data, g, { tool: 'add_task', title: 'One', listId: NEW, subtasks: ['a'] }, ctx()));
    const rows = [{ undo: made.undo }, { undo: added.undo }];
    const back = undoForAgent(added.data, made.undo!, { rows });
    expect(back.ok && back.data.todoGroups.find((x) => x.id === NEW)?.archived).toBe(true);
    const mine = { ...added.data, todoItems: [...added.data.todoItems, task('mine', NEW)] };
    expect(undoForAgent(mine, made.undo!, { rows })).toEqual({ ok: false, error: 'changed' });
    const changed = { ...added.data, todoItems: added.data.todoItems.map((t) => (t.groupId === NEW ? { ...t, updatedAt: '2031-01-01T00:00:00.000Z' } : t)) };
    expect(undoForAgent(changed, made.undo!, { rows })).toEqual({ ok: false, error: 'changed' });
    expect(undoForAgent(base(), made.undo!, { rows })).toEqual({ ok: false, error: 'gone' });
  });

  it('settings from before, and from an older version, keep it off', () => {
    const old = { noteLists: [], unlistedNotes: false, taskLists: ['a'], hiddenNotes: [], hiddenTasks: [], write: { noteLists: [], unlistedNotes: false, taskLists: ['a'] } };
    expect(parseAgentGrants(old).write?.createTaskLists).toBeUndefined();
    const on = parseAgentGrants({ ...old, write: { ...old.write, taskLists: [], createTaskLists: true, madeTaskLists: ['a', 'gone'] } });
    expect(on.write).toEqual({ noteLists: [], unlistedNotes: false, taskLists: [], createTaskLists: true, madeTaskLists: ['a'] });
    expect(parseAgentGrants({ ...old, write: { ...old.write, madeTaskLists: 'a' } }).taskLists).toEqual([]);
  });
});

describe('undo records', () => {
  it('read new kinds, and refuse what is not one', () => {
    const edit = { kind: 'edit', id: 't', fields: ['title'], before: {}, after: {}, step: { from: 'a', to: 'b' } };
    expect(parseAgentUndo(edit)).toEqual(edit);
    expect(parseAgentUndo({ ...edit, fields: ['body'] })).toBeNull();
    expect(parseAgentUndo({ ...edit, step: undefined })).toBeNull();
    const move = { kind: 'move', id: 't', before: [{ id: 't', groupId: 'a' }], after: [{ id: 't', groupId: 'b' }], step: { from: 'a', to: 'b' } };
    expect(parseAgentUndo(move)).toEqual(move);
    expect(parseAgentUndo({ ...move, after: [] })).toBeNull();
    expect(parseAgentUndo({ kind: 'added_task', id: 't', updatedAt: 'a', subtasks: [{ id: 1 }] })).toBeNull();
    expect(parseAgentUndo({ kind: 'later_kind', id: 't' })).toBeNull();
    // A line written by an older version still reads.
    expect(parseAgentUndo({ kind: 'added_task', id: 't', updatedAt: 'a' })).toEqual({ kind: 'added_task', id: 't', updatedAt: 'a' });
  });

  it('count an edit’s and a move’s steps as the agent’s own', () => {
    const rows = [
      { undo: { kind: 'edit', id: 't', fields: ['due'], before: {}, after: {}, step: { from: 'a', to: 'b' } } },
      { undo: { kind: 'move', id: 't', before: [{ id: 't', groupId: 'x' }], after: [{ id: 't', groupId: 'y' }], step: { from: 'b', to: 'c' } } },
    ];
    expect(agentSteps(rows, 't')).toEqual([{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]);
  });
});
