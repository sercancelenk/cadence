import type { Item } from '../../core/model';

export interface PersonRecordCounts {
  /** Every record of the given people, archived ones included. */
  total: number;
  /** How many of those sit in the Archive (hidden from the People screens). */
  archived: number;
}

/** Counts the records `removePerson` / `removeTeam` would delete for these people. */
export function countPersonRecords(items: readonly Item[], personIds: ReadonlySet<string>): PersonRecordCounts {
  let total = 0;
  let archived = 0;
  for (const it of items) {
    if (!personIds.has(it.personId)) continue;
    total += 1;
    if (it.archived === true) archived += 1;
  }
  return { total, archived };
}

/** "4 records, including 2 in the Archive" (the archive part only when there is one). */
export function describeRecordCounts({ total, archived }: PersonRecordCounts): string {
  const base = `${total} ${total === 1 ? 'record' : 'records'}`;
  return archived > 0 ? `${base}, including ${archived} in the Archive` : base;
}
