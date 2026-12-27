import { subtaskRefusal, todoTree, type TodoItem } from '../../model';
import type { TodoDropPlacement } from './TodoTaskRow';
import { groupedListOrder } from './todoListRows';

export type TodoDrop =
  | { kind: 'reorder'; beforeId: string | null }
  /** The task gets another parent (null: none). `beforeId` places it afterwards; undefined leaves it last. */
  | { kind: 'parent'; parentId: string | null; beforeId?: string | null };

/**
 * What a drop of `sourceId` on `targetId` does, placed in the whole list as it reads with its groups.
 * - The middle of a top-level row: the task becomes its sub-task.
 * - Above or below a top-level row: an ordinary task there (a sub-task dropped there becomes separate). Below a parent
 *   means below its whole group.
 * - Above or below a sub-task: a sibling of it, when the task may be one.
 * null when nothing would change or it may not be done.
 */
export function todoDropAction(
  list: readonly TodoItem[],
  allItems: readonly TodoItem[],
  sourceId: string,
  targetId: string,
  placement: TodoDropPlacement,
): TodoDrop | null {
  if (sourceId === targetId) return null;
  const tree = todoTree(allItems);
  const inList = new Set(list.map((t) => t.id));
  if (!inList.has(sourceId) || !inList.has(targetId)) return null;
  const shownParent = (id: string) => {
    const p = tree.parentOf.get(id);
    return p && inList.has(p) ? p : undefined;
  };

  if (placement === 'into') {
    if (tree.parentOf.get(sourceId) === targetId || shownParent(targetId)) return null;
    return subtaskRefusal(allItems, sourceId, targetId) === null ? { kind: 'parent', parentId: targetId } : null;
  }

  const order = groupedListOrder(list, allItems).map((t) => t.id);
  const moving = new Set([sourceId, ...(tree.childrenOf.get(sourceId) ?? []).map((t) => t.id)]);
  const rest = order.filter((id) => !moving.has(id));
  const targetParent = shownParent(targetId);
  let beforeId: string | null;
  if (placement === 'before') beforeId = targetId;
  else {
    let j = rest.indexOf(targetId) + 1;
    // Below a parent is below its whole group.
    if (!targetParent) while (j < rest.length && shownParent(rest[j]!) === targetId) j += 1;
    beforeId = rest[j] ?? null;
  }

  const nextParent = targetParent ?? null;
  const parentNow = shownParent(sourceId) ?? null;
  if (nextParent === parentNow) {
    let k = order.indexOf(sourceId) + 1;
    while (k < order.length && moving.has(order[k]!)) k += 1;
    if ((order[k] ?? null) === beforeId) return null;
    return { kind: 'reorder', beforeId };
  }
  if (nextParent !== null && subtaskRefusal(allItems, sourceId, nextParent) !== null) return null;
  return { kind: 'parent', parentId: nextParent, beforeId };
}
