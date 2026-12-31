'use strict';

/**
 * Agent access settings of one account on this device: whether it is on, the open lists, the connected clients
 * and their secrets. Sealed with the account's data key, because an AI agent may be able to write files here: a
 * plain file would let it open lists for itself.
 *
 * `stamp` is a random value, new on every change of the settings, and kept in the workspace as well
 * (AppData.agentAccessStamp). An older copy of this file put back later (from before a list was closed, say) carries
 * another stamp, and the main window then refuses to answer. The file names its purpose and account, so no other
 * sealed file can stand in for it.
 *
 * Anything that cannot be read or does not fit closes access. Nothing here holds notes or tasks.
 */

const crypto = require('crypto');
const { CLIENT_ID_RE, SECRET_BYTES } = require('./protocol.cjs');

const PURPOSE = 'cadence-agent-access';
const VERSION = 1;
const MAX_CLIENTS = 20;
const ENTRY_NAME_RE = /^[a-z][a-z0-9-]{0,40}$/;
const MAX_IDS = 10_000;
const CLIENT_KINDS = Object.freeze({
  'claude-code': 'Claude Code',
  codex: 'ChatGPT or Codex',
  cursor: 'Cursor',
  opencode: 'OpenCode',
  other: 'Another agent',
  cli: 'cadence command',
});

const EMPTY_GRANTS = Object.freeze({
  noteLists: [],
  unlistedNotes: false,
  taskLists: [],
  hiddenNotes: [],
  hiddenTasks: [],
});

/**
 * @typedef {{ noteLists: string[]; unlistedNotes: boolean; taskLists: string[]; createTaskLists?: boolean; madeTaskLists?: string[]; editNoteLists?: string[]; editUnlistedNotes?: boolean }} WriteGrants
 *   lists agents may also change. `createTaskLists`: agents may make task lists, each opened to them for writing as it is
 *   made; `madeTaskLists` marks those. `editNoteLists`, `editUnlistedNotes`: where existing notes may be changed, apart
 *   from adding notes. An older version drops all of these when it saves, which turns them off.
 * @typedef {{ noteLists: string[]; unlistedNotes: boolean; taskLists: string[]; hiddenNotes: string[]; hiddenTasks: string[]; write?: WriteGrants }} Grants
 * @typedef {{ id: string; kind: string; secret: string; createdAt: string; paused?: boolean; allowed?: boolean; entry?: 'pending' | 'added'; entryName?: string }} Client
 *   `allowed`: the user let it in for as long as it is connected here, so it is not asked about at each session. Agents
 *   connected before this existed have it once the user says yes to them. The `cadence` command never has it.
 *   `entry`: the line Cadence puts into the agent's settings itself, and its name there. Without it the user does that.
 * @typedef {{ enabled: boolean; stamp: string; grants: Grants; clients: Client[]; paused?: boolean; recorded?: boolean; laterClients?: object[] }} AccessState laterClients: of kinds only a later version knows; they cannot connect here and are kept as they are
 *   `recorded`: the activity record has at least one line, so a missing one was deleted
 */

function idList(value) {
  if (!Array.isArray(value) || value.length > MAX_IDS) return null;
  return value.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 200) ? [...new Set(value)] : null;
}

/** @returns {Grants | null} null when any part is malformed: a half-read value could drop a "hide". */
function parseGrants(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const noteLists = idList(raw.noteLists);
  const taskLists = idList(raw.taskLists);
  const hiddenNotes = idList(raw.hiddenNotes);
  const hiddenTasks = idList(raw.hiddenTasks);
  if (!noteLists || !taskLists || !hiddenNotes || !hiddenTasks || typeof raw.unlistedNotes !== 'boolean') return null;
  const grants = { noteLists, unlistedNotes: raw.unlistedNotes, taskLists, hiddenNotes, hiddenTasks };
  if (raw.write === undefined) return grants;
  const write = parseWrite(raw.write, grants);
  if (!write) return null;
  const any =
    write.noteLists.length || write.unlistedNotes || write.taskLists.length || write.createTaskLists || write.editNoteLists || write.editUnlistedNotes;
  return any ? { ...grants, write } : grants;
}

/** Never wider than what is open for reading. @returns {WriteGrants | null} */
function parseWrite(raw, grants) {
  const noteLists = idList(raw?.noteLists);
  const taskLists = idList(raw?.taskLists);
  const made = raw?.madeTaskLists === undefined ? [] : idList(raw.madeTaskLists);
  const edit = raw?.editNoteLists === undefined ? [] : idList(raw.editNoteLists);
  if (!noteLists || !taskLists || !made || !edit || typeof raw.unlistedNotes !== 'boolean') return null;
  const editNoteLists = edit.filter((id) => grants.noteLists.includes(id));
  return {
    noteLists: noteLists.filter((id) => grants.noteLists.includes(id)),
    unlistedNotes: raw.unlistedNotes && grants.unlistedNotes,
    taskLists: taskLists.filter((id) => grants.taskLists.includes(id)),
    ...(raw.createTaskLists === true ? { createTaskLists: true } : {}),
    // Only lists still open for reading: the mark is kept small.
    ...(made.some((id) => grants.taskLists.includes(id)) ? { madeTaskLists: made.filter((id) => grants.taskLists.includes(id)) } : {}),
    ...(editNoteLists.length ? { editNoteLists } : {}),
    ...(raw.editUnlistedNotes === true && grants.unlistedNotes ? { editUnlistedNotes: true } : {}),
  };
}

const NO_WRITE = Object.freeze({ noteLists: [], unlistedNotes: false, taskLists: [] });

/** Whether `next` shows, or lets agents change, anything `current` did not. Opening needs the PIN, closing does not. */
function opensMore(current, next) {
  const added = (from, to) => to.some((id) => !from.includes(id));
  const before = current.write ?? NO_WRITE;
  const after = next.write ?? NO_WRITE;
  return (
    added(before.noteLists, after.noteLists) ||
    added(before.taskLists, after.taskLists) ||
    (after.unlistedNotes && !before.unlistedNotes) ||
    (after.createTaskLists === true && before.createTaskLists !== true) ||
    added(before.editNoteLists ?? [], after.editNoteLists ?? []) ||
    (after.editUnlistedNotes === true && before.editUnlistedNotes !== true) ||
    added(current.noteLists, next.noteLists) ||
    added(current.taskLists, next.taskLists) ||
    (next.unlistedNotes && !current.unlistedNotes) ||
    added(next.hiddenNotes, current.hiddenNotes) ||
    added(next.hiddenTasks, current.hiddenTasks)
  );
}

function parseClient(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !CLIENT_ID_RE.test(raw.id)) return null;
  if (!Object.hasOwn(CLIENT_KINDS, raw.kind) || typeof raw.createdAt !== 'string') return null;
  if (typeof raw.secret !== 'string' || Buffer.from(raw.secret, 'base64').length !== SECRET_BYTES) return null;
  return {
    id: raw.id,
    kind: raw.kind,
    secret: raw.secret,
    createdAt: raw.createdAt,
    ...(raw.paused === true ? { paused: true } : {}),
    ...(raw.allowed === true && raw.kind !== 'cli' ? { allowed: true } : {}),
    ...((raw.entry === 'pending' || raw.entry === 'added') && ENTRY_NAME_RE.test(raw.entryName)
      ? { entry: raw.entry, entryName: raw.entryName }
      : {}),
  };
}

/** @returns {AccessState | null} */
function parseState(text, accountId) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || raw.purpose !== PURPOSE || raw.v !== VERSION || raw.account !== accountId) return null;
  if (typeof raw.enabled !== 'boolean' || typeof raw.stamp !== 'string' || !raw.stamp) return null;
  const grants = parseGrants(raw.grants);
  if (!grants || !Array.isArray(raw.clients) || raw.clients.length > MAX_CLIENTS) return null;
  const isLater = (c) => typeof c?.kind === 'string' && !Object.hasOwn(CLIENT_KINDS, c.kind) && CLIENT_ID_RE.test(String(c.id));
  const laterClients = raw.clients.filter(isLater);
  const clients = raw.clients.filter((c) => !isLater(c)).map(parseClient);
  if (clients.includes(null)) return null;
  return {
    enabled: raw.enabled,
    stamp: raw.stamp,
    grants,
    clients,
    ...(laterClients.length > 0 ? { laterClients } : {}),
    paused: raw.paused === true,
    recorded: raw.recorded === true,
  };
}

const newStamp = () => crypto.randomBytes(16).toString('hex');

/** @returns {AccessState} */
function emptyState() {
  return { enabled: false, stamp: newStamp(), grants: { ...EMPTY_GRANTS }, clients: [] };
}

function newClient(kind, now) {
  return {
    id: `${kind}-${crypto.randomBytes(4).toString('hex')}`,
    kind,
    secret: crypto.randomBytes(SECRET_BYTES).toString('base64'),
    createdAt: now.toISOString(),
  };
}

/**
 * @param {{
 *   readText: (accountId: string) => string | null;
 *   writeText: (accountId: string, text: string) => boolean;
 *   getKey: (accountId: string) => Buffer | null;
 *   seal: (plain: string, key: Buffer) => string;
 *   open: (sealed: string, key: Buffer) => string | null;
 * }} deps readText answers null when there is no file and throws when it cannot be read.
 */
function createAccessStore(deps) {
  /** @returns {{ status: 'none' | 'no-key' | 'unreadable' } | { status: 'ok'; state: AccessState }} */
  function load(accountId) {
    const key = deps.getKey(accountId);
    if (!key) return { status: 'no-key' };
    try {
      const sealed = deps.readText(accountId);
      if (sealed === null) return { status: 'none' };
      const plain = deps.open(sealed, key);
      const state = plain === null ? null : parseState(plain, accountId);
      return state ? { status: 'ok', state } : { status: 'unreadable' };
    } catch {
      return { status: 'unreadable' };
    }
  }

  /** @returns {boolean} whether it is on disk */
  function save(accountId, state) {
    const key = deps.getKey(accountId);
    if (!key) return false;
    try {
      const { laterClients = [], ...known } = state;
      const text = JSON.stringify({ purpose: PURPOSE, v: VERSION, account: accountId, ...known, clients: [...state.clients, ...laterClients] });
      return deps.writeText(accountId, deps.seal(text, key)) === true;
    } catch {
      return false;
    }
  }

  return { load, save };
}

module.exports = {
  CLIENT_KINDS,
  EMPTY_GRANTS,
  NO_WRITE,
  MAX_CLIENTS,
  parseGrants,
  opensMore,
  emptyState,
  newClient,
  newStamp,
  createAccessStore,
};
