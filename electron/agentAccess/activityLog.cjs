'use strict';

/**
 * What agents asked for and got: time, client, tool, how many records left and how many values were hidden. No
 * title, text or search word is written; the settings screen looks titles up in the workspace.
 *
 * Sealed with the account's data key, on this device only. An answer leaves only after its line is on disk. A record
 * that is gone, does not open or had to be shortened says so in its own lines.
 *
 * A change has a line of its own, written before the change is made and completed after it (`key`). It keeps how to
 * take the change back (src/lib/agentAccess/write.ts): ids, a status, dates and places in Planning, never words.
 */

const PURPOSE = 'cadence-agent-activity';
const MAX_ROWS = 2_000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Record ids kept per line; the count is always the full one. */
const MAX_IDS = 5;
/** The same request again within this time adds to its line instead of pushing older ones out. */
const REPEAT_MS = 60 * 60 * 1000;
const REPEAT_ROWS = 50;

/**
 * @typedef {{ at: string; client: string; kind: string; action: string; outcome: string; records: number; hidden: number; ids: string[]; times?: number; key?: string; undo?: object; undone?: boolean; undoneStep?: { from: string; to: string } }} ActivityRow
 *   `times`: how often, when more than once; `at` is then the last time. Two actions are the record's own:
 *   `restarted` (what came before is gone or does not open) and `shortened` (`records` older lines were removed).
 *   `key`: only on changes. Their outcome is `started` until it is known; then `answered`, `refused` or `unconfirmed`.
 */

const own = (action, at, records = 0) => ({ at, client: '', kind: '', action, outcome: '', records, hidden: 0, ids: [] });
const isOwn = (r) => r.action === 'restarted' || r.action === 'shortened';

/** At most MAX_ROWS lines. Lines that gave no record away go first, then the oldest reads, then the oldest; a note says how many. */
function fit(rows, at) {
  const before = rows.find((r) => r.action === 'shortened');
  const kept = rows.filter((r) => r !== before);
  let gone = 0;
  while (kept.length > MAX_ROWS) {
    const last = kept.length - 1;
    // Never the line being written, which is the last one. A flood of reads must not push out how to undo a change.
    const firstOf = (test) => kept.findIndex((r, i) => i < last && !isOwn(r) && test(r));
    const empty = firstOf((r) => r.records === 0 && r.outcome !== 'denied' && (!r.key || r.outcome === 'refused'));
    const read = empty === -1 ? firstOf((r) => !r.key) : empty;
    kept.splice(Math.max(read, 0), 1);
    gone += 1;
  }
  if (!before && !gone) return kept;
  return [own('shortened', gone ? at : before.at, (before?.records ?? 0) + gone), ...kept];
}

function parseRows(text, accountId) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || raw.purpose !== PURPOSE || raw.account !== accountId || !Array.isArray(raw.rows)) return null;
  return raw.rows.filter((r) => r && typeof r === 'object' && typeof r.at === 'string' && typeof r.action === 'string' && Array.isArray(r.ids));
}

/**
 * @param {{
 *   readText: (accountId: string) => string | null;
 *   writeText: (accountId: string, text: string) => boolean;
 *   setAside: (accountId: string) => void;
 *   getKey: (accountId: string) => Buffer | null;
 *   seal: (plain: string, key: Buffer) => string;
 *   open: (sealed: string, key: Buffer) => string | null;
 *   now?: () => Date;
 * }} deps setAside keeps a file that does not open under another name.
 */
function createActivityLog(deps) {
  const now = deps.now ?? (() => new Date());
  /** @type {{ accountId: string; rows: ActivityRow[] } | null} */
  let cache = null;

  /** @param {boolean} expected whether a record was written before, so a missing file was removed */
  function load(accountId, expected) {
    if (cache && cache.accountId === accountId) return cache;
    const key = deps.getKey(accountId);
    if (!key) throw new Error('no key');
    const sealed = deps.readText(accountId);
    let rows = null;
    if (sealed !== null) {
      const plain = deps.open(sealed, key);
      rows = plain === null ? null : parseRows(plain, accountId);
      if (!rows) deps.setAside(accountId);
    }
    cache = { accountId, rows: rows ?? (sealed !== null || expected ? [own('restarted', now().toISOString())] : []) };
    return cache;
  }

  const recentRows = (rows) => {
    const oldest = new Date(now().getTime() - MAX_AGE_MS).toISOString();
    return rows.filter((r) => r.at >= oldest);
  };

  /**
   * @param {{ expected?: boolean }} [options]
   * @returns {boolean} whether the line is on disk; when not, the answer must not leave
   */
  function append(accountId, row, { expected = false } = {}) {
    try {
      const current = load(accountId, expected);
      const at = now().toISOString();
      const line = { ...row, at, ids: row.ids.slice(0, MAX_IDS) };
      const since = new Date(now().getTime() - REPEAT_MS).toISOString();
      const sameAs = (r) =>
        !line.key &&
        !r.key &&
        r.at >= since &&
        r.outcome === 'answered' &&
        ['client', 'action', 'outcome', 'records', 'hidden'].every((k) => r[k] === line[k]) &&
        r.ids.join() === line.ids.join();
      const rows = recentRows(current.rows);
      const repeat = rows.slice(-REPEAT_ROWS).find(sameAs);
      if (repeat) line.times = (repeat.times ?? 1) + 1;
      const next = fit([...rows.filter((r) => r !== repeat), line], at);
      const text = JSON.stringify({ purpose: PURPOSE, v: 1, account: accountId, rows: next });
      if (deps.writeText(accountId, deps.seal(text, deps.getKey(accountId))) !== true) return false;
      current.rows = next;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Completes the line of one change, or marks it as undone.
   * @param {{ outcome?: string; ids?: string[]; undo?: object | null; undone?: boolean; undoneStep?: { from: string; to: string } }} patch
   * @returns {boolean} whether it is on disk
   */
  function amend(accountId, key, patch) {
    try {
      const current = load(accountId, true);
      if (!current.rows.some((r) => r.key === key)) return false;
      const next = current.rows.map((r) => {
        if (r.key !== key) return r;
        const { undo, ids, ...rest } = patch;
        return { ...r, ...rest, ...(ids ? { ids: ids.slice(0, MAX_IDS), records: ids.length } : {}), ...(undo ? { undo } : {}) };
      });
      const text = JSON.stringify({ purpose: PURPOSE, v: 1, account: accountId, rows: next });
      if (deps.writeText(accountId, deps.seal(text, deps.getKey(accountId))) !== true) return false;
      current.rows = next;
      return true;
    } catch {
      return false;
    }
  }

  /** Newest first, the record's own notes always included. */
  function list(accountId, expected = false, limit = 200) {
    try {
      const rows = recentRows(load(accountId, expected).rows);
      const cut = rows.length - limit;
      return { rows: rows.filter((r, i) => i >= cut || isOwn(r)).reverse() };
    } catch {
      return { rows: [] };
    }
  }

  return { append, amend, list, forget: () => (cache = null) };
}

module.exports = { createActivityLog, MAX_ROWS };
