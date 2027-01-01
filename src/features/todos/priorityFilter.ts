import { PRIORITY_OPTIONS, type Priority, type TodoItem } from '../../model';

/**
 * The priorities the To-dos page is narrowed to: a task with any of them is shown; none picked shows every task. It
 * lives while the page is open and is never stored. A task without a priority counts as Normal, as sorting ranks it
 * (`priorityRank`).
 */
export type PriorityFilter = readonly Priority[];

export const NO_PRIORITY_FILTER: PriorityFilter = Object.freeze([]);

export function effectivePriority(item: Pick<TodoItem, 'priority'>): Priority {
  return item.priority ?? 'normal';
}

export function passesPriorityFilter(item: Pick<TodoItem, 'priority'>, f: PriorityFilter): boolean {
  return f.length === 0 || f.includes(effectivePriority(item));
}

/** Adds or takes away one priority; kept in the order of the menu (Urgent first). */
export function togglePriority(f: PriorityFilter, p: Priority, on: boolean): PriorityFilter {
  const next = PRIORITY_OPTIONS.map((o) => o.value).filter((v) => (v === p ? on : f.includes(v)));
  return next.length === 0 ? NO_PRIORITY_FILTER : next;
}

/**
 * What a task made under this filter needs to stay in sight. `{}`: nothing, it passes as it is (no filter, or Normal is
 * picked and a new task has no priority). `{ priority }`: the one priority picked. null: several are picked and Normal
 * is not among them, so there is no single answer; nothing is written and the page keeps the task in sight itself.
 */
export function priorityForNewTask(f: PriorityFilter): { priority?: Priority } | null {
  if (f.length === 0 || f.includes('normal')) return {};
  if (f.length === 1) return { priority: f[0] };
  return null;
}
