import { labelNameKey, labelsOf, priorityRank, todoStatusRank } from '../../model';
import { NO_LABEL_FILTER, passesLabelFilter, type LabelFilterValue } from '../labels/labelFilterModel';
import { NO_PRIORITY_FILTER, passesPriorityFilter, type PriorityFilter } from './priorityFilter';
import type { Label, TodoGroup, TodoItem } from '../../model';
import { legacyBodyPlainText } from './todoBody';
import { matchesStatusFilter, type SortMode, type StatusFilter } from './todoPreferences';

function cmpDateDesc(a?: string, b?: string): number {
  const ta = a ? Date.parse(a) : NaN;
  const tb = b ? Date.parse(b) : NaN;
  const aBad = Number.isNaN(ta);
  const bBad = Number.isNaN(tb);
  if (aBad && bBad) return 0;
  if (aBad) return 1;
  if (bBad) return -1;
  return tb - ta;
}

/** Build per-group item lists sorted according to the active sort mode. */
export function buildItemsByGroup(
  todoGroups: TodoGroup[],
  todoItems: TodoItem[],
  sortMode: SortMode,
): Map<string, TodoItem[]> {
  const m = new Map<string, TodoItem[]>();
  for (const g of todoGroups) m.set(g.id, []);
  for (const it of todoItems) {
    const arr = m.get(it.groupId) ?? [];
    arr.push(it);
    m.set(it.groupId, arr);
  }
  const orderOf = (x: TodoItem) => x.sortOrder ?? 0;
  const dueOf = (x: TodoItem) => (x.dueAt ? Date.parse(x.dueAt) : Infinity);

  for (const arr of m.values()) {
    arr.sort((a, b) => {
      if (sortMode === 'priority') {
        const dp = priorityRank(a.priority) - priorityRank(b.priority);
        if (dp !== 0) return dp;
        return orderOf(a) - orderOf(b);
      }
      if (sortMode === 'due') {
        const dd = dueOf(a) - dueOf(b);
        if (dd !== 0) return dd;
        return orderOf(a) - orderOf(b);
      }
      if (sortMode === 'status') {
        const ds = todoStatusRank(a.status) - todoStatusRank(b.status);
        if (ds !== 0) return ds;
        return orderOf(a) - orderOf(b);
      }
      if (sortMode === 'created') {
        const d = cmpDateDesc(a.createdAt, b.createdAt);
        if (d !== 0) return d;
        return orderOf(a) - orderOf(b);
      }
      if (sortMode === 'updated') {
        const d = cmpDateDesc(a.updatedAt, b.updatedAt);
        if (d !== 0) return d;
        return orderOf(a) - orderOf(b);
      }
      if (sortMode === 'completed') {
        const d = cmpDateDesc(a.doneAt, b.doneAt);
        if (d !== 0) return d;
        return orderOf(a) - orderOf(b);
      }
      return orderOf(a) - orderOf(b);
    });
  }
  return m;
}

/** Title, description or, with the labels given, the name of one of its labels. */
export function todoMatchesSearchQuery(item: TodoItem, query: string, labels?: ReadonlyMap<string, Label>): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    item.title.toLowerCase().includes(q) ||
    legacyBodyPlainText(item).toLowerCase().includes(q) ||
    (!!labels && !!item.labelIds && labelsOf(item, labels).some((l) => labelNameKey(l.name).includes(labelNameKey(query))))
  );
}

export type TodoFilters = {
  query: string;
  status: StatusFilter;
  labels?: LabelFilterValue;
  priorities?: PriorityFilter;
  /** Tasks made under the label or priority filter that it had no single answer for: those two let them through. */
  kept?: ReadonlySet<string>;
  labelsById?: ReadonlyMap<string, Label>;
};

/** Whether the search, the status, label and priority filters all let a task through. */
export function todoPassesFilters(item: TodoItem, f: TodoFilters): boolean {
  return (
    todoPassesNarrowing(item, f) && todoMatchesSearchQuery(item, f.query, f.labelsById) && matchesStatusFilter(item.status, f.status)
  );
}

/** The label and priority filters alone (a task kept in sight passes them). */
export function todoPassesNarrowing(item: TodoItem, f: Pick<TodoFilters, 'labels' | 'priorities' | 'kept'>): boolean {
  if (f.kept?.has(item.id)) return true;
  return passesLabelFilter(item, f.labels ?? NO_LABEL_FILTER) && passesPriorityFilter(item, f.priorities ?? NO_PRIORITY_FILTER);
}
