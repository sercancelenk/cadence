/**
 * An agent links a note to a task, as the user does with *Link note*. The task's list must be open to it for writing;
 * the note only has to be open for reading, because nothing in the note changes, not even its date. A note or task the
 * agent cannot see, closed, locked, archived, hidden or missing, gets one answer: not found.
 *
 * There is no unlinking: the user takes a link away, with Undo or in Cadence.
 */
import { linkNoteTodo } from '../../core/actions';
import type { AppData } from '../../core/model';
import { agentScope, type AgentGrants } from './scope';
import { fail, taskAnswer, type AgentWriteOutcome, type AgentWriteRequest } from './writeCommon';

type LinkRequest = Extract<AgentWriteRequest, { tool: 'link_note' }>;

export const linkBetween = (data: AppData, noteId: string, taskId: string) =>
  (data.noteTodoLinks ?? []).find((l) => l.noteId === noteId && l.todoId === taskId);

export function linkNote(data: AppData, grants: AgentGrants, r: LinkRequest): AgentWriteOutcome {
  if (typeof r.id !== 'string' || typeof r.noteId !== 'string') return fail('bad_request');
  const scope = agentScope(data, grants);
  const task = scope.tasks.find((t) => t.id === r.id);
  if (!task) return fail('not_found');
  // Before the note is looked up, so this answer says nothing about the note.
  if (!grants.write?.taskLists.includes(task.groupId)) return fail('read_only');
  if (!scope.notes.some((n) => n.id === r.noteId)) return fail('not_found');
  const shown = (d: AppData, extra = {}) => taskAnswer(d, grants, task, { ...extra, linkedNoteIds: [r.noteId] });
  if (linkBetween(data, r.noteId, task.id)) return { ok: true, data, answer: shown(data, { unchanged: true }), undo: null };

  const next = linkNoteTodo(data, r.noteId, task.id);
  const link = linkBetween(next, r.noteId, task.id);
  if (!link) return fail('bad_request');
  return { ok: true, data: next, answer: shown(next), undo: { kind: 'link', id: task.id, noteId: r.noteId, linkId: link.id } };
}
