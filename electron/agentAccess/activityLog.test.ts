import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createActivityLog, MAX_ROWS } = require('./activityLog.cjs');
const { encryptPayload, decryptPayload } = require('../persistence/dataEnvelope.cjs');

describe('activity record', () => {
  const key = randomBytes(32);
  let file: string | null;
  let time: number;
  let writes: boolean;
  let log: any;
  const make = () =>
    (log = createActivityLog({
      readText: () => file,
      writeText: (_id: string, text: string) => writes && !!(file = text),
      setAside: () => {},
      getKey: () => key,
      seal: encryptPayload,
      open: decryptPayload,
      now: () => new Date(time),
    }));
  const row = (action: string, ids: string[] = []) => ({ client: 'c', kind: 'codex', action, outcome: 'answered', records: ids.length, hidden: 0, ids });
  const fill = (rows: object[]) => {
    file = encryptPayload(JSON.stringify({ purpose: 'cadence-agent-activity', v: 1, account: 'a', rows: rows.map((r) => ({ at: new Date(time).toISOString(), ...r })) }), key);
    make();
  };
  beforeEach(() => {
    file = null;
    time = Date.UTC(2026, 0, 1);
    writes = true;
    make();
  });

  it('keeps 30 days, five ids to a line, and its place when a write fails', () => {
    expect(log.append('a', row('old'))).toBe(true);
    time += 31 * 24 * 3600_000;
    expect(log.list('a').rows).toEqual([]);
    expect(log.append('a', row('new', ['1', '2', '3', '4', '5', '6']))).toBe(true);
    expect(log.list('a').rows).toMatchObject([{ action: 'new', records: 6, ids: ['1', '2', '3', '4', '5'] }]);
    writes = false;
    expect(log.append('a', row('lost'))).toBe(false);
    writes = true;
    make();
    expect(log.list('a').rows).toHaveLength(1);
  });

  it('counts a repeated request on one line, and never folds a no or another record into it', () => {
    for (let i = 0; i < 3; i += 1) log.append('a', row('read', ['1']));
    log.append('a', row('read', ['2']));
    log.append('a', { ...row('read'), outcome: 'denied' });
    log.append('a', { ...row('read'), outcome: 'denied' });
    expect(log.list('a').rows).toMatchObject([{ outcome: 'denied' }, { outcome: 'denied' }, { ids: ['2'] }, { ids: ['1'], times: 3 }]);
    time += 2 * 3600_000;
    log.append('a', row('read', ['1']));
    expect(log.list('a').rows).toHaveLength(5);
  });

  it('cannot be flooded silently: lines without records go first, and a note says how many are gone', () => {
    fill([row('read', ['secret']), ...Array.from({ length: MAX_ROWS - 1 }, (_, i) => ({ ...row('lists'), client: `c${i}` }))]);
    expect(log.append('a', row('today'))).toBe(true);
    expect(log.append('a', row('search', ['x']))).toBe(true);
    const rows = log.list('a', false, 5_000).rows;
    expect(rows).toHaveLength(MAX_ROWS + 1);
    expect(rows[0].action).toBe('search');
    expect(rows.at(-2)).toMatchObject({ action: 'read', ids: ['secret'] });
    expect(rows.at(-1)).toMatchObject({ action: 'shortened', records: 2 });
    // The note is shown even when the line itself is far down.
    expect(log.list('a').rows.at(-1)).toMatchObject({ action: 'shortened', records: 2 });
    expect(log.list('a').rows).toHaveLength(201);
  });

  it('drops the oldest once every line gave a record away', () => {
    fill(Array.from({ length: MAX_ROWS }, (_, i) => row('read', [`r${i}`])));
    expect(log.append('a', row('lists'))).toBe(true);
    const rows = log.list('a', false, 5_000).rows;
    expect(rows[0].action).toBe('lists');
    expect(rows.at(-2).ids).toEqual(['r1']);
  });

  it('keeps changes and how to undo them when reads flood it, and never folds two changes into one line', () => {
    const change = { ...row('add_task', ['t']), key: 'k', undo: { kind: 'added_task' } };
    fill([change, ...Array.from({ length: MAX_ROWS - 1 }, (_, i) => row('read', [`r${i}`]))]);
    expect(log.append('a', row('read', ['x']))).toBe(true);
    expect(log.append('a', { ...change, key: 'k2' })).toBe(true);
    expect(log.append('a', { ...change, key: 'k3' })).toBe(true);
    const rows = log.list('a', false, 5_000).rows;
    expect(rows.filter((r: { key?: string }) => r.key).map((r: { key: string }) => r.key)).toEqual(['k3', 'k2', 'k']);
    expect(log.amend('a', 'k2', { undone: true })).toBe(true);
    expect(log.list('a', false, 5_000).rows[1]).toMatchObject({ key: 'k2', undone: true, undo: { kind: 'added_task' } });
    expect(log.amend('a', 'gone', { undone: true })).toBe(false);
  });

  it('starts over with a note when it is gone or does not open, and without one the first time', () => {
    expect(log.list('a', false).rows).toEqual([]);
    make();
    expect(log.list('a', true).rows).toMatchObject([{ action: 'restarted' }]);
    file = 'broken';
    make();
    expect(log.list('a', false).rows).toMatchObject([{ action: 'restarted' }]);
  });
});
