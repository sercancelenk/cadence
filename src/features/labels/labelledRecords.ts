import { isTodoOpen, noteArchiveLens, type AppData, type Note, type TodoItem } from '../../model';

type Data = Pick<AppData, 'notes' | 'noteGroups' | 'todoItems' | 'todoGroups'>;

/** Whether a note or task is put away: archived itself, or in an archived list. */
export function archivedLens(data: Pick<Data, 'noteGroups' | 'todoGroups'>): { note: (n: Note) => boolean; todo: (t: TodoItem) => boolean } {
  const lists = new Set(data.todoGroups.filter((g) => g.archived).map((g) => g.id));
  return { note: noteArchiveLens(data.noteGroups), todo: (t) => t.archived === true || lists.has(t.groupId) };
}

/** How many notes and tasks have each label, archived ones apart. */
export function labelCounts(data: Data): Map<string, { active: number; archived: number }> {
  const lens = archivedLens(data);
  const counts = new Map<string, { active: number; archived: number }>();
  const count = (ids: readonly string[] | undefined, archived: boolean) => {
    for (const id of ids ?? []) {
      const c = counts.get(id) ?? { active: 0, archived: 0 };
      c[archived ? 'archived' : 'active'] += 1;
      counts.set(id, c);
    }
  };
  for (const n of data.notes) if (n.labelIds) count(n.labelIds, lens.note(n));
  for (const t of data.todoItems) if (t.labelIds) count(t.labelIds, lens.todo(t));
  return counts;
}

/** Everything one label is on: notes changed last first; tasks still open first, then as they stand in their lists. */
export function recordsWithLabel(data: Data, id: string, withArchived: boolean): { notes: Note[]; tasks: TodoItem[] } {
  const lens = archivedLens(data);
  const notes = data.notes
    .filter((n) => n.labelIds?.includes(id) && (withArchived || !lens.note(n)))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  const listAt = new Map(data.todoGroups.map((g) => [g.id, g.sortOrder]));
  const tasks = data.todoItems
    .filter((t) => t.labelIds?.includes(id) && (withArchived || !lens.todo(t)))
    .sort(
      (a, b) =>
        Number(!isTodoOpen(a.status)) - Number(!isTodoOpen(b.status)) ||
        (listAt.get(a.groupId) ?? 0) - (listAt.get(b.groupId) ?? 0) ||
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
    );
  return { notes, tasks };
}
