import { describe, expect, it } from 'vitest';
import { updateTodoItem, updateTodoWithSubtasks } from '../../core/actions';
import { emptyData, normalizeData, type AppData, type TodoGroup, type TodoItem } from '../../core/model';
import { registerTodoEditorBusy } from '../todoEditorBusy';
import { agentNoteBody, agentTaskBody } from './noteBody';
import type { AgentGrants } from './scope';
import { AGENT_TASKS_MAX, answerAgent, previewForAgent, type AgentRequest } from './view';
import { agentSteps, parseAgentUndo, undoForAgent, writeForAgent, type AgentWriteRequest } from './write';

const AT = '2026-12-01T09:00:00.000Z';
/** Local, as the days of a request are. */
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).toISOString();
const NOW = new Date(2026, 11, 30, 15);
const task = (id: string, extra: Partial<TodoItem> = {}): TodoItem => ({ id, groupId: 'work', title: `Task ${id}`, status: 'todo', done: false, createdAt: AT, updatedAt: AT, ...extra });
const done = (id: string, day: number, extra: Partial<TodoItem> = {}) => task(id, { status: 'done', done: true, doneAt: at(day), ...extra });
const arch = { archived: true, archivedAt: at(29) } as const;
const data = (...items: TodoItem[]): AppData => ({
  ...emptyData(),
  todoGroups: ['work', 'readOnly', 'closed', 'old'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT, archived: id === 'old' }) as unknown as TodoGroup),
  todoItems: items,
});
const grants: AgentGrants = {
  noteLists: [], unlistedNotes: false, taskLists: ['work', 'readOnly', 'old'], hiddenNotes: [], hiddenTasks: ['hid'],
  write: { noteLists: [], unlistedNotes: false, taskLists: ['work'] },
};
type Row = { id: string; title: string; status: string; finishedAt: string; archived?: true; parentId?: string; parentTitle?: string };
type Report = { done: number; cancelled: number; tasks: Row[]; more: boolean; error?: string };
const report = (d: AppData, r: object = {}, g = grants) => answerAgent(d, g, { tool: 'finished', from: '2026-12-21', ...r } as AgentRequest, NOW);
const result = (d: AppData, r: object = {}, g = grants) => report(d, r, g).result as Report;
const ids = (d: AppData, r: object = {}, g = grants) => result(d, r, g).tasks.map((x) => x.id);
const ctx = { now: NOW, newId: '00000000-0000-4000-8000-000000000001', noteBody: agentNoteBody, taskBody: agentTaskBody };
const archive = (d: AppData, id: string, g = grants) => writeForAgent(d, g, { tool: 'archive_task', id }, ctx);
const ok = (o: ReturnType<typeof writeForAgent>) => {
  if (!o.ok) throw new Error(o.error);
  return o;
};

describe('the report of finished tasks', () => {
  it('names what was finished between two days, both included, latest first, archived ones too', () => {
    const d = data(done('a', 21, { doneAt: at(21, 0) }), done('b', 25, arch), done('late', 26), done('before', 20, { doneAt: at(20, 23) }), task('open'),
      task('c', { status: 'cancelled', cancelledAt: at(24), updatedAt: at(29), ...arch }));
    expect(ids(d, { to: '2026-12-25' })).toEqual(['b', 'c', 'a']);
    expect(ids(d)).toEqual(['late', 'b', 'c', 'a']);
    expect(result(d)).toMatchObject({ done: 3, cancelled: 1, more: false });
    expect(result(d).tasks[1]).toEqual({ id: 'b', listId: 'work', title: 'Task b', status: 'done', finishedAt: at(25), archived: true });
  });

  it('is what the preview shows of the archive, so each task can be hidden first', () => {
    const d = data(task('open', { body: 'words' }), done('b', 25, { ...arch, body: 'secret words' }), task('shelved', arch), done('hid', 25, arch), done('shut', 25, { groupId: 'closed', ...arch }));
    const rows = previewForAgent(d, grants, { taskList: 'work' });
    expect(rows.map((r) => [r.id, r.archived, r.hiddenFromAgents])).toEqual([['open', undefined, false], ['b', true, false], ['hid', true, true]]);
    expect(JSON.stringify(rows)).not.toContain('secret');
    expect(ids(d)).toEqual(rows.filter((r) => r.archived && !r.hiddenFromAgents).map((r) => r.id));
  });

  it('forgets a cancel date an older build carried along when it opened the task again', () => {
    const [t] = normalizeData(JSON.parse(JSON.stringify(data(task('a', { cancelledAt: at(3) }))))).todoItems;
    expect(t!.cancelledAt).toBeUndefined();
    expect(updateTodoItem(data(t!), 'a', { status: 'cancelled' }).todoItems[0]!.cancelledAt).not.toBe(at(3));
  });

  it('opens nothing else: closed, archived and hidden lists and tasks stay out, and so does open work in the archive', () => {
    const d = data(done('shut', 25, { groupId: 'closed' }), done('inOld', 25, { groupId: 'old' }), done('hid', 25), task('shelved', arch), done('b', 25, { ...arch, body: 'words' }));
    expect(ids(d)).toEqual(['b']);
    expect(report(d).recordIds).toEqual(['b']);
    // Its details and every other tool stay closed.
    expect(JSON.stringify(result(d))).not.toContain('words');
    expect(answerAgent(d, grants, { tool: 'read', id: 'b' }).result).toEqual({ error: 'not_found' });
    expect(answerAgent(d, grants, { tool: 'search', query: 'Task' }).result).toMatchObject({ results: [] });
    expect(answerAgent(d, grants, { tool: 'tasks', status: 'all' }).result).toMatchObject({ tasks: [] });
    expect(result(d, { listId: 'closed' })).toEqual({ error: 'not_found' });
    expect(ids(d, { listId: 'readOnly' })).toEqual([]);
  });

  it('hides values in titles, also by what the details say', () => {
    expect(JSON.stringify(result(data(done('a', 25, { title: 'Password: hunter2', ...arch }))))).not.toContain('hunter2');
  });

  it('names the parent of a sub-task only when it may be seen', () => {
    const d = (parent: Partial<TodoItem>) => data(task('p', { title: 'Release', ...parent }), done('s', 25, { parentId: 'p' }));
    expect(result(d({})).tasks[0]).toMatchObject({ parentId: 'p', parentTitle: 'Release' });
    expect(report(d({})).recordIds).toEqual(['s', 'p']);
    expect(result(d(arch)).tasks[0]).not.toHaveProperty('parentTitle');
    expect(result(d({ status: 'done', done: true, doneAt: at(1), ...arch })).tasks[0]).toMatchObject({ parentTitle: 'Release' });
  });

  it('comes in pages and counts all of it', () => {
    const d = data(...Array.from({ length: AGENT_TASKS_MAX + 3 }, (_x, i) => done(`t${i}`, 25)));
    expect(result(d)).toMatchObject({ done: AGENT_TASKS_MAX + 3, more: true });
    expect(ids(d, { page: 2 })).toHaveLength(3);
  });

  it.each([{ from: '2026-02-31' }, { from: '21.12.2026' }, { from: undefined }, { from: '2026-12-26', to: '2026-12-25' }, { to: 'x' }, { page: 0 }, { listId: 4 }])('refuses %j', (r) => {
    expect(report(data(), r).result).toEqual({ error: 'bad_request' });
  });
});

describe('archiving a finished task', () => {
  it('moves it with its finished sub-tasks, keeps when it was finished, and Undo brings back exactly those', () => {
    const d = data(done('p', 24, { planFocusToday: true, planInHub: true }), done('s1', 23, { parentId: 'p' }), task('s2', { parentId: 'p', status: 'cancelled' }),
      done('earlier', 22, { parentId: 'p', archived: true, archivedAt: at(22) }), done('other', 22));
    const o = ok(archive(d, 'p'));
    const now = (id: string, from = o.data) => from.todoItems.find((x) => x.id === id)!;
    expect(['p', 's1', 's2'].map((id) => now(id).archivedAt)).toEqual(Array(3).fill(now('p').archivedAt));
    expect(now('other')).toBe(d.todoItems[4]);
    expect(now('earlier')).toBe(d.todoItems[3]);
    expect(now('p').doneAt).toBe(at(24));
    expect(now('s2').cancelledAt).toBe(AT);
    expect(o.answer).toMatchObject({ recordIds: ['p', 's1', 's2'], result: { task: { id: 'p', archived: true }, subtasksArchived: 2 } });
    expect(ids(o.data)).toEqual(['p', 's1', 'earlier', 'other']);
    // Asked again: said, not made again.
    expect(ok(archive(o.data, 'p'))).toMatchObject({ undo: null, answer: { result: { unchanged: true } } });

    const undo = parseAgentUndo(JSON.parse(JSON.stringify(o.undo)))!;
    const back = undoForAgent(normalizeData(JSON.parse(JSON.stringify(o.data))), undo);
    if (!back.ok) throw new Error(back.error);
    expect(['p', 's1', 's2', 'earlier'].map((id) => now(id, back.data).archived)).toEqual([undefined, undefined, undefined, true]);
    expect(now('p', back.data)).toMatchObject({ planFocusToday: true, status: 'done', doneAt: at(24) });
    expect(now('s1', back.data).planFocusToday).toBeUndefined();
    expect(back.step).toMatchObject({ from: now('p').updatedAt });
  });

  it('keeps what the user changed since when it is taken back, and does nothing once it is back or gone', () => {
    const o = ok(archive(data(done('a', 24)), 'a'));
    const undo = o.undo!;
    const renamed = updateTodoItem(o.data, 'a', { title: 'Mine' });
    expect(undoForAgent(renamed, undo)).toMatchObject({ ok: true, data: { todoItems: [{ title: 'Mine', archived: undefined }] } });
    const restored = updateTodoWithSubtasks(o.data, 'a', { archived: false });
    expect(undoForAgent(restored, undo)).toEqual({ ok: false, error: 'changed' });
    const again = { ...o.data, todoItems: [{ ...o.data.todoItems[0]!, archivedAt: '2030-01-01T00:00:00.000Z' }] };
    expect(undoForAgent(again, undo)).toEqual({ ok: false, error: 'changed' });
    expect(undoForAgent(data(), undo)).toEqual({ ok: false, error: 'gone' });
  });

  it('refuses open work, what it may not change and what it cannot see', () => {
    const d = data(task('open'), done('p', 24), task('s', { parentId: 'p' }), done('ro', 24, { groupId: 'readOnly' }), done('shut', 24, { groupId: 'closed' }), done('hid', 24), task('shelved', arch),
      done('p2', 24), done('hid2', 24, { parentId: 'p2' }));
    expect(archive(d, 'open')).toEqual({ ok: false, error: 'task_open' });
    expect(archive(d, 'p')).toEqual({ ok: false, error: 'task_open' });
    expect(archive(d, 'ro')).toEqual({ ok: false, error: 'read_only' });
    for (const id of ['shut', 'hid', 'shelved', 'nope']) expect(archive(d, id)).toEqual({ ok: false, error: 'not_found' });
    expect(archive(d, 'p2', { ...grants, hiddenTasks: ['hid2'] })).toEqual({ ok: false, error: 'not_found' });
    expect(writeForAgent(d, grants, { tool: 'archive_task' } as never, ctx)).toEqual({ ok: false, error: 'bad_request' });
    const end = registerTodoEditorBusy('p2');
    expect(archive(d, 'p2')).toEqual({ ok: false, error: 'in_use' });
    end();
  });

  it('leaves the undo of an earlier change of the same task possible', () => {
    const d = data(task('a', { status: 'cancelled', cancelledAt: at(3) }));
    const first = ok(writeForAgent(d, grants, { tool: 'set_status', id: 'a', status: 'done' } as AgentWriteRequest, ctx));
    const second = ok(archive(first.data, 'a'));
    expect(agentSteps([{ undo: second.undo }], 'a')).toEqual([(second.undo as { step: object }).step]);
    const out = undoForAgent(second.data, second.undo!);
    const back = undoForAgent(out.ok ? out.data : d, parseAgentUndo(JSON.parse(JSON.stringify(first.undo)))!);
    expect(back).toMatchObject({ ok: true, data: { todoItems: [{ status: 'cancelled', cancelledAt: at(3) }] } });
  });

  it.each([[{ tasks: [] }], [{ tasks: undefined }], [{ at: 3 }], [{ step: {} }]])('reads no other undo: %j', (bad) => {
    expect(parseAgentUndo({ ...ok(archive(data(done('a', 24)), 'a')).undo, ...bad })).toBeNull();
  });
});
