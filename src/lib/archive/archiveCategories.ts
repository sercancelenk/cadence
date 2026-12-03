/**
 * Categories of the Archive screen and the pure list helpers behind it
 * (filter by category and title, newest archived first).
 */

import type { ArchiveEntry, ArchiveKind } from './archiveIndex';

export type ArchiveCategoryId = 'all' | 'notes' | 'todos' | 'documents' | 'structured' | 'erd' | 'sketch' | 'team';

export interface ArchiveCategory {
  id: ArchiveCategoryId;
  label: string;
  /** Kinds listed under this category; `null` = every kind. */
  kinds: readonly ArchiveKind[] | null;
}

export const ARCHIVE_CATEGORIES: readonly ArchiveCategory[] = [
  { id: 'all', label: 'All', kinds: null },
  { id: 'notes', label: 'Notes', kinds: ['note', 'noteList'] },
  { id: 'todos', label: 'To-dos', kinds: ['todo', 'todoList'] },
  { id: 'documents', label: 'Documents', kinds: ['document'] },
  { id: 'structured', label: 'JSON / YAML', kinds: ['structured'] },
  { id: 'erd', label: 'ERD', kinds: ['erd'] },
  { id: 'sketch', label: 'Sketch', kinds: ['sketch'] },
  { id: 'team', label: 'Team', kinds: ['teamItem', 'team'] },
];

export const ARCHIVE_KIND_LABEL: Record<ArchiveKind, string> = {
  note: 'Note',
  noteList: 'Note list',
  todo: 'To-do',
  todoList: 'To-do list',
  document: 'Document',
  structured: 'JSON / YAML',
  erd: 'ERD',
  sketch: 'Sketch',
  teamItem: 'Team item',
  team: 'Team',
};

export function archiveEntryKey(e: Pick<ArchiveEntry, 'kind' | 'id'>): string {
  return `${e.kind}:${e.id}`;
}

export function categoryCounts(entries: readonly ArchiveEntry[]): Record<ArchiveCategoryId, number> {
  const counts = Object.fromEntries(ARCHIVE_CATEGORIES.map((c) => [c.id, 0])) as Record<ArchiveCategoryId, number>;
  for (const e of entries) {
    counts.all += 1;
    const cat = ARCHIVE_CATEGORIES.find((c) => c.kinds?.includes(e.kind));
    if (cat) counts[cat.id] += 1;
  }
  return counts;
}

/** Entries of a category whose title contains `query`, newest archived first, undated last. */
export function listArchiveEntries(
  entries: readonly ArchiveEntry[],
  categoryId: ArchiveCategoryId,
  query: string,
): ArchiveEntry[] {
  const kinds = ARCHIVE_CATEGORIES.find((c) => c.id === categoryId)?.kinds ?? null;
  const q = query.trim().toLowerCase();
  const time = (e: ArchiveEntry): number => {
    const t = e.archivedAt ? Date.parse(e.archivedAt) : NaN;
    return Number.isNaN(t) ? -Infinity : t;
  };
  return entries
    .filter((e) => (kinds === null || kinds.includes(e.kind)) && (q === '' || e.title.toLowerCase().includes(q)))
    .sort((a, b) => {
      const ta = time(a);
      const tb = time(b);
      if (ta !== tb) return ta === -Infinity ? 1 : tb === -Infinity ? -1 : tb - ta;
      return a.title.localeCompare(b.title);
    });
}
