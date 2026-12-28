import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData } from '../../model';

const purge = vi.hoisted(() => vi.fn(async (_id: string) => undefined));
vi.mock('../../lib/noteRevision/noteRevisionStore', () => ({ purgeNoteRevisionHistory: purge }));

import { purgeHistoryAfterDelete } from './purgeHistoryAfterDelete';

const holding = (...ids: string[]) => ({ ...emptyData(), notes: ids.map((id) => ({ id })) }) as unknown as AppData;
const deps = (over: Partial<Parameters<typeof purgeHistoryAfterDelete>[1]> = {}) => ({
  flushPendingSave: async () => undefined,
  isPersistBlocked: () => false,
  getLatestSnapshot: () => holding('other'),
  ...over,
});

describe('purgeHistoryAfterDelete', () => {
  beforeEach(() => purge.mockClear());

  it('erases the history only after the delete is saved', async () => {
    let saved: () => void = () => undefined;
    const done = purgeHistoryAfterDelete(['a', 'b'], deps({ flushPendingSave: () => new Promise((r) => { saved = r; }) }));
    await Promise.resolve();
    expect(purge).not.toHaveBeenCalled();
    saved();
    await done;
    expect(purge.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
  });

  it('keeps the history when the save fails, is blocked, or the note is still there', async () => {
    await purgeHistoryAfterDelete(['a'], deps({ flushPendingSave: async () => { throw new Error('disk'); } }));
    await purgeHistoryAfterDelete(['a'], deps({ isPersistBlocked: () => true }));
    await purgeHistoryAfterDelete(['a'], deps({ getLatestSnapshot: () => holding('a') }));
    expect(purge).not.toHaveBeenCalled();
  });
});
