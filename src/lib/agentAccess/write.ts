/**
 * What an agent may change: add a note or a task to a list the user opened for writing, change a task there (status,
 * place in Planning, title, date, priority, details in part, its parent or list, notes linked to it), archive a finished
 * one, label a note or task there, make a task list when the user allows it, and change a note in part where the user
 * opened notes for that. Nothing here deletes, and nothing rewrites a text the user has as a whole.
 *
 * Pure functions over the whole workspace, so the caller can run them inside one update: what is checked is what is
 * changed. Each change says how to take it back. A record that is closed answers like one that is missing.
 */
import { addTodoItem, createNoteWithContent, linkNoteTodo, patchNote, updateTodoItem } from '../../core/actions';
import { addSubTodoItem } from '../../core/actions/todoTree';
import { isTodoOpen, todoSubtasks, todoTree, type AppData, type TodoItem } from '../../core/model';
import {
  filterPlanningHubItems,
  planningAxesForQuadrant,
  planningOrderAtEnd,
  planningPatchForAddToHub,
  planningQuadrantFromItem,
} from '../planningMatrix';
import { reminderNotifyKey } from '../reminderNotify';
import { archiveTask } from './archive';
import { editTask } from './edit';
import { linkBetween, linkNote } from './link';
import { setLabels } from './labels';
import { addTaskList } from './lists';
import { moveTask } from './move';
import { editNote } from './noteEdit';
import { agentScope, NO_WRITE, type AgentGrants } from './scope';
import { AGENT_MARK, answer, quadrantOfBox, type AgentBox } from './view';
import {
  AGENT_NOTES_ADD_MAX,
  AGENT_UNDO_MAX_CHARS,
  AGENT_SUBTASKS_ADD_MAX,
  derivedId,
  dueAtFrom,
  fail,
  hasMask,
  isBox,
  manyLines,
  oneLine,
  PRIORITIES,
  repeated,
  STATUSES,
  taskAnswer,
  type AgentUndo,
  type AgentWriteContext,
  type AgentWriteOutcome,
  type AgentWriteRequest,
  type PlanFields,
} from './writeCommon';

export * from './writeCommon';
export { agentSteps, parseAgentUndo, undoForAgent, undoNeedsWords, type AgentUndoOutcome } from './undo';

const planFields = (t: TodoItem): PlanFields => ({
  planInHub: t.planInHub,
  planImportant: t.planImportant,
  planUrgent: t.planUrgent,
  planFocusToday: t.planFocusToday,
  planOrder: t.planOrder,
});

/** Into a box, at its end: only this task is written, never the order of the others. */
function placed(data: AppData, task: TodoItem, box: AgentBox): AppData {
  const hub = filterPlanningHubItems(data.todoItems);
  const quadrant = quadrantOfBox(box);
  const planOrder = planningOrderAtEnd(hub, quadrant);
  if (hub.some((t) => t.id === task.id)) return updateTodoItem(data, task.id, { ...planningAxesForQuadrant(quadrant), planOrder });
  return updateTodoItem(data, task.id, planningPatchForAddToHub(quadrant, planOrder));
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
  const subtitles = r.subtasks === undefined ? [] : Array.isArray(r.subtasks) ? r.subtasks.map((t) => oneLine(t)) : [null];
  if (title === null || details === null || dueAt === null || subtitles.includes(null)) return fail('bad_request');
  if ([r.listId, r.parentId].some((v) => v !== undefined && typeof v !== 'string') || (r.listId === undefined && r.parentId === undefined)) return fail('bad_request');
  if (r.subtasks !== undefined && (subtitles.length < 1 || subtitles.length > AGENT_SUBTASKS_ADD_MAX)) return fail('bad_request');
  if (r.noteIds !== undefined && !(Array.isArray(r.noteIds) && r.noteIds.length >= 1 && r.noteIds.length <= AGENT_NOTES_ADD_MAX && r.noteIds.every((id) => typeof id === 'string'))) return fail('bad_request');
  if ((r.priority !== undefined && !PRIORITIES.includes(r.priority)) || (r.box !== undefined && !isBox(r.box))) return fail('bad_request');
  const scope = agentScope(data, grants);
  const writable = (id: string) => grants.write?.taskLists.includes(id) === true;

  let parent: TodoItem | undefined;
  if (r.parentId !== undefined) {
    parent = scope.tasks.find((t) => t.id === r.parentId);
    if (!parent) return fail('not_found');
    if (r.listId !== undefined && r.listId !== parent.groupId) return fail('bad_request');
    if (!writable(parent.groupId)) return fail('read_only');
    const grand = todoTree(data.todoItems).parentOf.get(parent.id);
    if (grand !== undefined) {
      return scope.tasks.some((t) => t.id === grand) ? fail('one_level') : fail('not_found');
    }
    if (subtitles.length > 0) return fail('one_level');
  } else {
    // Checked here: `addTodoItem` puts a task of an unknown list into the first one.
    if (!scope.taskLists.some((g) => g.id === r.listId)) return fail('not_found');
    if (!writable(r.listId!)) return fail('read_only');
  }
  const noteIds = [...new Set(r.noteIds ?? [])];
  if (!noteIds.every((id) => scope.notes.some((n) => n.id === id))) return fail('not_found');
  const linkedNotes = noteIds.length ? { linkedNoteIds: noteIds } : {};
  const listId = parent?.groupId ?? r.listId!;
  const subtaskTitles = subtitles as string[];
  const { body, bodyFormat, bodyPlainText } = ctx.taskBody(details);
  if (hasMask(title, details, bodyPlainText ?? '', ...subtaskTitles)) return fail('has_mask');

  const tree = todoTree(data.todoItems);
  const visibleChildren = (id: string) => todoSubtasks(data.todoItems, id).filter((c) => scope.tasks.includes(c));
  const before = repeated(
    scope.tasks,
    ctx.now,
    (t) =>
      t.groupId === listId &&
      t.title === title &&
      (t.body ?? '') === body &&
      t.dueAt === dueAt &&
      tree.parentOf.get(t.id) === parent?.id &&
      noteIds.every((id) => linkBetween(data, id, t.id)) &&
      (subtaskTitles.length === 0 || visibleChildren(t.id).map((c) => c.title).join('\n') === subtaskTitles.join('\n')),
  );
  if (before) return { ok: true, data, answer: taskAnswer(data, grants, before, { alreadyThere: true, ...linkedNotes }), undo: null };

  const ids = [ctx.newId, ...subtaskTitles.map((_t, i) => derivedId(ctx.newId, i + 1))];
  if (data.todoItems.some((t) => ids.includes(t.id))) return fail('bad_request');
  const mark = (id: string) => `${AGENT_MARK}${id}`;
  const extras = { priority: r.priority, dueAt, body, bodyFormat, bodyPlainText, quickCaptureId: mark(ctx.newId) };
  let next = parent ? addSubTodoItem(data, parent.id, ctx.newId, title, extras) : addTodoItem(data, listId, title, { ...extras, id: ctx.newId });
  subtaskTitles.forEach((t, i) => {
    next = addSubTodoItem(next, ctx.newId, ids[i + 1]!, t, { quickCaptureId: mark(ids[i + 1]!) });
  });
  const find = (d: AppData, id: string) => d.todoItems.find((t) => t.id === id);
  if (ids.some((id) => !find(next, id))) return fail('bad_request');
  for (const id of noteIds) next = linkNoteTodo(next, id, ctx.newId);
  if (r.box) next = placed(next, find(next, ctx.newId)!, r.box);
  const task = find(next, ctx.newId)!;
  const subtasks = ids.slice(1).map((id) => ({ id, updatedAt: find(next, id)!.updatedAt }));
  return {
    ok: true,
    data: next,
    answer: taskAnswer(next, grants, task, linkedNotes, ids.slice(1)),
    // Its links go to the archive with it, as when the user archives a task, and come back with it.
    undo: { kind: 'added_task', id: task.id, updatedAt: task.updatedAt, ...(subtasks.length ? { subtasks } : {}), ...(noteIds.length ? { links: noteIds.length } : {}) },
  };
}

function changeTask(data: AppData, grants: AgentGrants, r: Extract<AgentWriteRequest, { tool: 'set_status' | 'plan' }>): AgentWriteOutcome {
  if (typeof r.id !== 'string' || (r.tool === 'set_status' ? !STATUSES.includes(r.status) : !isBox(r.box))) return fail('bad_request');
  const task = agentScope(data, grants).tasks.find((t) => t.id === r.id);
  if (!task) return fail('not_found');
  if (!grants.write?.taskLists.includes(task.groupId)) return fail('read_only');
  const unchanged: AgentWriteOutcome = { ok: true, data, answer: taskAnswer(data, grants, task, { unchanged: true }), undo: null };
  const done = (next: AppData, undo: (t: TodoItem) => AgentUndo): AgentWriteOutcome => {
    const after = next.todoItems.find((t) => t.id === task.id)!;
    return { ok: true, data: next, answer: taskAnswer(next, grants, after), undo: undo(after) };
  };

  if (r.tool === 'set_status') {
    if (task.status === r.status) return unchanged;
    const before = {
      status: task.status,
      doneAt: task.doneAt,
      ...(task.status === 'cancelled' ? { cancelledAt: task.cancelledAt ?? task.updatedAt } : {}),
      remindAt: task.remindAt,
      remindRepeat: task.remindRepeat,
      notified: data.notifiedReminderIds.filter((entry) => entry === task.id || (task.remindAt && entry === reminderNotifyKey(task.id, task.remindAt))),
    };
    // Only this task: its sub-tasks keep their own status.
    return done(updateTodoItem(data, task.id, { status: r.status }), (t) => ({
      kind: 'status', id: t.id, before, after: { status: t.status, doneAt: t.doneAt }, step: { from: task.updatedAt, to: t.updatedAt },
    }));
  }
  // Planning shows open tasks only.
  if (!isTodoOpen(task.status)) return fail('task_closed');
  if (task.planInHub && planningQuadrantFromItem(task) === quadrantOfBox(r.box)) return unchanged;
  const next = placed(data, task, r.box);
  return done(next, (t) => ({ kind: 'plan', id: t.id, before: planFields(task), after: planFields(t), step: { from: task.updatedAt, to: t.updatedAt } }));
}

/** One request of an agent. It comes from outside and is checked here. */
export function writeForAgent(data: AppData, grants: AgentGrants, request: AgentWriteRequest, ctx: AgentWriteContext): AgentWriteOutcome {
  const outcome = change(data, grants, request, ctx);
  return outcome.ok && outcome.undo && JSON.stringify(outcome.undo).length > AGENT_UNDO_MAX_CHARS ? fail('too_many_subtasks') : outcome;
}

function change(data: AppData, grants: AgentGrants, request: AgentWriteRequest, ctx: AgentWriteContext): AgentWriteOutcome {
  switch (request.tool) {
    case 'add_note':
      return addNote(data, grants, request, ctx);
    case 'add_task':
      return addTask(data, grants, request, ctx);
    case 'set_status':
    case 'plan':
      return changeTask(data, grants, request);
    case 'edit_task':
      return editTask(data, grants, request, ctx);
    case 'move_task':
      return moveTask(data, grants, request);
    case 'link_note':
      return linkNote(data, grants, request);
    case 'add_task_list':
      return addTaskList(data, grants, request, ctx);
    case 'edit_note':
      return editNote(data, grants, request, ctx);
    case 'archive_task':
      return archiveTask(data, grants, request);
    case 'set_labels':
      return setLabels(data, grants, request, ctx);
    default:
      return fail('bad_request');
  }
}
