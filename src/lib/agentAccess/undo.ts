/**
 * Takes an agent's change back from the activity record. What an agent added goes to the archive, never away. Anything
 * else is put back only while it is still as the agent left it; everything else in the record stays as it is. A link an
 * agent made between a note and a task is taken away again, and only that one.
 */
import { patchNote, updateTodoGroup, updateTodoItem } from '../../core/actions';
import { restoreTodoPlaces, updateTodoWithSubtasks, type TodoPlace } from '../../core/actions/todoTree';
import { isTodoOpen, todoSubtasks, type AppData, type TodoItem } from '../../core/model';
import { isNoteEditorOpen } from '../noteEditorBusy';
import { bodyOf, sameBody } from './edit';
import { undoLabels } from './labels';
import { AGENT_MARK } from './view';
import { PRIORITIES, STATUSES, type AgentStep, type AgentUndo, type AgentWords, type EditFields, type PlanFields } from './writeCommon';

/**
 * `changed`: the record is not as the agent left it. For something the agent added, `anyway` goes on.
 * `missing`: what the change replaced is no longer kept, so it cannot be put back. `in_use`: the note is open in the editor.
 */
export type AgentUndoOutcome = { ok: true; data: AppData; step?: AgentStep } | { ok: false; error: 'gone' | 'changed' | 'missing' | 'in_use' };

type ActivityRows = readonly { undo?: unknown; undoneStep?: unknown }[];

export type AgentUndoOptions = {
  anyway?: boolean;
  now?: Date;
  /** What agents changed in this record, and what undoing that changed. With only those since, nobody else changed it. */
  steps?: readonly AgentStep[];
  /** The activity record, for a list: what the agents added to it. */
  rows?: ActivityRows;
  /** For an edit of a title or details: the words kept for this change, null when they are gone. */
  words?: AgentWords | null;
};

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

const samePlace = (t: TodoItem, p: TodoPlace) => t.groupId === p.groupId && (t.parentId ?? undefined) === (p.parentId ?? undefined);

function undoAddedTask(data: AppData, undo: Extract<AgentUndo, { kind: 'added_task' }>, task: TodoItem, o: AgentUndoOptions): AgentUndoOutcome {
  const made = [{ id: undo.id, updatedAt: undo.updatedAt }, ...(undo.subtasks ?? [])];
  const ids = new Set(made.map((m) => m.id));
  const tasks = made.map((m) => ({ m, t: data.todoItems.find((x) => x.id === m.id) }));
  const steps = (id: string) => (id === undo.id ? (o.steps ?? []) : agentSteps(o.rows ?? [], id));
  const untouched =
    tasks.every(({ m, t }) => !t || t.archived || onlySteps(m.updatedAt, t.updatedAt, steps(m.id))) &&
    // A task somebody else put under it would lose its parent.
    todoSubtasks(data.todoItems, task.id).every((c) => ids.has(c.id));
  if (!o.anyway && !untouched) return { ok: false, error: 'changed' };
  // One stamp for all of them, so restoring the parent in Cadence brings back exactly these.
  let next = updateTodoItem(data, task.id, { archived: true });
  const archivedAt = next.todoItems.find((t) => t.id === task.id)!.archivedAt;
  const going = new Set(tasks.slice(1).flatMap(({ t }) => (t && !t.archived ? [t.id] : [])));
  for (const id of going) next = updateTodoItem(next, id, { archived: true });
  if (going.size > 0) next = { ...next, todoItems: next.todoItems.map((t) => (going.has(t.id) ? { ...t, archivedAt } : t)) };
  return { ok: true, data: next };
}

/** A list an agent made goes to the archive while it holds only what agents added and nobody changed. */
function undoAddedList(data: AppData, id: string, rows: ActivityRows): AgentUndoOutcome {
  const list = data.todoGroups.find((g) => g.id === id);
  if (!list || list.archived) return { ok: false, error: 'gone' };
  const added = new Map<string, string>();
  for (const row of rows) {
    const u = parseAgentUndo(row.undo);
    if (u?.kind !== 'added_task') continue;
    added.set(u.id, u.updatedAt);
    for (const s of u.subtasks ?? []) added.set(s.id, s.updatedAt);
  }
  const untouched = data.todoItems
    .filter((t) => t.groupId === id)
    .every((t) => {
      if (!t.quickCaptureId?.startsWith(AGENT_MARK) || !added.has(t.id)) return false;
      return t.archived === true || onlySteps(added.get(t.id)!, t.updatedAt, agentSteps(rows, t.id));
    });
  if (!untouched) return { ok: false, error: 'changed' };
  return { ok: true, data: updateTodoGroup(data, id, { archived: true }) };
}

/** The whole note as it was, and only while it says what the agent left. A later word of the user is never replaced. */
function undoNoteEdit(data: AppData, id: string, words: AgentWords | null | undefined, now: Date): AgentUndoOutcome {
  const note = data.notes.find((n) => n.id === id);
  if (!note || note.archived) return { ok: false, error: 'gone' };
  if (note.locked || note.cipher) return { ok: false, error: 'changed' };
  if (!words?.title || !words.details) return { ok: false, error: 'missing' };
  if (note.title !== words.title.after || !sameBody(bodyOf(note), words.details.after)) return { ok: false, error: 'changed' };
  // An open editor could save its own copy over what is put back.
  if (isNoteEditorOpen(id)) return { ok: false, error: 'in_use' };
  const updatedAt = now.toISOString();
  const back = { title: words.title.before, ...bodyOf(words.details.before), body: words.details.before.body ?? '', updatedAt };
  return { ok: true, data: { ...data, notes: data.notes.map((n) => (n.id === id ? { ...n, ...back } : n)) }, step: { from: note.updatedAt, to: updatedAt } };
}

/** Out of the archive again: what went in with this change and is still there under its stamp. Nothing else changes. */
function undoArchive(data: AppData, undo: Extract<AgentUndo, { kind: 'archive' }>): AgentUndoOutcome {
  const task = data.todoItems.find((t) => t.id === undo.id);
  if (!task) return { ok: false, error: 'gone' };
  if (!task.archived || task.archivedAt !== undo.at) return { ok: false, error: 'changed' };
  const back = updateTodoWithSubtasks(data, undo.id, { archived: false });
  const focus = new Set(undo.tasks.filter((t) => t.focus).map((t) => t.id));
  const todoItems = focus.size ? back.todoItems.map((t) => (focus.has(t.id) && !t.archived ? { ...t, planFocusToday: true } : t)) : back.todoItems;
  return { ok: true, data: { ...back, todoItems }, step: { from: task.updatedAt, to: todoItems.find((t) => t.id === undo.id)!.updatedAt } };
}

/** `steps`: what agents changed in this record, and what undoing that changed. */
export function undoForAgent(data: AppData, undo: AgentUndo, options: AgentUndoOptions = {}): AgentUndoOutcome {
  const { anyway = false, now = new Date(), steps = [] } = options;
  if (undo.kind === 'added_note') {
    const note = data.notes.find((n) => n.id === undo.id);
    if (!note || note.archived) return { ok: false, error: 'gone' };
    if (!onlySteps(undo.updatedAt, note.updatedAt, steps) && !anyway) return { ok: false, error: 'changed' };
    return { ok: true, data: patchNote(data, note.id, { archived: true }) };
  }
  if (undo.kind === 'added_list') return undoAddedList(data, undo.id, options.rows ?? []);
  if (undo.kind === 'edit_note') return undoNoteEdit(data, undo.id, options.words, now);
  if (undo.kind === 'archive') return undoArchive(data, undo);
  if (undo.kind === 'link') {
    const links = data.noteTodoLinks ?? [];
    const left = links.filter((l) => !(l.id === undo.linkId && l.noteId === undo.noteId && l.todoId === undo.id));
    // Not `unlinkNoteTodo`: that takes away any link of the two, and the task's older `sourceNoteId`, which are the user's.
    return left.length === links.length ? { ok: false, error: 'gone' } : { ok: true, data: { ...data, noteTodoLinks: left } };
  }
  if (undo.kind === 'labels') return undoLabels(data, undo);
  const task = data.todoItems.find((t) => t.id === undo.id);
  if (!task || task.archived) return { ok: false, error: 'gone' };
  if (undo.kind === 'added_task') return undoAddedTask(data, undo, task, { ...options, anyway, steps });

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
  if (undo.kind === 'edit') {
    const words = options.words;
    const needsWords = undo.fields.includes('title') || undo.fields.includes('details');
    if (needsWords && !words) return { ok: false, error: 'missing' };
    const as = {
      title: !undo.fields.includes('title') || (words?.title !== undefined && task.title === words.title.after),
      details: !undo.fields.includes('details') || (words?.details !== undefined && sameBody(bodyOf(task), words.details.after)),
      due: !undo.fields.includes('due') || sameFields<EditFields>(task, undo.after, ['dueAt']),
      priority: !undo.fields.includes('priority') || sameFields<EditFields>(task, undo.after, ['priority']),
    };
    if (!Object.values(as).every(Boolean)) return { ok: false, error: 'changed' };
    // Put back exactly as it was, not through the editor's normal form.
    return {
      ok: true,
      step,
      data: put(data, {
        ...(undo.fields.includes('title') ? { title: words!.title!.before } : {}),
        ...(undo.fields.includes('details') ? bodyOf(words!.details!.before) : {}),
        ...(undo.fields.includes('due') ? { dueAt: undo.before.dueAt } : {}),
        ...(undo.fields.includes('priority') ? { priority: undo.before.priority } : {}),
      }),
    };
  }
  if (undo.kind === 'move') {
    const lists = new Set(data.todoGroups.map((g) => g.id));
    const where = (p: TodoPlace) => data.todoItems.find((t) => t.id === p.id);
    const still = undo.after.every((p) => {
      const t = where(p);
      return t !== undefined && !t.archived && samePlace(t, p);
    });
    if (!still || !undo.before.every((p) => lists.has(p.groupId))) return { ok: false, error: 'changed' };
    const back = restoreTodoPlaces(data, undo.before, undo.after);
    const moved = back.todoItems.find((t) => t.id === task.id)!;
    return { ok: true, data: back, step: { from: task.updatedAt, to: moved.updatedAt } };
  }
  if (!sameFields(task, undo.after, ['status', 'doneAt'])) return { ok: false, error: 'changed' };
  const { status, doneAt, cancelledAt, remindAt, remindRepeat, notified } = undo.before;
  const back = put(updateTodoItem(data, task.id, { status }), { doneAt, ...(cancelledAt && status === 'cancelled' ? { cancelledAt } : {}) });
  // Only finishing a task clears its reminder. After any other change, a missing one was removed by the user.
  if (!remindAt || task.remindAt || !isTodoOpen(status) || isTodoOpen(undo.after.status)) return { ok: true, data: back, step };
  // Without `notified` a reminder that already went off would go off again.
  return { ok: true, step, data: { ...put(back, { remindAt, remindRepeat }), notifiedReminderIds: [...new Set([...back.notifiedReminderIds, ...notified])] } };
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length <= 200;
const optionalText = (value: unknown) => value === undefined || text(value);
const isStep = (s: unknown): s is AgentStep => !!s && typeof s === 'object' && text((s as AgentStep).from) && text((s as AgentStep).to);

/** What the lines of the activity record say agents changed in one record, their undos included. */
export function agentSteps(rows: ActivityRows, id: string): AgentStep[] {
  return rows.flatMap((row) => {
    const undo = parseAgentUndo(row.undo);
    if (!undo || undo.id !== id || undo.kind === 'added_note' || undo.kind === 'added_task' || undo.kind === 'added_list' || undo.kind === 'link' || undo.kind === 'labels') return [];
    return [undo.step, row.undoneStep].filter(isStep);
  });
}

const isPlace = (p: unknown): p is TodoPlace => {
  const x = p as TodoPlace;
  return !!x && typeof x === 'object' && text(x.id) && text(x.groupId) && optionalText(x.parentId) && (x.prevId === null || optionalText(x.prevId)) && (x.sortOrder === undefined || Number.isFinite(x.sortOrder));
};

/** An undo read back from the activity record; null when it is not one. */
export function parseAgentUndo(raw: unknown): AgentUndo | null {
  const u = raw as AgentUndo | null;
  if (!u || typeof u !== 'object' || !text(u.id)) return null;
  if (u.kind === 'added_note') return text(u.updatedAt) ? u : null;
  if (u.kind === 'added_list') return u;
  if (u.kind === 'labels') {
    const idList = (l: unknown) => Array.isArray(l) && l.length <= 50 && l.every(text);
    const places = Array.isArray(u.removed) && u.removed.length <= 50 && u.removed.every((p) => text(p?.id) && Number.isInteger(p.at) && p.at >= 0);
    return idList(u.added) && places && (u.created === undefined || idList(u.created)) ? u : null;
  }
  if (u.kind === 'link') return text(u.noteId) && text(u.linkId) ? u : null;
  if (u.kind === 'edit_note') return isStep(u.step) ? u : null;
  if (u.kind === 'archive') {
    const listed = Array.isArray(u.tasks) && u.tasks.length > 0 && u.tasks.length <= 50 && u.tasks.every((x) => text(x?.id));
    return text(u.at) && listed && isStep(u.step) ? u : null;
  }
  if (u.kind === 'added_task') {
    const subtasks = u.subtasks === undefined || (Array.isArray(u.subtasks) && u.subtasks.length <= 50 && u.subtasks.every((s) => text(s?.id) && text(s?.updatedAt)));
    return text(u.updatedAt) && subtasks && (u.links === undefined || Number.isInteger(u.links)) ? u : null;
  }
  if (u.kind === 'move') {
    const ok = isStep(u.step) && [u.before, u.after].every((l) => Array.isArray(l) && l.length > 0 && l.length <= 50 && l.every(isPlace));
    return ok ? u : null;
  }
  if (!u.before || typeof u.before !== 'object' || !u.after || typeof u.after !== 'object') return null;
  if (u.kind === 'edit') {
    const fields: readonly string[] = ['title', 'details', 'due', 'priority'];
    const ok =
      isStep(u.step) && Array.isArray(u.fields) && u.fields.length > 0 && u.fields.every((f) => fields.includes(f)) &&
      [u.before, u.after].every((f) => optionalText(f.dueAt) && (f.priority === undefined || PRIORITIES.includes(f.priority)));
    return ok ? u : null;
  }
  if (u.kind === 'status') {
    const { before: b, after: a } = u;
    const ok =
      [b.status, a.status].every((s) => STATUSES.includes(s)) && [b.doneAt, b.cancelledAt, b.remindAt, b.remindRepeat, a.doneAt].every(optionalText) &&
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

/** Whether taking `undo` back needs the words main keeps for its change. */
export const undoNeedsWords = (undo: AgentUndo): boolean =>
  undo.kind === 'edit_note' || (undo.kind === 'edit' && (undo.fields.includes('title') || undo.fields.includes('details')));
