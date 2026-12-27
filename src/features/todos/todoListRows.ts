import { isTodoOpen, todoProgress, todoSubtasksBeside, todoTree, type TodoItem, type TodoProgress } from '../../model';
import type { SortMode } from './todoPreferences';

/** One row of a list and, when it is a parent, the sub-tasks shown under it. */
export type TodoRowUnit = {
  item: TodoItem;
  /** Sub-tasks beside the parent (arrow, progress). Empty for a plain task and for a sub-task. */
  subtasks: readonly TodoItem[];
  progress: TodoProgress | null;
  /** Whether the group is shown open (stored state, or opened by a search, filter or focus link). */
  open: boolean;
  /** The sub-tasks shown under the row, in order. While the group is closed, only those being edited. */
  children: TodoItem[];
  /** For a sub-task that stands on its own because its parent is not shown here: that parent. */
  parent?: TodoItem;
};

export type TodoRowsInput = {
  /** The tasks of one list in the current view, already sorted. */
  list: readonly TodoItem[];
  /** Every task, for the tree and for parents that are not in `list`. */
  allItems: readonly TodoItem[];
  /** Search and status filter: each task is judged by itself. */
  matches: (item: TodoItem) => boolean;
  hideDone: boolean;
  /** True when a search or status filter is on; a group with a matching sub-task then opens. */
  filtering: boolean;
  closedParents: ReadonlySet<string>;
  /** A task a focus link points at; its group opens. */
  focusedId?: string | null;
  /** Whether a task is being edited; folding its group must not throw the unsaved words away. */
  isEditing?: (id: string) => boolean;
  sortMode: SortMode;
};

const dueValue = (iso: string | undefined) => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(at) ? Infinity : at;
};

/**
 * The rows of one list. THE RULE: no task is ever hidden because of its parent. A sub-task goes under its parent only
 * when that parent's row is shown here; otherwise it is a row of its own, tagged with the parent when it exists.
 */
export function buildTodoRows(input: TodoRowsInput): { active: TodoRowUnit[]; closed: TodoRowUnit[] } {
  const { list, allItems, matches, hideDone, filtering, closedParents, focusedId, isEditing, sortMode } = input;
  const tree = todoTree(allItems);
  const byId = new Map(allItems.map((t) => [t.id, t]));
  const shown = (t: TodoItem) => matches(t) && (!hideDone || isTodoOpen(t.status));
  const shownIds = new Set(list.filter(shown).map((t) => t.id));

  const childrenOf = new Map<string, TodoItem[]>();
  const tops: TodoItem[] = [];
  for (const t of list) {
    if (!shownIds.has(t.id)) continue;
    const parentId = tree.parentOf.get(t.id);
    if (parentId && shownIds.has(parentId)) {
      const siblings = childrenOf.get(parentId);
      if (siblings) siblings.push(t);
      else childrenOf.set(parentId, [t]);
    } else tops.push(t);
  }

  const units = tops.map((item): TodoRowUnit => {
    const isParent = !tree.parentOf.has(item.id);
    const subtasks = isParent ? todoSubtasksBeside(allItems, item) : [];
    const nested = childrenOf.get(item.id) ?? [];
    const kids = [...nested.filter((t) => isTodoOpen(t.status)), ...nested.filter((t) => !isTodoOpen(t.status))];
    const opened =
      !closedParents.has(item.id) ||
      (filtering && kids.length > 0) ||
      (!!focusedId && kids.some((t) => t.id === focusedId));
    const stored = item.parentId && item.parentId !== item.id ? byId.get(item.parentId) : undefined;
    return {
      item,
      subtasks,
      progress: subtasks.length > 0 ? todoProgress(subtasks) : null,
      open: opened,
      children: opened ? kids : isEditing ? kids.filter((t) => isEditing(t.id)) : [],
      ...(stored ? { parent: stored } : {}),
    };
  });

  if (sortMode === 'due') {
    // A parent ranks by the earliest of its own date and those of its open sub-tasks. Stable: ties keep list order.
    const key = (u: TodoRowUnit) => Math.min(dueValue(u.item.dueAt), dueValue(u.progress?.nextDueAt));
    const at = new Map(units.map((u, i) => [u.item.id, i]));
    units.sort((a, b) => key(a) - key(b) || at.get(a.item.id)! - at.get(b.item.id)!);
  }

  return {
    active: units.filter((u) => isTodoOpen(u.item.status)),
    closed: units.filter((u) => !isTodoOpen(u.item.status)),
  };
}

/** The id of the row that holds `id`: its own, or its parent's when it is shown nested. */
export function unitIdHolding(units: readonly TodoRowUnit[], id: string | null): string | null {
  if (!id) return null;
  for (const u of units) if (u.item.id === id || u.children.some((c) => c.id === id)) return u.item.id;
  return null;
}

/**
 * A list as it reads with groups: every top-level task followed by its sub-tasks, filters ignored. A reorder is placed
 * in this order, so a drop lands where it was seen even when a filter hides tasks between.
 */
export function groupedListOrder(list: readonly TodoItem[], allItems: readonly TodoItem[]): TodoItem[] {
  const { parentOf } = todoTree(allItems);
  const inList = new Set(list.map((t) => t.id));
  const kids = new Map<string, TodoItem[]>();
  for (const t of list) {
    const p = parentOf.get(t.id);
    if (p && inList.has(p)) {
      const siblings = kids.get(p);
      if (siblings) siblings.push(t);
      else kids.set(p, [t]);
    }
  }
  const out: TodoItem[] = [];
  for (const t of list) {
    const p = parentOf.get(t.id);
    if (p && inList.has(p)) continue;
    out.push(t, ...(kids.get(t.id) ?? []));
  }
  return out;
}
