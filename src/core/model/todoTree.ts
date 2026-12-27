/**
 * Sub-tasks. `TodoItem.parentId` is optional and read defensively, like the parent of a note list: a parent counts only
 * if it exists, is in the same list and is itself a top-level task. A missing, dangling, self-referencing or cyclic
 * parent, or one in another list, makes the task an ordinary one. The stored value is never rewritten because of that,
 * so nothing is lost when an older version moved or deleted the parent.
 *
 * One level only. A sub-task is a full task of its own in every other respect.
 */
import type { TodoItem } from './index';

export type TodoTree = {
  /** Sub-task id → parent id, only for parents that count. */
  parentOf: ReadonlyMap<string, string>;
  /** Parent id → its sub-tasks in list order, archived ones included. */
  childrenOf: ReadonlyMap<string, readonly TodoItem[]>;
};

/** The item list is replaced, never mutated, when a task changes, so the array is the cache key. */
const trees = new WeakMap<readonly TodoItem[], TodoTree>();

const orderOf = (t: TodoItem) => t.sortOrder ?? 0;

function buildTree(items: readonly TodoItem[]): TodoTree {
  const byId = new Map(items.map((t) => [t.id, t]));
  /** The stored parent, if it can be one at all. */
  const candidate = (t: TodoItem | undefined): TodoItem | undefined => {
    if (!t?.parentId || t.parentId === t.id) return undefined;
    const parent = byId.get(t.parentId);
    return parent && parent.groupId === t.groupId ? parent : undefined;
  };
  const parentOf = new Map<string, string>();
  const childrenOf = new Map<string, TodoItem[]>();
  for (const t of items) {
    const parent = candidate(t);
    // A parent that has a parent itself (a chain or a cycle from an import) is no parent: one level only.
    if (!parent || candidate(parent)) continue;
    parentOf.set(t.id, parent.id);
    const siblings = childrenOf.get(parent.id);
    if (siblings) siblings.push(t);
    else childrenOf.set(parent.id, [t]);
  }
  for (const siblings of childrenOf.values()) siblings.sort((a, b) => orderOf(a) - orderOf(b));
  return { parentOf, childrenOf };
}

export function todoTree(items: readonly TodoItem[]): TodoTree {
  const known = trees.get(items);
  if (known) return known;
  const tree = buildTree(items);
  trees.set(items, tree);
  return tree;
}

const NONE: readonly TodoItem[] = [];

/** Every sub-task of `id`, archived ones included. */
export function todoSubtasks(items: readonly TodoItem[], id: string): readonly TodoItem[] {
  return todoTree(items).childrenOf.get(id) ?? NONE;
}

/**
 * The sub-tasks that are where their parent is: not archived under an active parent, archived under an archived one.
 * What a parent's row counts and shows, and what deleting it "with its sub-tasks" means.
 */
export function todoSubtasksBeside(items: readonly TodoItem[], parent: Pick<TodoItem, 'id' | 'archived'>): readonly TodoItem[] {
  const all = todoSubtasks(items, parent.id);
  const archived = parent.archived === true;
  return all.every((t) => (t.archived === true) === archived) ? all : all.filter((t) => (t.archived === true) === archived);
}

export type TodoProgress = {
  done: number;
  /** Cancelled sub-tasks are not part of the work, so they do not count. */
  total: number;
  open: number;
  /** Earliest due date among the open ones. */
  nextDueAt?: string;
};

export function todoProgress(subtasks: readonly TodoItem[]): TodoProgress {
  let done = 0;
  let open = 0;
  let nextDueAt: string | undefined;
  let next = Infinity;
  for (const t of subtasks) {
    if (t.status === 'done') done += 1;
    else if (t.status !== 'cancelled') {
      open += 1;
      const at = t.dueAt ? Date.parse(t.dueAt) : NaN;
      if (at < next) {
        next = at;
        nextDueAt = t.dueAt;
      }
    }
  }
  return { done, total: done + open, open, ...(nextDueAt ? { nextDueAt } : {}) };
}

export type SubtaskRefusal = 'missing' | 'self' | 'parent_is_subtask' | 'has_subtasks' | 'archived';

/** Why `id` cannot become a sub-task of `parentId`; null when it can. From another list it moves to the parent's. */
export function subtaskRefusal(items: readonly TodoItem[], id: string, parentId: string): SubtaskRefusal | null {
  if (id === parentId) return 'self';
  const item = items.find((t) => t.id === id);
  const parent = items.find((t) => t.id === parentId);
  if (!item || !parent) return 'missing';
  if (item.archived === true || parent.archived === true) return 'archived';
  const tree = todoTree(items);
  if (tree.parentOf.has(parentId)) return 'parent_is_subtask';
  return tree.childrenOf.has(id) ? 'has_subtasks' : null;
}
