'use strict';

/**
 * The words an agent's change replaced (a task's title, its details), kept so the change can be taken back. The
 * activity record holds no words, so they live here: one sealed file per change, named by the change's key, in a
 * folder of the account. Sealed with the account's data key like the activity record, and carried along by a password
 * change the same way (`listAgentAccessFiles`).
 *
 * A file is on disk before the change is made; without it the change is not made. It goes after an undo, after
 * 30 days, and when the change was refused.
 */

const path = require('path');

const PURPOSE = 'cadence-agent-undo';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Details can hold a long table; more than this is not kept, and the change is not made. */
const MAX_CHARS = 8 * 1024 * 1024;
const KEY_RE = /^[0-9a-f-]{36}$/;
const FILE_RE = /^(\d{13})-([0-9a-f-]{36})\.json$/;

/** Only the shape: an object of `title` and `details`, each with what was before and what is after. */
function validWords(words) {
  if (!words || typeof words !== 'object' || Array.isArray(words)) return false;
  const keys = Object.keys(words);
  if (keys.length === 0 || keys.some((k) => k !== 'title' && k !== 'details')) return false;
  const pair = (p, isValue) => p && typeof p === 'object' && isValue(p.before) && isValue(p.after);
  const isBody = (b) => b && typeof b === 'object' && ['body', 'bodyFormat', 'bodyPlainText'].every((k) => b[k] === undefined || typeof b[k] === 'string');
  return (words.title === undefined || pair(words.title, (v) => typeof v === 'string')) && (words.details === undefined || pair(words.details, isBody));
}

/**
 * @param {{
 *   dir: (accountId: string) => string;
 *   fs: typeof import('fs');
 *   writeFile: (file: string, bytes: Buffer) => boolean;
 *   getKey: (accountId: string) => Buffer | null;
 *   seal: (plain: string, key: Buffer) => string;
 *   open: (sealed: string, key: Buffer) => string | null;
 *   now?: () => number;
 * }} deps writeFile only says true once the file is on disk.
 */
function createUndoWords(deps) {
  const now = deps.now ?? Date.now;
  const files = (accountId) => wordFileNames(deps.dir(accountId), deps.fs);
  const fileOf = (accountId, key) => files(accountId).find((name) => FILE_RE.exec(name)[2] === key);

  /** @returns {boolean} whether it is on disk */
  function put(accountId, key, words) {
    if (!KEY_RE.test(String(key)) || !validWords(words)) return false;
    const cryptoKey = deps.getKey(accountId);
    if (!cryptoKey) return false;
    try {
      const text = JSON.stringify({ purpose: PURPOSE, v: 1, account: accountId, key, words });
      if (text.length > MAX_CHARS) return false;
      deps.fs.mkdirSync(deps.dir(accountId), { recursive: true });
      const earlier = fileOf(accountId, key);
      const file = path.join(deps.dir(accountId), earlier ?? `${now()}-${key}.json`);
      return deps.writeFile(file, Buffer.from(deps.seal(text, cryptoKey), 'utf8')) === true;
    } catch {
      return false;
    }
  }

  /** @returns {object | null} null when there is none, or it does not open */
  function get(accountId, key) {
    const name = KEY_RE.test(String(key)) ? fileOf(accountId, key) : undefined;
    const cryptoKey = deps.getKey(accountId);
    if (!name || !cryptoKey) return null;
    try {
      const plain = deps.open(deps.fs.readFileSync(path.join(deps.dir(accountId), name), 'utf8'), cryptoKey);
      const raw = plain === null ? null : JSON.parse(plain);
      return raw && raw.purpose === PURPOSE && raw.account === accountId && raw.key === key && validWords(raw.words) ? raw.words : null;
    } catch {
      return null;
    }
  }

  function remove(accountId, key) {
    const name = KEY_RE.test(String(key)) ? fileOf(accountId, key) : undefined;
    if (!name) return;
    try {
      deps.fs.unlinkSync(path.join(deps.dir(accountId), name));
    } catch {
      /* gone already, or removed next time */
    }
  }

  /** Removes what is older than 30 days. */
  function prune(accountId) {
    const oldest = now() - MAX_AGE_MS;
    for (const name of files(accountId)) {
      if (Number(FILE_RE.exec(name)[1]) >= oldest) continue;
      try {
        deps.fs.unlinkSync(path.join(deps.dir(accountId), name));
      } catch {
        /* tried again next time */
      }
    }
  }

  return { put, get, remove, prune };
}

function wordFileNames(dir, fs) {
  try {
    return fs.readdirSync(dir).filter((name) => FILE_RE.test(name));
  } catch {
    return [];
  }
}

/** Every file in `dir`, for a password change to seal again. */
const wordFiles = (dir, fs) => wordFileNames(dir, fs).map((name) => path.join(dir, name));

module.exports = { createUndoWords, wordFiles, validWords, MAX_AGE_MS };
