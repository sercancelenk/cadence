/**
 * What a list is narrowed to by label. It lives while the page is open and is never stored with the workspace.
 * `include` with `match`: the record has every one of them ('all') or at least one ('any'). `exclude`: it has none of
 * them. A label is in one of the two or in neither, never in both.
 */
export type LabelMatch = 'all' | 'any';
export type LabelFilterValue = { readonly include: readonly string[]; readonly match: LabelMatch; readonly exclude: readonly string[] };

export const NO_LABEL_FILTER: LabelFilterValue = Object.freeze({ include: [], match: 'all', exclude: [] });

type Labelled = { labelIds?: readonly string[] };

export function labelFilterOn(f: LabelFilterValue): boolean {
  return f.include.length > 0 || f.exclude.length > 0;
}

/** Whether a record gets through the label filter. */
export function passesLabelFilter(record: Labelled, f: LabelFilterValue): boolean {
  const has = (id: string) => record.labelIds?.includes(id) === true;
  if (f.exclude.some(has)) return false;
  if (f.include.length === 0) return true;
  return f.match === 'any' ? f.include.some(has) : f.include.every(has);
}

/** Without the labels that are gone (deleted meanwhile): they stop filtering. The same object when nothing is gone. */
export function keepKnownLabels(f: LabelFilterValue, known: (id: string) => boolean): LabelFilterValue {
  if (f.include.every(known) && f.exclude.every(known)) return f;
  return settle({ ...f, include: f.include.filter(known), exclude: f.exclude.filter(known) });
}

/** A filter left with nothing goes back to the default, so the next one starts as "all" again. */
function settle(f: LabelFilterValue): LabelFilterValue {
  return labelFilterOn(f) ? f : NO_LABEL_FILTER;
}

/** Picking a label: it is included (and no longer excluded), or no longer included. */
export function includeLabel(f: LabelFilterValue, id: string, on: boolean): LabelFilterValue {
  const include = f.include.filter((x) => x !== id);
  return settle({ ...f, include: on ? [...include, id] : include, exclude: on ? f.exclude.filter((x) => x !== id) : f.exclude });
}

/** "Does not have": the label is excluded (and no longer included), or no longer excluded. */
export function excludeLabel(f: LabelFilterValue, id: string, on: boolean): LabelFilterValue {
  const exclude = f.exclude.filter((x) => x !== id);
  return settle({ ...f, exclude: on ? [...exclude, id] : exclude, include: on ? f.include.filter((x) => x !== id) : f.include });
}

/** Takes a label out of the filter, wherever it is. */
export function dropLabel(f: LabelFilterValue, id: string): LabelFilterValue {
  return settle({ ...f, include: f.include.filter((x) => x !== id), exclude: f.exclude.filter((x) => x !== id) });
}

export function withMatch(f: LabelFilterValue, match: LabelMatch): LabelFilterValue {
  return f.match === match ? f : { ...f, match };
}

/**
 * The labels a record made under this filter gets so that it stays in sight, or null when the filter has no single
 * answer (any of several labels): then nothing is written and the page keeps the record in sight itself. An excluded
 * label is never given; a record without labels passes an exclusion already.
 */
export function labelsForNewRecord(f: LabelFilterValue): readonly string[] | null {
  if (f.include.length > 1 && f.match === 'any') return null;
  return f.include;
}
