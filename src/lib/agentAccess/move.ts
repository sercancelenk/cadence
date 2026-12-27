/**
 * An agent puts a task under a parent, takes it out, or moves it to another list. Both lists must be open to it for
 * writing. Nothing moves along without being named, with one exception the user would expect: a parent that goes to
 * another list takes its sub-tasks with it, and only when the agent may see every one of them (archived ones count and
 * are never seen). A parent the agent cannot see, in a closed list or missing, gets one answer: not found.
 */
import { updateTodoItem } from '../../core/actions';
import { setTodoParent, todoPlaces } from '../../core/actions/todoTree';
import { todoSubtasks, todoTree, type AppData } from '../../core/model';
import { agentScope, type AgentGrants } from './scope';
import { fail, taskAnswer, type AgentWriteOutcome, type AgentWriteRequest } from './writeCommon';

type MoveRequest = Extract<AgentWriteRequest, { tool: 'move_task' }>;

/** Each moved task is a line in the undo, which has to stay small. */
export const AGENT_MOVE_SUBTASKS_MAX = 20;

export function moveTask(data: AppData, grants: AgentGrants, r: MoveRequest): AgentWriteOutcome {
  const { parentId, listId } = r;
  if (typeof r.id !== 'string' || (parentId !== undefined && parentId !== null && typeof parentId !== 'string')) return fail('bad_request');
  if ((listId !== undefined && typeof listId !== 'string') || (parentId === undefined && listId === undefined)) return fail('bad_request');

  const scope = agentScope(data, grants);
  const writable = (id: string) => grants.write?.taskLists.includes(id) === true;
  const task = scope.tasks.find((t) => t.id === r.id);
  if (!task) return fail('not_found');
  if (!writable(task.groupId)) return fail('read_only');
  const visible = new Set(scope.tasks.map((t) => t.id));
  const tree = todoTree(data.todoItems);
  const children = todoSubtasks(data.todoItems, task.id);
  const childrenSeen = children.every((c) => visible.has(c.id));
  const unchanged = (): AgentWriteOutcome => ({ ok: true, data, answer: taskAnswer(data, grants, task, { unchanged: true }), undo: null });

  let next: AppData;
  let moved = [task.id];
  if (typeof parentId === 'string') {
    const parent = scope.tasks.find((t) => t.id === parentId);
    if (!parent) return fail('not_found');
    if (!writable(parent.groupId)) return fail('read_only');
    if (listId !== undefined && listId !== parent.groupId) return fail('bad_request');
    if (parent.id === task.id) return fail('bad_request');
    const grand = tree.parentOf.get(parent.id);
    if (grand !== undefined) return visible.has(grand) ? fail('one_level') : fail('not_found');
    if (children.length > 0) return childrenSeen ? fail('one_level') : fail('not_found');
    if (tree.parentOf.get(task.id) === parent.id) return unchanged();
    next = setTodoParent(data, task.id, parent.id);
    if (next === data) return fail('bad_request');
  } else {
    const target = listId ?? task.groupId;
    if (listId !== undefined) {
      if (!scope.taskLists.some((g) => g.id === listId)) return fail('not_found');
      if (!writable(listId)) return fail('read_only');
    }
    const parent = tree.parentOf.get(task.id);
    // A parent the agent cannot see is not one it can take the task out of.
    const leaves = parentId === null && parent !== undefined && visible.has(parent);
    if (target === task.groupId) {
      if (!leaves) return unchanged();
      next = setTodoParent(data, task.id, null);
    } else {
      // Going to another list alone takes it out of its parent.
      if (parent !== undefined && !visible.has(parent)) return fail('not_found');
      if (!childrenSeen) return fail('not_found');
      if (children.length > AGENT_MOVE_SUBTASKS_MAX) return fail('too_many_subtasks');
      moved = [task.id, ...children.map((c) => c.id)];
      next = moved.reduce((d, id) => updateTodoItem(d, id, { groupId: target }), data);
      // A sub-task in another list than its parent's is an ordinary task; the stored parent is cleared as a person's move does.
      if (parent !== undefined) next = { ...next, todoItems: next.todoItems.map((t) => (t.id === task.id ? { ...t, parentId: undefined } : t)) };
    }
  }
  const after = next.todoItems.find((t) => t.id === task.id)!;
  return {
    ok: true,
    data: next,
    answer: taskAnswer(next, grants, after, {}, moved.slice(1)),
    undo: {
      kind: 'move',
      id: task.id,
      before: todoPlaces(data.todoItems, moved),
      // Only looked at to see whether each task is still there.
      after: todoPlaces(next.todoItems, moved).map(({ id, groupId, parentId }) => ({ id, groupId, parentId })),
      step: { from: task.updatedAt, to: after.updatedAt },
    },
  };
}
