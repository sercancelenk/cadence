/**
 * What happens to labels. None of these removes or empties a note or a task, and none touches its `updatedAt`: like its
 * list, a label says where a record belongs, not what it says. What would change nothing returns the same data.
 */
import type { AppData, Note, TodoItem } from '../model';
import { cleanLabelName, findLabelByName, nextLabelColor, type Label } from '../model/labels';

const now = () => new Date().toISOString();

export type LabelTargets = { noteIds?: readonly string[]; todoIds?: readonly string[] };

/** Adds a label, or nothing when the name is empty or taken. `id` comes from the caller, so an update can run twice. */
export function addLabel(data: AppData, input: { id: string; name: string; color?: string }): AppData {
  const name = cleanLabelName(input.name);
  if (!name || !input.id || findLabelByName(data.labels, name) || data.labels?.some((l) => l.id === input.id)) return data;
  const at = now();
  const label: Label = { id: input.id, name, color: input.color ?? nextLabelColor(data.labels), createdAt: at, updatedAt: at };
  return { ...data, labels: [...(data.labels ?? []), label] };
}

/** New name or colour. A name another label has is refused: two labels of one name could not be told apart. */
export function updateLabel(data: AppData, id: string, patch: { name?: string; color?: string }): AppData {
  const label = data.labels?.find((l) => l.id === id);
  if (!label) return data;
  const name = patch.name === undefined ? label.name : cleanLabelName(patch.name);
  const color = patch.color ?? label.color;
  if (!name || (name === label.name && color === label.color)) return data;
  const taken = findLabelByName(data.labels?.filter((l) => l.id !== id), name);
  if (taken && name !== label.name) return data;
  return { ...data, labels: data.labels!.map((l) => (l.id === id ? { ...l, name, color, updatedAt: now() } : l)) };
}

function relabel<T extends Note | TodoItem>(records: T[], ids: ReadonlySet<string> | null, change: (labelIds: readonly string[]) => readonly string[]): T[] {
  let changed = false;
  const next = records.map((r) => {
    if (ids && !ids.has(r.id)) return r;
    const before = r.labelIds ?? [];
    const after = change(before);
    if (after.length === before.length && after.every((id, i) => id === before[i])) return r;
    changed = true;
    return { ...r, labelIds: after.length ? [...after] : undefined };
  });
  return changed ? next : records;
}

function withRecords(data: AppData, notes: Note[], todoItems: TodoItem[]): AppData {
  return notes === data.notes && todoItems === data.todoItems ? data : { ...data, notes, todoItems };
}

/** Puts labels on records and takes others off, in one change. Ids of labels that do not exist are not put on. */
export function changeLabels(data: AppData, targets: LabelTargets, change: { add?: readonly string[]; remove?: readonly string[] }): AppData {
  const known = new Set((data.labels ?? []).map((l) => l.id));
  const add = [...new Set(change.add ?? [])].filter((id) => known.has(id));
  const remove = new Set((change.remove ?? []).filter((id) => !add.includes(id)));
  if (!add.length && !remove.size) return data;
  const apply = (before: readonly string[]) => [...before.filter((id) => !remove.has(id)), ...add.filter((id) => !before.includes(id))];
  return withRecords(
    data,
    targets.noteIds?.length ? relabel(data.notes, new Set(targets.noteIds), apply) : data.notes,
    targets.todoIds?.length ? relabel(data.todoItems, new Set(targets.todoIds), apply) : data.todoItems,
  );
}

/** What deleting a label took, to put it back: the label, its place, and where each record had it. */
export type RemovedLabel = { label: Label; index: number; notes: { id: string; at: number }[]; todos: { id: string; at: number }[] };

/** Deletes a label and takes it off its notes and tasks, archived ones included. The notes and tasks stay. */
export function removeLabel(data: AppData, id: string): { data: AppData; removed: RemovedLabel | null } {
  const index = data.labels?.findIndex((l) => l.id === id) ?? -1;
  if (index === -1) return { data, removed: null };
  const places = (records: readonly (Note | TodoItem)[]) =>
    records.flatMap((r) => (r.labelIds?.includes(id) ? [{ id: r.id, at: r.labelIds.indexOf(id) }] : []));
  const removed: RemovedLabel = { label: data.labels![index]!, index, notes: places(data.notes), todos: places(data.todoItems) };
  const without = (before: readonly string[]) => before.filter((x) => x !== id);
  const stripped = withRecords(data, relabel(data.notes, null, without), relabel(data.todoItems, null, without));
  return { data: { ...stripped, labels: data.labels!.filter((l) => l.id !== id) }, removed };
}

/** Undo of `removeLabel`. A label made since with the same name takes its place, so no name is there twice. */
export function restoreLabel(data: AppData, removed: RemovedLabel): AppData {
  const { label } = removed;
  const twin = data.labels?.find((l) => l.id === label.id) ?? findLabelByName(data.labels, label.name);
  const labels = twin ? data.labels! : [...(data.labels ?? []).slice(0, removed.index), label, ...(data.labels ?? []).slice(removed.index)];
  const id = twin?.id ?? label.id;
  const back = <T extends Note | TodoItem>(records: T[], places: RemovedLabel['notes']): T[] => {
    const at = new Map(places.map((p) => [p.id, p.at]));
    let changed = false;
    const next = records.map((r) => {
      const where = at.get(r.id);
      if (where === undefined || r.labelIds?.includes(id)) return r;
      changed = true;
      const ids = r.labelIds ?? [];
      return { ...r, labelIds: [...ids.slice(0, where), id, ...ids.slice(where)] };
    });
    return changed ? next : records;
  };
  return withRecords({ ...data, labels }, back(data.notes, removed.notes), back(data.todoItems, removed.todos));
}
