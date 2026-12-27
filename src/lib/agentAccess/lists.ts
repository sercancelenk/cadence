/**
 * A task list made by an agent, when the user lets agents make them. Main opens the new id for reading and writing
 * and marks it as made by an agent before it asks for the list, so no other list ever opens this way.
 */
import { addTodoGroup } from '../../core/actions';
import type { AppData } from '../../core/model';
import { maskText } from './mask';
import { agentScope, type AgentGrants } from './scope';
import { answer } from './view';
import {
  AGENT_LIST_NAME_MAX,
  AGENT_REPEAT_MS,
  fail,
  hasMask,
  oneLine,
  type AgentWriteContext,
  type AgentWriteOutcome,
  type AgentWriteRequest,
} from './writeCommon';

type ListRequest = Extract<AgentWriteRequest, { tool: 'add_task_list' }>;

export function addTaskList(data: AppData, grants: AgentGrants, r: ListRequest, ctx: AgentWriteContext): AgentWriteOutcome {
  const name = oneLine(r.name, AGENT_LIST_NAME_MAX);
  if (name === null) return fail('bad_request');
  if (hasMask(name)) return fail('has_mask');
  // A name that would be shown masked holds something that looks like a secret.
  if (maskText(name).hidden > 0) return fail('hidden_value');
  const write = grants.write;
  if (write?.createTaskLists !== true) return fail('cannot_create_lists');
  const made = write.madeTaskLists ?? [];
  const shown = (id: string, extra = {}) => answer({ ...extra, list: { id, name, canWrite: true } }, [id]);

  const since = new Date(ctx.now.getTime() - AGENT_REPEAT_MS).toISOString();
  const before = agentScope(data, grants).taskLists.find(
    (g) => g.id !== ctx.newId && made.includes(g.id) && write.taskLists.includes(g.id) && g.name === name && (g.createdAt ?? '') >= since,
  );
  if (before) return { ok: true, data, answer: shown(before.id, { alreadyThere: true }), undo: null };

  const id = ctx.newId;
  if (!grants.taskLists.includes(id) || !write.taskLists.includes(id) || !made.includes(id)) return fail('bad_request');
  if (data.todoGroups.some((g) => g.id === id)) return fail('bad_request');
  return { ok: true, data: addTodoGroup(data, name, id), answer: shown(id), undo: { kind: 'added_list', id } };
}
