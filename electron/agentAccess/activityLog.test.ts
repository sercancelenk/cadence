import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createActivityLog, MAX_ROWS } = require('./activityLog.cjs');
const { encryptPayload, decryptPayload } = require('../persistence/dataEnvelope.cjs');

it('keeps 30 days and 2,000 lines, five ids to a line, and its place when a write fails', () => {
  const key = randomBytes(32);
  let file: string | null = null;
  let time = Date.UTC(2026, 0, 1);
  let writes = true;
  const make = () =>
    createActivityLog({
      readText: () => file,
      writeText: (_id: string, text: string) => writes && !!(file = text),
      setAside: () => {},
      getKey: () => key,
      seal: encryptPayload,
      open: decryptPayload,
      now: () => new Date(time),
    });
  const row = (action: string, ids: string[] = []) => ({ client: 'c', kind: 'codex', action, outcome: 'answered', records: ids.length, hidden: 0, ids });
  let log = make();
  expect(log.append('a', row('old'))).toBe(true);
  time += 31 * 24 * 3600_000;
  expect(log.append('a', row('new', ['1', '2', '3', '4', '5', '6']))).toBe(true);
  expect(log.list('a').rows).toMatchObject([{ action: 'new', records: 6, ids: ['1', '2', '3', '4', '5'] }]);
  writes = false;
  expect(log.append('a', row('lost'))).toBe(false);
  writes = true;
  log = make();
  expect(log.list('a').rows).toHaveLength(1);

  const rows = Array.from({ length: MAX_ROWS }, () => ({ ...row('x'), at: new Date(time).toISOString() }));
  file = encryptPayload(JSON.stringify({ purpose: 'cadence-agent-activity', v: 1, account: 'a', rows }), key);
  log = make();
  expect(log.append('a', row('last'))).toBe(true);
  expect(log.list('a', 5_000).rows).toHaveLength(MAX_ROWS);
  expect(log.list('a').rows[0].action).toBe('last');
});
