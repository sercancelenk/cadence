/** The note and task lists the settings screen offers for agents, and what ticking one does. */
import type { AppData } from '../../model';
import { effectivelyArchivedGroupIds, effectiveParentId, groupDescendantIds } from '../../core/model/noteGroupTree';
import { NO_GRANTS, type AgentGrants } from '../../lib/agentAccess/scope';

export type NoteListRow = { id: string; name: string; depth: number; children: string[] };

/** Lists in tree order: a list, then what is inside it. Archived lists are never open to agents, so not offered. */
export function noteListRows(groups: AppData['noteGroups']): NoteListRow[] {
  const archived = effectivelyArchivedGroupIds(groups);
  const shown = groups.filter((g) => !archived.has(g.id)).sort((a, b) => a.sortOrder - b.sortOrder);
  const rows: NoteListRow[] = [];
  const addInside = (parent: string | undefined, depth: number) => {
    for (const g of shown) {
      if (effectiveParentId(groups, g.id) !== parent) continue;
      const children = groupDescendantIds(groups, g.id).filter((id) => !archived.has(id));
      rows.push({ id: g.id, name: g.name, depth, children });
      addInside(g.id, depth + 1);
    }
  };
  addInside(undefined, 0);
  return rows;
}

/** Opening a list opens the lists inside it now; one made later starts closed. Closing closes them all. */
export function toggleNoteList(grants: AgentGrants, row: NoteListRow, open: boolean): AgentGrants {
  const ids = new Set([row.id, ...row.children]);
  const rest = grants.noteLists.filter((id) => !ids.has(id));
  return { ...grants, noteLists: open ? [...rest, ...ids] : rest };
}

export function toggleId(ids: readonly string[], id: string, on: boolean): string[] {
  const rest = ids.filter((x) => x !== id);
  return on ? [...rest, id] : rest;
}

/** Lists that no longer exist are dropped, so bringing one back does not open it again. */
export function withoutGoneLists(grants: AgentGrants, data: Pick<AppData, 'noteGroups' | 'todoGroups'>): AgentGrants {
  const notes = new Set(data.noteGroups.map((g) => g.id));
  const tasks = new Set(data.todoGroups.map((g) => g.id));
  return {
    ...grants,
    noteLists: grants.noteLists.filter((id) => notes.has(id)),
    taskLists: grants.taskLists.filter((id) => tasks.has(id)),
  };
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

export function sameGrants(a: AgentGrants | null, b: AgentGrants | null): boolean {
  const x = a ?? NO_GRANTS;
  const y = b ?? NO_GRANTS;
  return (
    x.unlistedNotes === y.unlistedNotes &&
    sameIds(x.noteLists, y.noteLists) &&
    sameIds(x.taskLists, y.taskLists) &&
    sameIds(x.hiddenNotes, y.hiddenNotes) &&
    sameIds(x.hiddenTasks, y.hiddenTasks)
  );
}
