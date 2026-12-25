import { groupAncestors, type NoteGroup } from '../../model';

/** Menu tones (tokens.css) a top-level list can have; `slate` is left out because it reads as "no colour". */
export const NOTE_LIST_TONES = ['blue', 'green', 'violet', 'orange', 'teal', 'pink', 'amber', 'coral'] as const;
export type NoteListTone = (typeof NOTE_LIST_TONES)[number];

function hash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * A colour for every top-level list; sub-lists take their parent's. Worked out from the lists themselves, so
 * nothing is stored: each list, oldest first, takes the least used tone, starting at the one its id points to.
 * Reordering, renaming, archiving or adding a list changes no other list's colour.
 */
export function noteListTones(groups: readonly NoteGroup[]): Map<string, NoteListTone> {
  const used = new Map<NoteListTone, number>(NOTE_LIST_TONES.map((tone) => [tone, 0]));
  const tones = new Map<string, NoteListTone>();
  const roots = groups
    .filter((g) => groupAncestors(groups, g.id).length === 0)
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id));
  for (const { id } of roots) {
    if (tones.has(id)) continue;
    const start = hash(id) % NOTE_LIST_TONES.length;
    const fewest = Math.min(...used.values());
    const tone = NOTE_LIST_TONES.map((_, i) => NOTE_LIST_TONES[(start + i) % NOTE_LIST_TONES.length]!).find(
      (t) => used.get(t) === fewest,
    )!;
    used.set(tone, fewest + 1);
    tones.set(id, tone);
  }
  return tones;
}

/** The tone of any list: its top-level list's. */
export function toneOfList(
  groups: readonly NoteGroup[],
  tones: ReadonlyMap<string, NoteListTone>,
  id: string,
): NoteListTone | undefined {
  return tones.get(groupAncestors(groups, id).at(-1) ?? id);
}
