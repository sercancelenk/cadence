'use strict';

/**
 * What agents asked for and got: time, client, tool, how many records left and how many values were hidden. No
 * title, text or search word is written; the settings screen looks titles up in the workspace.
 *
 * Sealed with the account's data key, on this device only. An answer leaves only after its line is on disk.
 */

const PURPOSE = 'cadence-agent-activity';
const MAX_ROWS = 2_000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Record ids kept per line; the count is always the full one. */
const MAX_IDS = 5;

/**
 * @typedef {{ at: string; client: string; kind: string; action: string; outcome: string; records: number; hidden: number; ids: string[] }} ActivityRow
 */

function parseRows(text, accountId) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || raw.purpose !== PURPOSE || raw.account !== accountId || !Array.isArray(raw.rows)) return null;
  return raw.rows.filter((r) => r && typeof r === 'object' && typeof r.at === 'string' && typeof r.action === 'string');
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
  /** @type {{ accountId: string; rows: ActivityRow[]; restarted: boolean } | null} */
  let cache = null;

  function load(accountId) {
    if (cache && cache.accountId === accountId) return cache;
    const key = deps.getKey(accountId);
    if (!key) throw new Error('no key');
    const sealed = deps.readText(accountId);
    let rows = [];
    let restarted = false;
    if (sealed !== null) {
      const plain = deps.open(sealed, key);
      const parsed = plain === null ? null : parseRows(plain, accountId);
      if (parsed) {
        rows = parsed;
      } else {
        deps.setAside(accountId);
        restarted = true;
      }
    }
    cache = { accountId, rows, restarted };
    return cache;
  }

  /** @returns {boolean} whether the line is on disk; when not, the answer must not leave */
  function append(accountId, row) {
    try {
      const current = load(accountId);
      const at = now();
      const oldest = new Date(at.getTime() - MAX_AGE_MS).toISOString();
      const line = { ...row, at: at.toISOString(), ids: row.ids.slice(0, MAX_IDS) };
      const rows = [...current.rows, line].filter((r) => r.at >= oldest).slice(-MAX_ROWS);
      const text = JSON.stringify({ purpose: PURPOSE, v: 1, account: accountId, rows });
      if (deps.writeText(accountId, deps.seal(text, deps.getKey(accountId))) !== true) return false;
      current.rows = rows;
      return true;
    } catch {
      return false;
    }
  }

  /** Newest first. `restarted`: an older record could not be opened and was set aside. */
  function list(accountId, limit = 200) {
    try {
      const { rows, restarted } = load(accountId);
      return { rows: rows.slice(-limit).reverse(), restarted };
    } catch {
      return { rows: [], restarted: false };
    }
  }

  return { append, list, forget: () => (cache = null) };
}

module.exports = { createActivityLog, MAX_ROWS };
