/**
 * What an agent may change: add a note or a task to a list the user opened for writing, set a task's status there, and
 * move a task between the boxes of Planning. Nothing here deletes, and nothing rewrites a title or a text the user has.
 *
 * Pure functions over the whole workspace, so the caller can run them inside one update: what is checked is what is
 * changed. Each change says how to take it back. A record that is closed answers like one that is missing.
 */
import { addTodoItem, createNoteWithContent, patchNote, updateTodoItem } from '../../core/actions';
import { isTodoOpen, type AppData, type Priority, type TodoItem, type TodoStatus } from '../../core/model';
import { fromLocalDatetimeValue, toLocalDatetimeValue } from '../datetime';
import {
  canAddToPlanningHub,
  filterPlanningHubItems,
  planningAxesForQuadrant,
  planningOrderAtEnd,
  planningPatchForAddToHub,
  planningQuadrantFromItem,
} from '../planningMatrix';
import { reminderNotifyKey } from '../reminderNotify';
import type { RichTextBodyFields } from '../richTextBody';
import { agentScope, NO_WRITE, type AgentGrants } from './scope';
import { AGENT_BOXES, AGENT_MARK, answer, quadrantOfBox, taskRow, type AgentAnswer, type AgentBox } from './view';

export const AGENT_TITLE_MAX = 200;
export const AGENT_TEXT_MAX = 20_000;
/** The same thing added again within this time is a retry whose first answer got lost. */
export const AGENT_REPEAT_MS = 10 * 60_000;

export type AgentWriteRequest =
  | { tool: 'add_note'; title: string; text?: string; listId?: string }
  | { tool: 'add_task'; title: string; listId: string; details?: string; due?: string; priority?: Priority; box?: AgentBox }
  | { tool: 'set_status'; id: string; status: TodoStatus }
  | { tool: 'plan'; id: string; box: AgentBox };

type StatusFields = Pick<TodoItem, 'status' | 'doneAt' | 'remindAt' | 'remindRepeat'>;
type PlanFields = Pick<TodoItem, 'planInHub' | 'planImportant' | 'planUrgent' | 'planFocusToday' | 'planOrder'>;

/** One change of a record, named by its `updatedAt` before and after. */
export type AgentStep = { from: string; to: string };

/** How to take one change back. Kept with its line in the activity record; holds no title and no text. */
export type AgentUndo =
  | { kind: 'added_note'; id: string; updatedAt: string }
  | { kind: 'added_task'; id: string; updatedAt: string }
  | { kind: 'status'; id: string; before: StatusFields & { notified: string[] }; after: Pick<TodoItem, 'status' | 'doneAt'>; step?: AgentStep }
  | { kind: 'plan'; id: string; before: PlanFields; after: PlanFields; step?: AgentStep };

export type AgentWriteError = 'bad_request' | 'not_found' | 'read_only' | 'has_mask' | 'planning_full' | 'task_closed';
export type AgentWriteOutcome =
  | { ok: true; data: AppData; answer: AgentAnswer; undo: AgentUndo | null }
  | { ok: false; error: AgentWriteError };

export type AgentWriteContext = {
  now: Date;
  /** Of the note or task to add. Chosen by main, so its record names it before it is made. */
  newId: string;
  noteBody: (title: string, markdown: string) => RichTextBodyFields;
  taskBody: (markdown: string) => RichTextBodyFields;
};

const fail = (error: AgentWriteError): AgentWriteOutcome => ({ ok: false, error });

const STATUSES: readonly string[] = ['todo', 'in_progress', 'done', 'cancelled'];
const PRIORITIES: readonly string[] = ['low', 'normal', 'high', 'urgent'];
const isBox = (value: unknown): value is AgentBox => (AGENT_BOXES as readonly unknown[]).includes(value);

/** Characters that are not seen, or that turn the text around them. Joiners stay: emoji and some scripts need them. */
const UNSEEN = /[\u0080-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

const oneLine = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.replace(UNSEEN, '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text && text.length <= AGENT_TITLE_MAX ? text : null;
};
const manyLines = (value: unknown): string | null => {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > AGENT_TEXT_MAX) return null;
  return value.replace(UNSEEN, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
};
/** Text copied from an answer would keep "hidden" where the real value was. */
const hasMask = (...texts: string[]) => texts.some((t) => t.includes('⟦hidden:'));

/** A day, or a day and a time, as the user's clock shows them. A day alone means noon, as when Cadence's own AI adds tasks. */
function dueAtFrom(due: unknown): string | undefined | null {
  if (due === undefined) return undefined;
  if (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/.test(due)) return null;
  const local = due.length === 10 ? `${due}T12:00` : due;
  const iso = fromLocalDatetimeValue(local);
  // 31 February becomes a day in March.
  return iso && toLocalDatetimeValue(iso).slice(0, 10) === due.slice(0, 10) ? iso : null;
}

const planFields = (t: TodoItem): PlanFields => ({
  planInHub: t.planInHub,
  planImportant: t.planImportant,
  planUrgent: t.planUrgent,
  planFocusToday: t.planFocusToday,
  planOrder: t.planOrder,
});

/** Into a box, at its end: only this task is written, never the order of the others. Null when Planning is full. */
function placed(data: AppData, task: TodoItem, box: AgentBox): AppData | null {
  const hub = filterPlanningHubItems(data.todoItems);
  const quadrant = quadrantOfBox(box);
  const planOrder = planningOrderAtEnd(hub, quadrant);
  if (hub.some((t) => t.id === task.id)) return updateTodoItem(data, task.id, { ...planningAxesForQuadrant(quadrant), planOrder });
  return canAddToPlanningHub(hub.length) ? updateTodoItem(data, task.id, planningPatchForAddToHub(quadrant, planOrder)) : null;
}

const taskAnswer = (task: TodoItem, extra: Record<string, unknown> = {}) => answer({ ...extra, task: taskRow(task) }, [task.id]);

/** An agent's own record with the same content, made moments ago. */
function repeated<T extends { quickCaptureId?: string; createdAt: string; archived?: boolean }>(records: T[], now: Date, same: (r: T) => boolean) {
  const since = new Date(now.getTime() - AGENT_REPEAT_MS).toISOString();
  return records.find((r) => r.quickCaptureId?.startsWith(AGENT_MARK) && r.createdAt >= since && !r.archived && same(r));
}

function addNote(data: AppData, grants: AgentGrants, r: Extract<AgentWriteRequest, { tool: 'add_note' }>, ctx: AgentWriteContext): AgentWriteOutcome {
  const title = oneLine(r.title);
  const text = manyLines(r.text);
  if (title === null || text === null || (r.listId !== undefined && typeof r.listId !== 'string')) return fail('bad_request');
  const write = grants.write ?? NO_WRITE;
  const scope = agentScope(data, grants);
  if (r.listId === undefined ? !grants.unlistedNotes : !scope.noteLists.some((g) => g.id === r.listId)) return fail('not_found');
  if (r.listId === undefined ? !write.unlistedNotes : !write.noteLists.includes(r.listId)) return fail('read_only');
  const fields = ctx.noteBody(title, text);
  // The converted text too: markdown can spell a mask in another way.
  if (hasMask(title, text, fields.bodyPlainText ?? '')) return fail('has_mask');
  const shown = (id: string, extra = {}) => answer({ ...extra, note: { id, listId: r.listId ?? null } }, [id]);
  const before = repeated(scope.notes, ctx.now, (n) => (n.groupId || undefined) === r.listId && n.body === fields.body);
  if (before) return { ok: true, data, answer: shown(before.id, { alreadyThere: true }), undo: null };

  const id = ctx.newId;
  const added = patchNote(createNoteWithContent(data, id, { title, ...fields, groupId: r.listId }), id, { quickCaptureId: `${AGENT_MARK}${id}` });
  const note = added.notes.find((n) => n.id === id)!;
  return { ok: true, data: added, answer: shown(id), undo: { kind: 'added_note', id, updatedAt: note.updatedAt } };
}

function addTask(data: AppData, grants: AgentGrants, r: Extract<AgentWriteRequest, { tool: 'add_task' }>, ctx: AgentWriteContext): AgentWriteOutcome {
  const title = oneLine(r.title);
  const details = manyLines(r.details);
  const dueAt = dueAtFrom(r.due);
  if (title === null || details === null || dueAt === null || typeof r.listId !== 'string') return fail('bad_request');
  if ((r.priority !== undefined && !PRIORITIES.includes(r.priority)) || (r.box !== undefined && !isBox(r.box))) return fail('bad_request');
  // Checked here: `addTodoItem` puts a task of an unknown list into the first one.
  const scope = agentScope(data, grants);
  if (!scope.taskLists.some((g) => g.id === r.listId)) return fail('not_found');
  if (!grants.write?.taskLists.includes(r.listId)) return fail('read_only');
  const { body, bodyFormat, bodyPlainText } = ctx.taskBody(details);
  if (hasMask(title, details, bodyPlainText ?? '')) return fail('has_mask');
  const before = repeated(scope.tasks, ctx.now, (t) => t.groupId === r.listId && t.title === title && (t.body ?? '') === body && t.dueAt === dueAt);
  if (before) return { ok: true, data, answer: taskAnswer(before, { alreadyThere: true }), undo: null };

  if (data.todoItems.some((t) => t.id === ctx.newId)) return fail('bad_request');
  const mark = `${AGENT_MARK}${ctx.newId}`;
  const added = addTodoItem(data, r.listId, title, { priority: r.priority, dueAt, body, bodyFormat, bodyPlainText, quickCaptureId: mark });
  let next: AppData | null = { ...added, todoItems: added.todoItems.map((t) => (t.quickCaptureId === mark ? { ...t, id: ctx.newId } : t)) };
  const find = (d: AppData) => d.todoItems.find((t) => t.id === ctx.newId)!;
  if (r.box) next = placed(next, find(next), r.box);
  if (!next) return fail('planning_full');
  const task = find(next);
  return { ok: true, data: next, answer: taskAnswer(task), undo: { kind: 'added_task', id: task.id, updatedAt: task.updatedAt } };
}

function changeTask(data: AppData, grants: AgentGrants, r: Extract<AgentWriteRequest, { tool: 'set_status' | 'plan' }>): AgentWriteOutcome {
  if (typeof r.id !== 'string' || (r.tool === 'set_status' ? !STATUSES.includes(r.status) : !isBox(r.box))) return fail('bad_request');
  const task = agentScope(data, grants).tasks.find((t) => t.id === r.id);
  if (!task) return fail('not_found');
  if (!grants.write?.taskLists.includes(task.groupId)) return fail('read_only');
  const unchanged: AgentWriteOutcome = { ok: true, data, answer: taskAnswer(task, { unchanged: true }), undo: null };
  const done = (next: AppData, undo: (t: TodoItem) => AgentUndo): AgentWriteOutcome => {
    const after = next.todoItems.find((t) => t.id === task.id)!;
    return { ok: true, data: next, answer: taskAnswer(after), undo: undo(after) };
  };

  if (r.tool === 'set_status') {
    if (task.status === r.status) return unchanged;
    const before = {
      status: task.status,
      doneAt: task.doneAt,
      remindAt: task.remindAt,
      remindRepeat: task.remindRepeat,
      notified: data.notifiedReminderIds.filter((entry) => entry === task.id || (task.remindAt && entry === reminderNotifyKey(task.id, task.remindAt))),
    };
    return done(updateTodoItem(data, task.id, { status: r.status }), (t) => ({
      kind: 'status', id: t.id, before, after: { status: t.status, doneAt: t.doneAt }, step: { from: task.updatedAt, to: t.updatedAt },
    }));
  }
  // Planning shows open tasks only.
  if (!isTodoOpen(task.status)) return fail('task_closed');
  if (task.planInHub && planningQuadrantFromItem(task) === quadrantOfBox(r.box)) return unchanged;
  const next = placed(data, task, r.box);
  if (!next) return fail('planning_full');
  return done(next, (t) => ({ kind: 'plan', id: t.id, before: planFields(task), after: planFields(t), step: { from: task.updatedAt, to: t.updatedAt } }));
}

/** One request of an agent. It comes from outside and is checked here. */
export function writeForAgent(data: AppData, grants: AgentGrants, request: AgentWriteRequest, ctx: AgentWriteContext): AgentWriteOutcome {
  switch (request.tool) {
    case 'add_note':
      return addNote(data, grants, request, ctx);
    case 'add_task':
      return addTask(data, grants, request, ctx);
    case 'set_status':
    case 'plan':
      return changeTask(data, grants, request);
    default:
      return fail('bad_request');
  }
}

/** `changed`: the record is not as the agent left it. For something the agent added, `anyway` goes on. */
export type AgentUndoOutcome = { ok: true; data: AppData; step?: AgentStep } | { ok: false; error: 'gone' | 'changed' };

/** Whether every change from `from` to `to` is one of the known steps. A step that is missing means somebody else's. */
function onlySteps(from: string, to: string, steps: readonly AgentStep[]): boolean {
  const left = [...steps];
  for (let at = from; at !== to; ) {
    const next = left.findIndex((s) => s.from === at);
    if (next === -1) return false;
    at = left.splice(next, 1)[0]!.to;
  }
  return true;
}

const sameFields = <T extends object>(now: T, then: Partial<T>, keys: (keyof T)[]) => keys.every((k) => (now[k] ?? undefined) === (then[k] ?? undefined));

/**
 * Takes one change back. What an agent added goes to the archive, never away. A status or a place in Planning is put
 * back only while it is still the one the agent set; everything else in the task stays as it is.
 * `steps`: what agents changed in this record, and what undoing that changed. With only those since, an added task
 * holds nobody else's work and `changed` is not answered.
 */
export function undoForAgent(
  data: AppData,
  undo: AgentUndo,
  { anyway = false, now = new Date(), steps = [] }: { anyway?: boolean; now?: Date; steps?: readonly AgentStep[] } = {},
): AgentUndoOutcome {
  if (undo.kind === 'added_note') {
    const note = data.notes.find((n) => n.id === undo.id);
    if (!note || note.archived) return { ok: false, error: 'gone' };
    if (note.updatedAt !== undo.updatedAt && !anyway) return { ok: false, error: 'changed' };
    return { ok: true, data: patchNote(data, note.id, { archived: true }) };
  }
  const task = data.todoItems.find((t) => t.id === undo.id);
  if (!task || task.archived) return { ok: false, error: 'gone' };
  if (undo.kind === 'added_task') {
    if (!anyway && !onlySteps(undo.updatedAt, task.updatedAt, steps)) return { ok: false, error: 'changed' };
    return { ok: true, data: updateTodoItem(data, task.id, { archived: true }) };
  }
  const updatedAt = now.toISOString();
  const step = { from: task.updatedAt, to: updatedAt };
  const put = (d: AppData, fields: Partial<TodoItem>): AppData => ({
    ...d,
    todoItems: d.todoItems.map((t) => (t.id === task.id ? { ...t, ...fields, updatedAt } : t)),
  });
  if (undo.kind === 'plan') {
    const keys: (keyof PlanFields)[] = ['planInHub', 'planImportant', 'planUrgent', 'planFocusToday', 'planOrder'];
    if (!sameFields<PlanFields>(task, undo.after, keys)) return { ok: false, error: 'changed' };
    return { ok: true, data: put(data, Object.fromEntries(keys.map((k) => [k, undo.before[k]]))), step };
  }
  if (!sameFields(task, undo.after, ['status', 'doneAt'])) return { ok: false, error: 'changed' };
  const { status, doneAt, remindAt, remindRepeat, notified } = undo.before;
  const back = put(updateTodoItem(data, task.id, { status }), { doneAt });
  // Only finishing a task clears its reminder. After any other change, a missing one was removed by the user.
  if (!remindAt || task.remindAt || !isTodoOpen(status) || isTodoOpen(undo.after.status)) return { ok: true, data: back, step };
  // Without `notified` a reminder that already went off would go off again.
  return { ok: true, step, data: { ...put(back, { remindAt, remindRepeat }), notifiedReminderIds: [...new Set([...back.notifiedReminderIds, ...notified])] } };
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length <= 200;
const optionalText = (value: unknown) => value === undefined || text(value);

/** What the lines of the activity record say agents changed in one record, their undos included. */
export function agentSteps(rows: readonly { undo?: unknown; undoneStep?: unknown }[], id: string): AgentStep[] {
  return rows.flatMap((row) => {
    const undo = parseAgentUndo(row.undo);
    if (!undo || undo.id !== id || undo.kind === 'added_note' || undo.kind === 'added_task') return [];
    return [undo.step, row.undoneStep].filter((s): s is AgentStep => !!s && text((s as AgentStep).from) && text((s as AgentStep).to));
  });
}

/** An undo read back from the activity record; null when it is not one. */
export function parseAgentUndo(raw: unknown): AgentUndo | null {
  const u = raw as AgentUndo | null;
  if (!u || typeof u !== 'object' || !text(u.id)) return null;
  if (u.kind === 'added_note') return text(u.updatedAt) ? u : null;
  if (u.kind === 'added_task') return text(u.updatedAt) ? u : null;
  if (!u.before || typeof u.before !== 'object' || !u.after || typeof u.after !== 'object') return null;
  if (u.kind === 'status') {
    const { before: b, after: a } = u;
    const ok =
      [b.status, a.status].every((s) => STATUSES.includes(s)) && [b.doneAt, b.remindAt, b.remindRepeat, a.doneAt].every(optionalText) &&
      Array.isArray(b.notified) && b.notified.every(text);
    return ok ? u : null;
  }
  if (u.kind !== 'plan') return null;
  const flags = ['planInHub', 'planImportant', 'planUrgent', 'planFocusToday'] as const;
  const ok = [u.before, u.after].every(
    (f) => flags.every((k) => f[k] === undefined || typeof f[k] === 'boolean') && (f.planOrder === undefined || Number.isFinite(f.planOrder)),
  );
  return ok ? u : null;
}
