/**
 * Changes that concern a task together with its sub-tasks. They are kept apart from `updateTodoItem`, which only ever
 * touches the one task it is given: a caller that must not reach other tasks (an AI agent) uses that one.
 */
import {
  isTodoOpen,
  nowIso,
  subtaskRefusal,
  todoSubtasks,
  todoSubtasksBeside,
  todoTree,
  type AppData,
  type NoteTodoLink,
  type TodoItem,
  type TodoStatus,
} from '../model';
import { clearReminderNotifyKeys, reminderNotifyEntryId } from '../../lib/reminderNotify';
import { addTodoItem, updateTodoItem } from './index';

type TodoPatch = Parameters<typeof updateTodoItem>[2];

const orderOf = (t: TodoItem) => t.sortOrder ?? 0;

/**
 * Renumbers one list in the order of `ordered`, each parent directly followed by its sub-tasks. An older version that
 * knows no sub-tasks then still shows them next to each other. Only `sortOrder` is written, never `updatedAt`.
 */
export function restampTodoList(data: AppData, groupId: string, ordered: readonly TodoItem[]): AppData {
  const { parentOf } = todoTree(data.todoItems);
  const children = new Map<string, TodoItem[]>();
  for (const t of ordered) {
    const parent = parentOf.get(t.id);
    if (!parent) continue;
    const siblings = children.get(parent);
    if (siblings) siblings.push(t);
    else children.set(parent, [t]);
  }
  const order = new Map<string, number>();
  for (const t of ordered) {
    if (parentOf.has(t.id)) continue;
    for (const row of [t, ...(children.get(t.id) ?? [])]) order.set(row.id, order.size * 10);
  }
  return {
    ...data,
    todoItems: data.todoItems.map((t) => {
      const next = t.groupId === groupId ? order.get(t.id) : undefined;
      return next === undefined || next === t.sortOrder ? t : { ...t, sortOrder: next };
    }),
  };
}

const listInOrder = (data: AppData, groupId: string) =>
  data.todoItems.filter((t) => t.groupId === groupId).sort((a, b) => orderOf(a) - orderOf(b));

/** Writes the parent of one task and puts the task last among the parent's sub-tasks, or right after its old parent. */
function putUnder(data: AppData, id: string, parentId: string | undefined): AppData {
  const before = todoTree(data.todoItems).parentOf.get(id);
  const groupId = data.todoItems.find((t) => t.id === (parentId ?? id))!.groupId;
  const next: AppData = {
    ...data,
    todoItems: data.todoItems.map((t) => (t.id === id ? { ...t, parentId, groupId, updatedAt: nowIso() } : t)),
  };
  const others = listInOrder(next, groupId).filter((t) => t.id !== id);
  const anchor = parentId ?? before;
  if (!anchor) return next;
  // After the anchor and everything under it.
  const last = others.reduce((at, t, i) => (t.id === anchor || todoTree(next.todoItems).parentOf.get(t.id) === anchor ? i : at), -1);
  const moved = next.todoItems.find((t) => t.id === id)!;
  return restampTodoList(next, groupId, [...others.slice(0, last + 1), moved, ...others.slice(last + 1)]);
}

/**
 * Makes `id` a sub-task of `parentId`, or an ordinary task again with null. A task of another list moves to the parent's
 * list. Unchanged data when it cannot be done.
 */
export function setTodoParent(data: AppData, id: string, parentId: string | null): AppData {
  const item = data.todoItems.find((t) => t.id === id);
  if (!item) return data;
  if (parentId === null) return item.parentId === undefined ? data : putUnder(data, id, undefined);
  if (todoTree(data.todoItems).parentOf.get(id) === parentId) return data;
  return subtaskRefusal(data.todoItems, id, parentId) ? data : putUnder(data, id, parentId);
}

/** Adds a new last sub-task. `id` is chosen by the caller so it can name the task. Unchanged data when it cannot be done. */
export function addSubTodoItem(
  data: AppData,
  parentId: string,
  id: string,
  title: string,
  extras: Omit<NonNullable<Parameters<typeof addTodoItem>[3]>, 'id'> = {},
): AppData {
  const parent = data.todoItems.find((t) => t.id === parentId);
  if (!parent || parent.archived === true || data.todoItems.some((t) => t.id === id)) return data;
  if (todoTree(data.todoItems).parentOf.has(parentId)) return data;
  const added = addTodoItem(data, parent.groupId, title, { ...extras, id });
  return putUnder(added, id, parentId);
}

/**
 * One change of a task as a person makes it. What a sub-task has to follow goes with it: a parent takes its sub-tasks
 * along to another list and into and out of the archive; a sub-task that goes to another list alone leaves its parent.
 */
export function updateTodoWithSubtasks(data: AppData, id: string, patch: TodoPatch): AppData {
  const item = data.todoItems.find((t) => t.id === id);
  if (!item) return data;
  const children = todoSubtasks(data.todoItems, id);
  let next = updateTodoItem(data, id, patch);

  const groupId = next.todoItems.find((t) => t.id === id)!.groupId;
  if (groupId !== item.groupId) {
    if (children.length > 0) for (const t of children) next = updateTodoItem(next, t.id, { groupId });
    else if (todoTree(data.todoItems).parentOf.has(id)) next = clearParent(next, id);
  }

  if (patch.archived === true && item.archived !== true) {
    // One stamp for all: restoring the parent brings back exactly what went with it.
    const archivedAt = next.todoItems.find((t) => t.id === id)!.archivedAt;
    const going = new Set(children.filter((t) => t.archived !== true).map((t) => t.id));
    for (const child of going) next = updateTodoItem(next, child, { archived: true });
    if (going.size > 0) next = { ...next, todoItems: next.todoItems.map((t) => (going.has(t.id) ? { ...t, archivedAt } : t)) };
  } else if (patch.archived === false && item.archived === true && item.archivedAt) {
    for (const t of children) {
      if (t.archived === true && t.archivedAt === item.archivedAt) next = updateTodoItem(next, t.id, { archived: false });
    }
  }
  return next;
}

function clearParent(data: AppData, id: string): AppData {
  return { ...data, todoItems: data.todoItems.map((t) => (t.id === id ? { ...t, parentId: undefined } : t)) };
}

/** Sets the status of a task and of those of its sub-tasks that are still open. */
export function setTodoStatusWithSubtasks(data: AppData, id: string, status: TodoStatus): AppData {
  const item = data.todoItems.find((t) => t.id === id);
  if (!item) return data;
  let next = updateTodoItem(data, id, { status });
  for (const t of todoSubtasksBeside(data.todoItems, item)) if (isTodoOpen(t.status)) next = updateTodoItem(next, t.id, { status });
  return next;
}

/** What a delete took away, enough to put it back exactly. */
export type RemovedTodos = { items: TodoItem[]; links: NoteTodoLink[]; notified: string[] };

/**
 * Deletes exactly the named tasks, and nothing because of its parent. The question the user answered named these; a
 * sub-task that came later stays, as an ordinary task.
 */
export function removeTodoItems(data: AppData, ids: readonly string[]): { data: AppData; removed: RemovedTodos } {
  const gone = new Set(ids);
  const items = data.todoItems.filter((t) => gone.has(t.id));
  const links = (data.noteTodoLinks ?? []).filter((l) => gone.has(l.todoId));
  const notified = data.notifiedReminderIds.filter((entry) => gone.has(reminderNotifyEntryId(entry)));
  if (items.length === 0) return { data, removed: { items, links, notified } };
  let notifiedReminderIds = data.notifiedReminderIds;
  for (const t of items) notifiedReminderIds = clearReminderNotifyKeys(notifiedReminderIds, t.id);
  return {
    data: {
      ...data,
      todoItems: data.todoItems.filter((t) => !gone.has(t.id)),
      notifiedReminderIds,
      ...(links.length > 0 ? { noteTodoLinks: (data.noteTodoLinks ?? []).filter((l) => !gone.has(l.todoId)) } : {}),
    },
    removed: { items, links, notified },
  };
}

/** Puts deleted tasks back as they were. A task that is there already is left alone; a list that is gone becomes the first one in use. */
export function restoreTodoItems(data: AppData, removed: RemovedTodos): AppData {
  const here = new Set(data.todoItems.map((t) => t.id));
  const lists = new Set(data.todoGroups.map((g) => g.id));
  const fallback = (data.todoGroups.find((g) => !g.archived) ?? data.todoGroups[0])?.id;
  const items = removed.items
    .filter((t) => !here.has(t.id))
    .map((t) => (lists.has(t.groupId) || !fallback ? t : { ...t, groupId: fallback }));
  if (items.length === 0) return data;
  const back = new Set(items.map((t) => t.id));
  const notes = new Set(data.notes.map((n) => n.id));
  const known = new Set((data.noteTodoLinks ?? []).map((l) => `${l.noteId}\u0000${l.todoId}`));
  const links = removed.links.filter((l) => back.has(l.todoId) && notes.has(l.noteId) && !known.has(`${l.noteId}\u0000${l.todoId}`));
  return {
    ...data,
    todoItems: [...items, ...data.todoItems],
    notifiedReminderIds: [
      ...new Set([...data.notifiedReminderIds, ...removed.notified.filter((entry) => back.has(reminderNotifyEntryId(entry)))]),
    ],
    ...(links.length > 0 ? { noteTodoLinks: [...(data.noteTodoLinks ?? []), ...links] } : {}),
  };
}

export type TodoPlace = Pick<TodoItem, 'id' | 'groupId' | 'parentId' | 'sortOrder'> & {
  /** The task right before it in its list, null for the first. A move renumbers the list, so `sortOrder` alone may not say. */
  prevId?: string | null;
};

/** Where tasks are, in list order, to take a move back later. */
export function todoPlaces(items: readonly TodoItem[], ids: readonly string[]): TodoPlace[] {
  const wanted = new Set(ids);
  const lists = new Set(items.filter((t) => wanted.has(t.id)).map((t) => t.groupId));
  return [...lists].flatMap((list) =>
    items
      .filter((t) => t.groupId === list)
      .sort((a, b) => orderOf(a) - orderOf(b))
      .flatMap(({ id, groupId, parentId, sortOrder }, i, all) =>
        wanted.has(id) ? [{ id, groupId, parentId, sortOrder, prevId: all[i - 1]?.id ?? null }] : [],
      ),
  );
}

/**
 * Takes a move back: each task that is still where the move put it (`after`) returns to its list, parent and position.
 * One that was moved again since, or whose old list is gone, stays.
 */
export function restoreTodoPlaces(data: AppData, before: readonly TodoPlace[], after: readonly TodoPlace[]): AppData {
  const lists = new Set(data.todoGroups.map((g) => g.id));
  const from = new Map(after.map((p) => [p.id, p]));
  const to = new Map(before.filter((p) => lists.has(p.groupId)).map((p) => [p.id, p]));
  const moved = new Set<string>();
  const todoItems = data.todoItems.map((t) => {
    const back = to.get(t.id);
    const put = from.get(t.id);
    if (!back || !put || t.groupId !== put.groupId || t.parentId !== put.parentId) return t;
    if (t.groupId === back.groupId && t.parentId === back.parentId && t.sortOrder === back.sortOrder) return t;
    moved.add(t.id);
    return { ...t, groupId: back.groupId, parentId: back.parentId, sortOrder: back.sortOrder, updatedAt: nowIso() };
  });
  if (moved.size === 0) return data;
  return before.reduce((d, p) => (moved.has(p.id) ? putAfter(d, p) : d), { ...data, todoItems });
}

/** Puts a task right after the one that was before it, when its number no longer does. Without that task the number decides. */
function putAfter(data: AppData, { id, groupId, prevId }: TodoPlace): AppData {
  const list = listInOrder(data, groupId);
  const at = list.findIndex((t) => t.id === id);
  const tied = [list[at - 1], list[at + 1]].some((t) => t && orderOf(t) === orderOf(list[at]!));
  if (prevId === undefined || (!tied && (list[at - 1]?.id ?? null) === prevId)) return data;
  const others = list.filter((t) => t.id !== id);
  const prev = others.findIndex((t) => t.id === prevId);
  if (prevId !== null && prev === -1) return data;
  return restampTodoList(data, groupId, [...others.slice(0, prev + 1), list[at]!, ...others.slice(prev + 1)]);
}
