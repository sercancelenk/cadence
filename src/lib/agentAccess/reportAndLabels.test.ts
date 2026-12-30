/** What a report of finished work, archiving and labels must keep: day borders, daylight saving, pages, a stale copy, a merge. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeLabels, removeLabel, restoreLabel } from '../../core/actions/labels';
import { patchNoteLockState, replaceNote } from '../../core/actions';
import { updateTodoWithSubtasks } from '../../core/actions/todoTree';
import { compactAppDataForPersist, emptyData, normalizeData, type AppData, type Label, type Note, type TodoGroup, type TodoItem } from '../../core/model';
import { mergeAppendWorkspace } from '../../core/model/mergeWorkspace';
import { buildActivityReport, collectActivityRecords, getActivityPeriodFromDates } from '../todoActivityReport';
import { agentNoteBody, agentTaskBody } from './noteBody';
import type { AgentGrants } from './scope';
import { AGENT_TASKS_MAX, answerAgent, type AgentRequest } from './view';
import { parseAgentUndo, undoForAgent, writeForAgent, type AgentWriteRequest } from './write';

const AT = '2026-01-01T09:00:00.000Z';
const task = (id: string, extra: Partial<TodoItem> = {}): TodoItem => ({ id, groupId: 'work', title: `Task ${id}`, status: 'todo', done: false, createdAt: AT, updatedAt: AT, ...extra });
const doneAt = (id: string, iso: string, extra: Partial<TodoItem> = {}) => task(id, { status: 'done', done: true, doneAt: iso, ...extra });
const data = (...items: TodoItem[]): AppData => ({
  ...emptyData(),
  todoGroups: [{ id: 'work', name: 'work', sortOrder: 0, createdAt: AT } as unknown as TodoGroup],
  todoItems: items,
});
const grants: AgentGrants = { noteLists: [], unlistedNotes: false, taskLists: ['work'], hiddenNotes: [], hiddenTasks: [], write: { noteLists: [], unlistedNotes: false, taskLists: ['work'] } };
type Report = { done: number; cancelled: number; tasks: { id: string; finishedAt: string }[]; more: boolean; page: number; error?: string };
const report = (d: AppData, r: object, now: Date) => answerAgent(d, grants, { tool: 'finished', ...r } as AgentRequest, now).result as Report;
const ids = (d: AppData, r: object, now: Date) => report(d, r, now).tasks.map((x) => x.id);
const ctx = (now = new Date()) => ({ now, newId: '00000000-0000-4000-8000-000000000001', noteBody: agentNoteBody, taskBody: agentTaskBody });
const write = (d: AppData, r: AgentWriteRequest, now = new Date()) => {
  const o = writeForAgent(d, grants, r, ctx(now));
  if (!o.ok) throw new Error(o.error);
  return o;
};

describe('report days follow the user clock across daylight saving', () => {
  const tz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  it('a 23-hour day (spring forward) ends at the next local midnight, not 24 h after its start', () => {
    // 2026-03-08 is 23 h long in New York. Local 23:30 that day is 03:30Z on the 9th.
    expect(new Date(2026, 2, 8, 23, 30).toISOString()).toBe('2026-03-09T03:30:00.000Z');
    const d = data(doneAt('late', new Date(2026, 2, 8, 23, 30).toISOString()), doneAt('next', new Date(2026, 2, 9, 0, 0).toISOString()));
    expect(ids(d, { from: '2026-03-08', to: '2026-03-08' }, new Date(2026, 2, 20))).toEqual(['late']);
    expect(ids(d, { from: '2026-03-09', to: '2026-03-09' }, new Date(2026, 2, 20))).toEqual(['next']);
  });

  it('a 25-hour day (fall back) keeps its last hour', () => {
    const d = data(doneAt('last', new Date(2026, 10, 1, 23, 59, 59, 999).toISOString()), doneAt('next', new Date(2026, 10, 2).toISOString()));
    expect(ids(d, { from: '2026-11-01', to: '2026-11-01' }, new Date(2026, 10, 20))).toEqual(['last']);
  });
});

describe('report borders and pages', () => {
  const NOW = new Date(2026, 11, 30, 15);
  it('includes the first and last instant of the range and nothing of the day after', () => {
    const d = data(
      doneAt('first', new Date(2026, 11, 21, 0, 0, 0, 0).toISOString()),
      doneAt('last', new Date(2026, 11, 22, 23, 59, 59, 999).toISOString()),
      doneAt('after', new Date(2026, 11, 23, 0, 0, 0, 0).toISOString()),
      doneAt('before', new Date(2026, 11, 20, 23, 59, 59, 999).toISOString()),
    );
    expect(ids(d, { from: '2026-12-21', to: '2026-12-22' }, NOW)).toEqual(['last', 'first']);
  });

  it('pages through more than 50 tasks finished at the same instant without repeating or skipping one', () => {
    const same = new Date(2026, 11, 25, 10).toISOString();
    const n = AGENT_TASKS_MAX * 2 + 7;
    const d = data(...Array.from({ length: n }, (_x, i) => doneAt(`t${i}`, same)));
    const pages = [1, 2, 3].map((page) => report(d, { from: '2026-12-01', page }, NOW));
    const seen = pages.flatMap((p) => p.tasks.map((t) => t.id));
    expect(new Set(seen).size).toBe(n);
    expect(pages.map((p) => p.more)).toEqual([true, true, false]);
    expect(report(d, { from: '2026-12-01', page: 4 }, NOW)).toMatchObject({ tasks: [], more: false, done: n });
  });

  it('a range that starts after today is refused, not answered as empty', () => {
    expect(report(data(), { from: '2026-12-31' }, NOW)).toEqual({ error: 'bad_request' });
  });
});

describe('archiving does not move the day a task was finished', () => {
  const NOW = new Date(2026, 11, 30, 15);
  const old = new Date(2026, 11, 5, 10).toISOString();

  it('a task done in an older build (no doneAt) keeps its day when an agent archives it, in the agent report and in Activity', () => {
    const d = data(task('legacy', { status: 'done', done: true, updatedAt: old }), task('legacyCancel', { status: 'cancelled', updatedAt: old }));
    let next = write(d, { tool: 'archive_task', id: 'legacy' }, NOW).data;
    next = updateTodoWithSubtasks(next, 'legacyCancel', { archived: true });
    expect(ids(next, { from: '2026-12-05', to: '2026-12-05' }, NOW).sort()).toEqual(['legacy', 'legacyCancel']);
    const period = getActivityPeriodFromDates(new Date(2026, 11, 5), new Date(2026, 11, 5, 23, 59));
    const rep = buildActivityReport(collectActivityRecords(next, { source: 'personal' }), period, NOW);
    expect(rep.completed.map((r) => r.id)).toEqual(['legacy']);
    expect(rep.cancelled.map((r) => r.id)).toEqual(['legacyCancel']);
  });

  it('an archived finished task keeps its day after a save, a load and a restore from the archive', () => {
    const d = data(doneAt('a', old));
    const archived = normalizeData(JSON.parse(JSON.stringify(compactAppDataForPersist(updateTodoWithSubtasks(d, 'a', { archived: true })))));
    const back = updateTodoWithSubtasks(archived, 'a', { archived: false });
    expect(back.todoItems[0]!.doneAt).toBe(old);
  });
});

describe('undo of an agent archive', () => {
  it('leaves in the archive a sub-task the user archived on their own before', () => {
    const d = data(doneAt('p', AT), doneAt('mine', AT, { parentId: 'p', archived: true, archivedAt: '2026-01-02T00:00:00.000Z' }), doneAt('s', AT, { parentId: 'p' }));
    const o = write(d, { tool: 'archive_task', id: 'p' });
    const undo = parseAgentUndo(JSON.parse(JSON.stringify(o.undo)))!;
    const back = undoForAgent(o.data, undo);
    if (!back.ok) throw new Error(back.error);
    const st = (id: string) => back.data.todoItems.find((t) => t.id === id)!.archived;
    expect([st('p'), st('s'), st('mine')]).toEqual([undefined, undefined, true]);
  });

  it('a second undo of the same archive changes nothing', () => {
    const o = write(data(doneAt('a', AT)), { tool: 'archive_task', id: 'a' });
    const once = undoForAgent(o.data, o.undo!);
    if (!once.ok) throw new Error(once.error);
    expect(undoForAgent(once.data, o.undo!)).toEqual({ ok: false, error: 'changed' });
  });
});

describe('labels survive whole-note writes from a stale copy', () => {
  const L = (id: string, name: string): Label => ({ id, name, color: 'blue', createdAt: AT, updatedAt: AT });
  const n: Note = { id: 'n', title: 'N', body: 'secret text', bodyFormat: 'markdown', locked: false, createdAt: AT, updatedAt: AT, labelIds: ['a'] };
  const base: AppData = { ...emptyData(), labels: [L('a', 'A'), L('b', 'B')], notes: [n] };

  it('lock, relabel while locked, then unlock from the copy taken before: the new labels stay', () => {
    const locked = patchNoteLockState(base, 'n', { cipher: { v: 1 } as never, attachmentRefs: [] });
    const relabelled = changeLabels(locked, { noteIds: ['n'] }, { add: ['b'], remove: ['a'] });
    const unlocked = replaceNote(relabelled, { ...n, body: 'secret text', locked: false, cipher: undefined });
    expect(unlocked.notes[0]!.labelIds).toEqual(['b']);
    expect(unlocked.notes[0]!.body).toBe('secret text');
  });

  it('a version restore (snapshot without labelIds) keeps the labels of now', () => {
    const { labelIds: _x, ...snapshot } = n;
    expect(replaceNote(base, snapshot as Note).notes[0]!.labelIds).toEqual(['a']);
  });

  it('deleting a label then Undo keeps a label the user put on the same record in between', () => {
    const { data: gone, removed } = removeLabel(base, 'a');
    const relabelled = changeLabels(gone, { noteIds: ['n'] }, { add: ['b'] });
    expect(restoreLabel(relabelled, removed!).notes[0]!.labelIds).toEqual(['a', 'b']);
  });
});

describe('labels through a merge and a round trip on disk', () => {
  const L = (id: string, name: string): Label => ({ id, name, color: 'blue', createdAt: AT, updatedAt: AT });
  it('Add of a backup whose label has the Turkish dotted capital matches the local one, for archived and sub-tasks too', () => {
    const local: AppData = { ...data(), labels: [L('here', 'iş')] };
    const remote: AppData = {
      ...data(task('p', { labelIds: ['there'] }), task('s', { parentId: 'p', labelIds: ['there'], archived: true, archivedAt: AT })),
      labels: [L('there', 'İŞ')],
    };
    const merged = mergeAppendWorkspace(local, remote).data;
    expect(merged.labels!.map((l) => l.id)).toEqual(['here']);
    expect(merged.todoItems.map((t) => [t.id, t.labelIds])).toEqual([['p', ['here']], ['s', ['here']]]);
    const disk = normalizeData(JSON.parse(JSON.stringify(compactAppDataForPersist(merged))));
    expect(disk.todoItems.map((t) => t.labelIds)).toEqual([['here'], ['here']]);
  });
});

describe('a finished day that cannot be read', () => {
  it('a done task whose doneAt cannot be read is in the agent report as in Activity (both fall back to updatedAt)', () => {
    const NOW = new Date(2026, 11, 30, 15);
    const d = data(task('odd', { status: 'done', done: true, doneAt: 'not a date', updatedAt: new Date(2026, 11, 25, 10).toISOString() }));
    const period = getActivityPeriodFromDates(new Date(2026, 11, 25), new Date(2026, 11, 25, 23, 59));
    expect(buildActivityReport(collectActivityRecords(d, { source: 'personal' }), period, NOW).completed.map((r) => r.id)).toEqual(['odd']);
    expect(ids(d, { from: '2026-12-25', to: '2026-12-25' }, NOW)).toEqual(['odd']);
  });
});
