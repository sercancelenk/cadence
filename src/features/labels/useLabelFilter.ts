import { useCallback, useMemo, useState } from 'react';
import { hasEveryLabel, type Label } from '../../model';

/**
 * The labels a list is narrowed to: a record is shown when it has all of them. It lasts as long as the page is open and is
 * never stored, so nothing seems missing the next time. A label deleted meanwhile (sync, the assistant) stops filtering.
 */
export function useLabelFilter(byId: ReadonlyMap<string, Label>) {
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const ids = useMemo(() => (chosen.every((id) => byId.has(id)) ? chosen : chosen.filter((id) => byId.has(id))), [chosen, byId]);
  const matches = useCallback((record: { labelIds?: readonly string[] }) => hasEveryLabel(record, ids), [ids]);
  return { ids, setIds: setChosen as (ids: readonly string[]) => void, matches, on: ids.length > 0 };
}
