/**
 * Read-only index of everything that is archived, for the Archive screen.
 * Entries carry a title and a location label only: bodies, content and scene
 * data are never read or copied.
 */

import type { AppData } from '../../core/model';
import { t } from '../i18n';
import {
  archivedRootGroupIds,
  effectivelyArchivedGroupIds,
  effectiveParentId,
  groupAncestors,
} from '../../core/model/noteGroupTree';

export type ArchiveKind =
  | 'note'
  | 'noteList'
  | 'todo'
  | 'todoList'
  | 'document'
  | 'structured'
  | 'erd'
  | 'sketch'
  | 'teamItem'
  | 'team';

export interface ArchiveEntry {
  kind: ArchiveKind;
  id: string;
  title: string;
  /** Short human label of where the record lives. */
  location: string;
  archivedAt?: string;
}

const entry = (
  kind: ArchiveKind,
  record: { id: string; archivedAt?: string },
  title: string,
  location: string,
): ArchiveEntry => ({ kind, id: record.id, title: title.trim() || t('Untitled'), location, archivedAt: record.archivedAt });

/**
 * Label of a note list as the names from the root down, e.g. "Work / Plans";
 * "Notes" for no list or a list that no longer exists. Names are indexed once
 * and each path is built once per list, however many archived notes share it.
 */
function noteListPaths(data: AppData): (groupId: string | undefined) => string {
  const names = new Map(data.noteGroups.map((g) => [g.id, g.name]));
  const paths = new Map<string, string>();
  return (groupId) => {
    if (!groupId) return t('Notes');
    let path = paths.get(groupId);
    if (path === undefined) {
      const chain = [groupId, ...groupAncestors(data.noteGroups, groupId)].reverse();
      path = chain.map((id) => names.get(id)).filter((n): n is string => !!n).join(' / ') || t('Notes');
      paths.set(groupId, path);
    }
    return path;
  };
}

export function buildArchiveIndex(data: AppData): ArchiveEntry[] {
  const out: ArchiveEntry[] = [];
  const noteListPath = noteListPaths(data);

  const rootIds = new Set(archivedRootGroupIds(data.noteGroups));
  for (const g of data.noteGroups) {
    if (rootIds.has(g.id)) out.push(entry('noteList', g, g.name, noteListPath(effectiveParentId(data.noteGroups, g.id))));
  }
  const archivedLists = effectivelyArchivedGroupIds(data.noteGroups);
  for (const n of data.notes) {
    if (n.archived === true && !(n.groupId && archivedLists.has(n.groupId))) {
      out.push(entry('note', n, n.title, noteListPath(n.groupId)));
    }
  }

  const todoListNames = new Map(data.todoGroups.map((g) => [g.id, g.name]));
  const archivedTodoLists = new Set(data.todoGroups.filter((g) => g.archived === true).map((g) => g.id));
  for (const g of data.todoGroups) {
    if (archivedTodoLists.has(g.id)) out.push(entry('todoList', g, g.name, t('To-dos')));
  }
  for (const todo of data.todoItems) {
    if (todo.archived === true && !archivedTodoLists.has(todo.groupId)) {
      out.push(entry('todo', todo, todo.title, todoListNames.get(todo.groupId) ?? t('To-dos')));
    }
  }

  for (const d of data.utilityDocumentTabs ?? []) {
    if (d.archived === true) out.push(entry('document', d, d.title, t('Utilities / Document')));
  }
  for (const d of data.utilityStructuredTabs ?? []) {
    if (d.archived === true) out.push(entry('structured', d, d.title, t('Utilities / JSON & YAML')));
  }
  for (const d of data.utilityErdDocuments ?? []) {
    if (d.archived === true) out.push(entry('erd', d, d.title, t('Utilities / ERD')));
  }
  for (const d of data.utilitySketchDocuments ?? []) {
    if (d.archived === true) out.push(entry('sketch', d, d.title, t('Utilities / Sketch')));
  }

  const peopleById = new Map(data.people.map((p) => [p.id, p]));
  const teamNames = new Map(data.teams.map((team) => [team.id, team.name]));
  for (const it of data.items) {
    if (it.archived !== true) continue;
    const person = peopleById.get(it.personId);
    const team = person ? teamNames.get(person.teamId) : undefined;
    out.push(entry('teamItem', it, it.title, [person?.name, team].filter(Boolean).join(' · ') || t('Teams')));
  }

  for (const team of data.teams) {
    if (team.status === 'archived') out.push(entry('team', team, team.name, t('Teams')));
  }

  return out;
}
