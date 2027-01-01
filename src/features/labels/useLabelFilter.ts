import { useCallback, useMemo, useRef, useState } from 'react';
import type { Label } from '../../model';
import { keepKnownLabels, labelFilterOn, NO_LABEL_FILTER, passesLabelFilter, type LabelFilterValue } from './labelFilterModel';

/**
 * The labels a list is narrowed to (see `LabelFilterValue`). It lasts as long as the page is open and is never stored,
 * so nothing seems missing the next time. A label deleted meanwhile (sync, the assistant) stops filtering, also as an
 * excluded one.
 */
export function useLabelFilter(byId: ReadonlyMap<string, Label>) {
  const [chosen, setChosen] = useState<LabelFilterValue>(NO_LABEL_FILTER);
  const value = useMemo(() => keepKnownLabels(chosen, (id) => byId.has(id)), [chosen, byId]);
  const matches = useCallback((record: { labelIds?: readonly string[] }) => passesLabelFilter(record, value), [value]);
  const set = useCallback((next: LabelFilterValue) => setChosen(labelFilterOn(next) ? next : NO_LABEL_FILTER), []);
  const clear = useCallback(() => setChosen(NO_LABEL_FILTER), []);
  return { value, set, clear, matches, on: labelFilterOn(value) };
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Records made while a filter is on that the filter gives no single answer for (any of several labels, several
 * priorities): nothing the user did not choose is written on them, so they are kept in sight here instead, until the
 * filter changes (`filterKey` is another value) or the page closes.
 */
export function useKeptWhileFiltered(filterKey: unknown) {
  const [kept, setKept] = useState<{ key: unknown; ids: ReadonlySet<string> }>({ key: filterKey, ids: NONE });
  const keyRef = useRef(filterKey);
  keyRef.current = filterKey;
  const keep = useCallback((id: string) => {
    setKept((was) => {
      const key = keyRef.current;
      const ids = was.key === key ? was.ids : NONE;
      if (ids.has(id) && was.key === key) return was;
      return { key, ids: new Set([...ids, id]) };
    });
  }, []);
  return { kept: kept.key === filterKey ? kept.ids : NONE, keep };
}
