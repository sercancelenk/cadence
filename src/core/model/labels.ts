/**
 * Labels: one set for the whole workspace, shared by notes and tasks. A record names its labels by id (`labelIds`); an
 * id whose label is not here (a merge in an older version leaves such) is kept and simply not shown.
 *
 * Everything is optional and additive: older versions keep `labels` and `labelIds` untouched and show nothing.
 */

/** The colours a label can have: tones of tokens.css, so each reads in both themes. */
export const LABEL_COLORS = ['blue', 'green', 'violet', 'orange', 'teal', 'pink', 'amber', 'coral', 'slate'] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export const LABEL_NAME_MAX = 40;

export interface Label {
  id: string;
  /** As the user wrote it; never translated. */
  name: string;
  /** One of `LABEL_COLORS`. A colour of a later version is kept as it is and shown as `slate`. */
  color: string;
  createdAt: string;
  updatedAt: string;
}

export function labelTone(color: string | undefined): LabelColor {
  return (LABEL_COLORS as readonly string[]).includes(color ?? '') ? (color as LabelColor) : 'slate';
}

/** Characters nobody sees: with one, two labels would look the same. Joiners stay, emoji and some scripts need them. */
const UNSEEN = /[\u0080-\u009f\u00ad\u115f\u1160\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufeff\uffa0\ufffc]/g;
/** Something of the name can be seen: a joiner alone would be a blank label. */
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** The name as it is stored: one line, no edge spaces, not longer than the limit. '' when nothing is left. */
export function cleanLabelName(raw: string): string {
  // U+2800 is the blank of Braille: a space, though it counts as a sign.
  const line = raw.replace(UNSEEN, '').replace(/[\u0000-\u001f\u007f\u2028\u2029\u2800]+/g, ' ').replace(/\s+/g, ' ').trim();
  return SEEN.test(line) ? Array.from(line).slice(0, LABEL_NAME_MAX).join('').trim() : '';
}

/** Two names with the same key are the same label. The Turkish and English i's count as one letter. */
export function labelNameKey(name: string): string {
  return cleanLabelName(name.normalize('NFC')).replace(/[İIı]/g, 'i').toLowerCase();
}

export function findLabelByName(labels: readonly Label[] | undefined, name: string): Label | undefined {
  const key = labelNameKey(name);
  return key ? labels?.find((l) => labelNameKey(l.name) === key) : undefined;
}

/** For pickers and lists: by name, as a person would look one up. */
export function sortedLabels(labels: readonly Label[] | undefined): Label[] {
  return [...(labels ?? [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || (a.id < b.id ? -1 : 1));
}

export function labelsById(labels: readonly Label[] | undefined): ReadonlyMap<string, Label> {
  const map = new Map<string, Label>();
  for (const l of labels ?? []) if (!map.has(l.id)) map.set(l.id, l);
  return map;
}

type Labelled = { labelIds?: readonly string[] };

/** The labels a record shows, in the order they were added. */
export function labelsOf(record: Labelled, byId: ReadonlyMap<string, Label>): Label[] {
  if (!record.labelIds?.length) return [];
  return record.labelIds.flatMap((id) => byId.get(id) ?? []);
}

/** A filter with several labels narrows: the record has to have every one of them. */
export function hasEveryLabel(record: Labelled, wanted: readonly string[]): boolean {
  return wanted.every((id) => record.labelIds?.includes(id) === true);
}

/** The colour used least so far, so new labels differ without asking. */
export function nextLabelColor(labels: readonly Label[] | undefined): LabelColor {
  const used = new Map<LabelColor, number>(LABEL_COLORS.map((c) => [c, 0]));
  for (const l of labels ?? []) used.set(labelTone(l.color), used.get(labelTone(l.color))! + 1);
  const pick = LABEL_COLORS.filter((c) => c !== 'slate');
  const fewest = Math.min(...pick.map((c) => used.get(c)!));
  return pick.find((c) => used.get(c) === fewest)!;
}
