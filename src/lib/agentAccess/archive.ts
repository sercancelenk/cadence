/**
 * An agent puts a finished task into the archive, as the user does from the task's menu; its sub-tasks go with it. Only
 * finished work: a task that is still open, or has an open sub-task, stays. Nothing is deleted, the task stays in Activity,
 * and Undo brings back exactly what went.
 */
import { updateTodoWithSubtasks } from '../../core/actions/todoTree';
import { isTodoOpen, todoSubtasks, type AppData } from '../../core/model';
import { isTodoEditorBusy } from '../todoEditorBusy';
import { AGENT_MOVE_SUBTASKS_MAX } from './move';
import { agentScope, finishedTasks, type AgentGrants } from './scope';
import { answer, maskedRecord } from './view';
import { fail, type AgentWriteOutcome, type AgentWriteRequest } from './writeCommon';

export function archiveTask(data: AppData, grants: AgentGrants, r: Extract<AgentWriteRequest, { tool: 'archive_task' }>): AgentWriteOutcome {
  if (typeof r.id !== 'string') return fail('bad_request');
  const scope = agentScope(data, grants);
  // An archived one is found too, so asking twice says so instead of "not found". The report names it anyway.
  const task = scope.tasks.find((t) => t.id === r.id) ?? finishedTasks(data, grants).find((t) => t.id === r.id);
  if (!task) return fail('not_found');
  if (!grants.write?.taskLists.includes(task.groupId)) return fail('read_only');
  const shown = (extra: object, ids: string[] = []) =>
    answer({ ...extra, task: { id: task.id, title: maskedRecord(task).title, status: task.status, archived: true } }, [task.id, ...ids]);
  if (task.archived) return { ok: true, data, answer: shown({ unchanged: true }), undo: null };
  if (isTodoOpen(task.status)) return fail('task_open');
  const going = todoSubtasks(data.todoItems, task.id).filter((t) => !t.archived);
  // Nothing goes along that the agent may not see, as when it moves a task.
  if (!going.every((c) => scope.tasks.includes(c))) return fail('not_found');
  if (going.some((c) => isTodoOpen(c.status))) return fail('task_open');
  if (going.length > AGENT_MOVE_SUBTASKS_MAX) return fail('too_many_subtasks');
  const all = [task, ...going];
  if (all.some((t) => isTodoEditorBusy(t.id))) return fail('in_use');

  const next = updateTodoWithSubtasks(data, task.id, { archived: true });
  const after = next.todoItems.find((t) => t.id === task.id)!;
  if (!after.archivedAt) return fail('bad_request');
  return {
    ok: true,
    data: next,
    answer: shown(going.length ? { subtasksArchived: going.length } : {}, going.map((c) => c.id)),
    undo: {
      kind: 'archive',
      id: task.id,
      at: after.archivedAt,
      tasks: all.map((t) => ({ id: t.id, ...(t.planFocusToday ? { focus: true } : {}) })),
      step: { from: task.updatedAt, to: after.updatedAt },
    },
  };
}
