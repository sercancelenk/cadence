import { createContext, useContext } from 'react';
import { todoProgress, todoSubtasksBeside, todoTree, type TodoItem, type TodoProgress } from '../../model';

/** What a Planning card shows about sub-tasks: a parent's progress, or a sub-task's parent. */
export type PlanningTreeInfo = { progress?: TodoProgress; parent?: Pick<TodoItem, 'id' | 'title'> };

const EMPTY: ReadonlyMap<string, PlanningTreeInfo> = new Map();
export const PlanningTreeContext = createContext<ReadonlyMap<string, PlanningTreeInfo>>(EMPTY);

export function usePlanningTreeInfo(id: string): PlanningTreeInfo | undefined {
  return useContext(PlanningTreeContext).get(id);
}

/** For the given tasks: progress of those that have sub-tasks, parent of those that are sub-tasks. */
export function planningTreeInfo(all: readonly TodoItem[], shown: readonly TodoItem[]): ReadonlyMap<string, PlanningTreeInfo> {
  const tree = todoTree(all);
  if (tree.parentOf.size === 0) return EMPTY;
  const byId = new Map(all.map((t) => [t.id, t]));
  const out = new Map<string, PlanningTreeInfo>();
  for (const t of shown) {
    const parentId = tree.parentOf.get(t.id);
    if (parentId) {
      const parent = byId.get(parentId);
      if (parent) out.set(t.id, { parent: { id: parent.id, title: parent.title } });
      continue;
    }
    const subs = todoSubtasksBeside(all, t);
    if (subs.length > 0) out.set(t.id, { progress: todoProgress(subs) });
  }
  return out;
}
