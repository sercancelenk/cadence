/**
 * An agent changes a task it may write to: its title, due date, priority, or its details by adding at the end or by
 * changing one phrase (`bodyEdit.ts`). Only this one task is changed, with `updateTodoItem`.
 *
 * Hidden values stay hidden: a title that holds one is not changed, text with a mask in it is refused, and after the
 * change every value that was hidden must still be hidden. Masks depend on what is around them ("Wifi password" over a
 * line hides that line), so a rename alone could show a password. Whether one particular change would do so depends on the
 * hidden value and so says something about it. That is why text over or beside a mask is not changed at all: the agent
 * sees the mask, so that answer tells it nothing.
 */
import { updateTodoItem } from '../../core/actions';
import type { AppData, TodoItem } from '../../core/model';
import { isTodoEditorBusy } from '../todoEditorBusy';
import { appendToBody, replaceInBody, type BodyFields } from './bodyEdit';
import { hiddenValues } from './mask';
import { agentScope, type AgentGrants } from './scope';
import { recordText } from './view';
import {
  dueAtFrom,
  fail,
  hasMask,
  manyLines,
  oneLine,
  PRIORITIES,
  seenOnly,
  taskAnswer,
  type AgentWords,
  type AgentWriteContext,
  type AgentWriteOutcome,
  type AgentWriteRequest,
  type EditedField,
} from './writeCommon';

type EditRequest = Extract<AgentWriteRequest, { tool: 'edit_task' }>;

const FIND_MAX = 1_000;
const WITH_MAX = 2_000;

export const bodyOf = (t: Pick<TodoItem, 'body' | 'bodyFormat' | 'bodyPlainText'>): BodyFields => ({
  body: t.body,
  bodyFormat: t.bodyFormat,
  bodyPlainText: t.bodyPlainText,
});

export const sameBody = (a: BodyFields, b: BodyFields) =>
  (a.body ?? undefined) === (b.body ?? undefined) &&
  (a.bodyFormat ?? undefined) === (b.bodyFormat ?? undefined) &&
  (a.bodyPlainText ?? undefined) === (b.bodyPlainText ?? undefined);

/** Every value hidden in `before` is hidden in `after` as well, as often. */
export function keepsHidden(before: string, after: string): boolean {
  const left = hiddenValues(after);
  for (const value of hiddenValues(before)) {
    const at = left.indexOf(value);
    if (at === -1) return false;
    left.splice(at, 1);
  }
  return true;
}

/** A phrase as the agent copied it from an answer: one line, nothing it could not have read. */
const phrase = (value: unknown, min: number, max: number): string | null =>
  typeof value === 'string' && value.length >= min && value.length <= max && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(value) ? value : null;

export function editTask(data: AppData, grants: AgentGrants, r: EditRequest, ctx: AgentWriteContext): AgentWriteOutcome {
  if (typeof r.id !== 'string' || typeof r.updatedAt !== 'string') return fail('bad_request');
  if ([r.title, r.due, r.priority, r.appendDetails, r.replace].every((v) => v === undefined)) return fail('bad_request');
  const title = r.title === undefined ? undefined : oneLine(r.title);
  const dueAt = r.due === null ? '' : dueAtFrom(r.due);
  const priority = r.priority === null ? '' : r.priority;
  const append = r.appendDetails === undefined ? undefined : manyLines(r.appendDetails);
  const find = r.replace === undefined ? undefined : phrase(r.replace?.find, 1, FIND_MAX);
  const by = r.replace === undefined ? undefined : phrase(seenOnly(r.replace?.with), 0, WITH_MAX);
  if (title === null || dueAt === null || append === null || append === '' || find === null || by === null) return fail('bad_request');
  if (priority !== undefined && priority !== '' && !PRIORITIES.includes(priority)) return fail('bad_request');
  if ((find === undefined) !== (by === undefined)) return fail('bad_request');

  const task = agentScope(data, grants).tasks.find((t) => t.id === r.id);
  if (!task) return fail('not_found');
  if (!grants.write?.taskLists.includes(task.groupId)) return fail('read_only');
  if (task.updatedAt !== r.updatedAt) return fail('changed_since');
  if (isTodoEditorBusy(task.id)) return fail('in_use');
  if (hasMask(title ?? '', append ?? '', find ?? '', by ?? '')) return fail('has_mask');
  if (title !== undefined && title !== task.title && hiddenValues(recordText(task)).length > 0) return fail('hidden_value');

  let fields = bodyOf(task);
  if (find !== undefined && by !== undefined) {
    const replaced = replaceInBody({ title: task.title, ...fields }, find, by);
    if (!replaced.ok) return fail(replaced.error);
    fields = replaced.fields;
  }
  if (append !== undefined) {
    const addition = ctx.taskBody(append);
    if (hasMask(addition.bodyPlainText ?? '')) return fail('has_mask');
    const appended = appendToBody(fields, append, addition);
    if (appended === 'unreadable') return fail('unreadable');
    if (appended === null) return fail('bad_request');
    fields = appended;
  }
  const nextTitle = title ?? task.title;
  // A second look; the rules above should leave nothing for it.
  if (!keepsHidden(recordText(task), recordText({ title: nextTitle, ...fields }))) return fail('hidden_value');

  const edited: EditedField[] = [];
  if (nextTitle !== task.title) edited.push('title');
  if (!sameBody(fields, bodyOf(task))) edited.push('details');
  if (dueAt !== undefined && (dueAt || undefined) !== task.dueAt) edited.push('due');
  if (priority !== undefined && (priority || undefined) !== task.priority) edited.push('priority');
  if (edited.length === 0) return { ok: true, data, answer: taskAnswer(data, grants, task, { unchanged: true }), undo: null };

  const next = updateTodoItem(data, task.id, {
    ...(edited.includes('title') ? { title: nextTitle } : {}),
    // '' clears; the body itself is never empty here.
    ...(edited.includes('details') ? { body: fields.body ?? '', bodyFormat: fields.bodyFormat, bodyPlainText: fields.bodyPlainText ?? '' } : {}),
    ...(edited.includes('due') ? { dueAt } : {}),
    ...(edited.includes('priority') ? { priority } : {}),
  });
  const after = next.todoItems.find((t) => t.id === task.id)!;
  const words: AgentWords = {
    ...(edited.includes('title') ? { title: { before: task.title, after: after.title } } : {}),
    ...(edited.includes('details') ? { details: { before: bodyOf(task), after: bodyOf(after) } } : {}),
  };
  return {
    ok: true,
    data: next,
    answer: taskAnswer(next, grants, after),
    undo: {
      kind: 'edit',
      id: task.id,
      fields: edited,
      before: { dueAt: task.dueAt, priority: task.priority },
      after: { dueAt: after.dueAt, priority: after.priority },
      step: { from: task.updatedAt, to: after.updatedAt },
    },
    ...(words.title || words.details ? { words } : {}),
  };
}
