/** The note and task lists the settings screen offers for agents, and what ticking one does. */
import type { AppData } from '../../model';
import { t } from '../../lib/i18n';
import { effectivelyArchivedGroupIds, groupAncestors, groupDescendantIds, noteGroupsInDisplayOrder } from '../../core/model/noteGroupTree';
import { NO_GRANTS, NO_WRITE, writeWithin, type AgentGrants, type AgentWriteGrants } from '../../lib/agentAccess/scope';

export type NoteListRow = { id: string; name: string; depth: number; children: string[] };

/** Lists in the sidebar's order: a list, then what is inside it. Archived lists are never open to agents, so not offered. */
export function noteListRows(groups: AppData['noteGroups']): NoteListRow[] {
  const archived = effectivelyArchivedGroupIds(groups);
  return noteGroupsInDisplayOrder(groups)
    .filter((g) => !archived.has(g.id))
    .map((g) => ({
      id: g.id,
      name: g.name,
      depth: groupAncestors(groups, g.id).length,
      children: groupDescendantIds(groups, g.id).filter((id) => !archived.has(id)),
    }));
}

/** Opening a list opens the lists inside it now; one made later starts closed. Closing closes them all. */
export function toggleNoteList(grants: AgentGrants, row: NoteListRow, open: boolean): AgentGrants {
  const ids = new Set([row.id, ...row.children]);
  const rest = grants.noteLists.filter((id) => !ids.has(id));
  return withWrite({ ...grants, noteLists: open ? [...rest, ...ids] : rest }, grants.write);
}

/** `grants` with these lists open for writing, as far as they are open for reading. */
export function withWrite(grants: AgentGrants, write: AgentWriteGrants | undefined): AgentGrants {
  const { write: _before, ...read } = grants;
  const next = writeWithin(grants, write);
  return next ? { ...read, write: next } : read;
}

/** Letting agents add to a list goes for the open lists inside it too, like opening it. */
export function toggleNoteListWrite(grants: AgentGrants, row: NoteListRow, on: boolean): AgentGrants {
  const write = grants.write ?? NO_WRITE;
  const ids = new Set([row.id, ...row.children]);
  const rest = write.noteLists.filter((id) => !ids.has(id));
  return withWrite(grants, { ...write, noteLists: on ? [...rest, ...ids] : rest });
}

/** Letting agents change the notes of a list, like letting them add to it: the open lists inside it go along. */
export function toggleNoteListEdit(grants: AgentGrants, row: NoteListRow, on: boolean): AgentGrants {
  const write = grants.write ?? NO_WRITE;
  const ids = new Set([row.id, ...row.children]);
  const rest = (write.editNoteLists ?? []).filter((id) => !ids.has(id));
  return withWrite(grants, { ...write, editNoteLists: on ? [...rest, ...ids] : rest });
}

export function toggleId(ids: readonly string[], id: string, on: boolean): string[] {
  const rest = ids.filter((x) => x !== id);
  return on ? [...rest, id] : rest;
}

/** Lists that no longer exist are dropped, so bringing one back does not open it again. */
export function withoutGoneLists(grants: AgentGrants, data: Pick<AppData, 'noteGroups' | 'todoGroups'>): AgentGrants {
  const notes = new Set(data.noteGroups.map((g) => g.id));
  const tasks = new Set(data.todoGroups.map((g) => g.id));
  const left = {
    ...grants,
    noteLists: grants.noteLists.filter((id) => notes.has(id)),
    taskLists: grants.taskLists.filter((id) => tasks.has(id)),
  };
  return withWrite(left, grants.write);
}

/** `grants` without what `before` did not open. */
export function onlyOpenIn(grants: AgentGrants, before: AgentGrants): AgentGrants {
  const common = <T extends AgentWriteGrants>(now: T, then: AgentWriteGrants): T => ({
    ...now,
    unlistedNotes: now.unlistedNotes && then.unlistedNotes,
    noteLists: now.noteLists.filter((id) => then.noteLists.includes(id)),
    taskLists: now.taskLists.filter((id) => then.taskLists.includes(id)),
  });
  const now = grants.write ?? NO_WRITE;
  const then = before.write ?? NO_WRITE;
  return withWrite(common(grants, before), {
    ...common(now, then),
    editNoteLists: (now.editNoteLists ?? []).filter((id) => then.editNoteLists?.includes(id)),
    editUnlistedNotes: now.editUnlistedNotes === true && then.editUnlistedNotes === true,
  });
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

export function sameGrants(a: AgentGrants | null, b: AgentGrants | null): boolean {
  const x = a ?? NO_GRANTS;
  const y = b ?? NO_GRANTS;
  const sameLists = (p: AgentWriteGrants, q: AgentWriteGrants) =>
    p.unlistedNotes === q.unlistedNotes &&
    sameIds(p.noteLists, q.noteLists) &&
    sameIds(p.taskLists, q.taskLists) &&
    (p.createTaskLists === true) === (q.createTaskLists === true) &&
    sameIds(p.editNoteLists ?? [], q.editNoteLists ?? []) &&
    (p.editUnlistedNotes === true) === (q.editUnlistedNotes === true);
  return (
    sameLists(x, y) &&
    sameLists(x.write ?? NO_WRITE, y.write ?? NO_WRITE) &&
    sameIds(x.hiddenNotes, y.hiddenNotes) &&
    sameIds(x.hiddenTasks, y.hiddenTasks)
  );
}

/** What is open, by name and in the order of the picker. */
export function openListNames(grants: AgentWriteGrants, noteGroups: AppData['noteGroups'], todoGroups: AppData['todoGroups']): string[] {
  return [
    ...noteListRows(noteGroups).filter((r) => grants.noteLists.includes(r.id)).map((r) => r.name),
    ...(grants.unlistedNotes ? [t('Notes in no list')] : []),
    ...todoGroups.filter((g) => !g.archived && grants.taskLists.includes(g.id)).map((g) => g.name),
  ];
}

/** Where agents may change notes that are there already, by name. */
export const editedNoteListNames = (grants: AgentGrants, noteGroups: AppData['noteGroups']): string[] =>
  openListNames({ noteLists: grants.write?.editNoteLists ?? [], unlistedNotes: grants.write?.editUnlistedNotes === true, taskLists: [] }, noteGroups, []);

/** `grants` with making task lists on or off. Off keeps the lists already made, and what they are open for. */
export function withCreateTaskLists(grants: AgentGrants, on: boolean): AgentGrants {
  const { createTaskLists: _before, ...write } = grants.write ?? NO_WRITE;
  return withWrite(grants, on ? { ...write, createTaskLists: true } : write);
}

/** `grants` without one task list, for reading and writing. */
export function withoutTaskList(grants: AgentGrants, id: string): AgentGrants {
  const write = grants.write ?? NO_WRITE;
  return withWrite(
    { ...grants, taskLists: grants.taskLists.filter((x) => x !== id) },
    { ...write, taskLists: write.taskLists.filter((x) => x !== id), madeTaskLists: (write.madeTaskLists ?? []).filter((x) => x !== id) },
  );
}
