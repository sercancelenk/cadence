'use strict';

/**
 * Agent access on the desktop: who may connect, when an answer may leave, and what the settings screen changes.
 * The main window reads and masks (src/lib/agentAccess/); this side decides whether it may be asked at all.
 *
 * Every request passes the same checks before it is sent and again before its answer leaves: allowed by policy, on,
 * not paused, a PIN set, a known client, unlocked, the same account, and the user's yes for this session. The line in
 * the activity record is on disk first. No Electron import, so all of it is unit tested.
 */

const crypto = require('crypto');
const { CLIENT_KINDS, MAX_CLIENTS, parseGrants, opensMore, emptyState, newClient, newStamp } = require('./accessStore.cjs');
const { createQuestions } = require('./questions.cjs');

/** A yes ends after this long, whatever the connection does. */
const CONSENT_MS = 12 * 60 * 60_000;
/** `cadence session`: how long one terminal is not asked again. */
const TERMINAL_MS = 15 * 60_000;
/** Codex gives a tool call 60 seconds. Past this, the call says the question is open and the question stays. */
const PATIENCE_MS = 45_000;
const BRAKE_WINDOW_MS = 10 * 60_000;
/** Room for one plan of the week: a page of tasks, the notes changed last and a few read in full. */
const BRAKE_RECORDS = 100;
/** A person's agent does not come near this; one stuck in a loop, or flooding the activity record, does. */
const MAX_REQUESTS_PER_MINUTE = 60;
/** Two times no in a row pause a client. */
const MAX_DENIALS = 2;

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * @typedef {{ clientId: string; serial: number; allowedAt: number | null }} Session
 * @param {{
 *   supported: boolean;
 *   currentAccount: () => string | null;
 *   gate: { contentAllowed: () => boolean };
 *   featureAllowed: () => boolean;
 *   pinIsSet: () => boolean;
 *   verifyPin: (pin: unknown) => { ok: true } | { ok: false; error: string };
 *   store: ReturnType<typeof import('./accessStore.cjs').createAccessStore>;
 *   activity: ReturnType<typeof import('./activityLog.cjs').createActivityLog>;
 *   relay: { ask: (body: object) => Promise<import('./requestRelay.cjs').RelayOutcome>; failAll: (error: string) => void };
 *   channel: { start: () => Promise<{ ok: boolean; error?: string }>; stop: () => void; disconnect: (id?: string) => void; connectedClients: () => string[] };
 *   clientFiles: { write: (client: { id: string; secret: string }) => string; remove: (id: string) => void };
 *   showQuestion: (question: object, signal: AbortSignal) => Promise<boolean | null>;
 *   onChanged?: () => void;
 *   onRestamped?: (from: string[], to: string) => void;
 *   log?: (message: string) => void;
 *   now?: () => number;
 *   patienceMs?: number;
 * }} deps
 */
function createAgentAccess(deps) {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  const questions = createQuestions({ show: deps.showQuestion });

  /** @type {string | null} */
  let account = null;
  /** @type {ReturnType<typeof deps.store.load> | null} null until the account was unlocked once */
  let loaded = null;
  /** @type {string | null} */
  let channelError = null;
  /** @type {Set<Session>} */
  const sessions = new Set();
  let serial = 0;
  /** @type {Map<string, number>} token of one terminal -> when it ends */
  const terminals = new Map();
  /** @type {Map<string, { seen: Map<string, number>; freeUntil: number }>} */
  const brakes = new Map();
  /** @type {Map<string, number>} */
  const denials = new Map();
  /** @type {Map<string, number[]>} when each client asked, in the last minute */
  const recent = new Map();

  const state = () => (loaded && loaded.status === 'ok' ? loaded.state : null);
  /** Stamps replaced outside the settings screen: a window still holding one of them has not heard of the change. */
  let superseded = [];

  const client = (id) => state()?.clients.find((c) => c.id === id) ?? null;
  const changed = () => deps.onChanged?.();

  function endConsents() {
    for (const session of sessions) session.allowedAt = null;
    terminals.clear();
  }

  function dropAccount() {
    questions.cancel();
    deps.relay.failAll('locked');
    deps.channel.stop();
    endConsents();
    sessions.clear();
    brakes.clear();
    denials.clear();
    recent.clear();
    deps.activity.forget();
    loaded = null;
    channelError = null;
    superseded = [];
  }

  const shouldListen = () =>
    deps.supported && deps.featureAllowed() && deps.pinIsSet() && account !== null && state()?.enabled === true;

  /** Call whenever the lock, the account or the settings may have changed. */
  async function refresh() {
    const current = deps.currentAccount();
    if (current !== account) {
      dropAccount();
      account = current;
    }
    const open = deps.gate.contentAllowed();
    if (!open) {
      questions.cancel();
      deps.relay.failAll('locked');
      endConsents();
    }
    if (deps.supported && account && open && (!loaded || loaded.status === 'no-key')) loaded = deps.store.load(account);
    if (!shouldListen()) {
      deps.channel.stop();
      channelError = null;
      changed();
      return;
    }
    const started = await deps.channel.start();
    channelError = started.ok ? null : (started.error ?? 'failed');
    // Turned off or signed out while it was starting.
    if (!shouldListen()) deps.channel.stop();
    changed();
  }

  /** Why nothing may leave right now, or null. */
  function closedReason(clientId) {
    if (!deps.supported || !deps.featureAllowed()) return 'off';
    if (account === null || deps.currentAccount() !== account) return 'off';
    const s = state();
    if (!s || !s.enabled) return 'off';
    if (!deps.pinIsSet()) return 'pin_missing';
    const c = client(clientId);
    if (!c) return 'off';
    if (s.paused) return 'paused';
    if (c.paused) return 'client_paused';
    return deps.gate.contentAllowed() ? null : 'locked';
  }

  /** @returns {boolean} whether the line is on disk */
  function writeLine(clientId, action, outcome, answer) {
    const s = state();
    if (account === null || !s) return false;
    // Noted before the first line: a record that is gone later was then deleted, and the screen says so.
    const expected = s.recorded === true;
    if (!expected && !deps.store.save(account, { ...s, recorded: true })) return false;
    s.recorded = true;
    const line = {
      client: clientId,
      kind: client(clientId)?.kind ?? 'other',
      action,
      outcome,
      records: answer?.recordIds.length ?? 0,
      hidden: answer?.hidden ?? 0,
      ids: answer?.recordIds ?? [],
    };
    return deps.activity.append(account, line, { expected });
  }

  function tooMany(clientId) {
    const t = now();
    const times = (recent.get(clientId) ?? []).filter((at) => t - at < 60_000);
    recent.set(clientId, times);
    if (times.length >= MAX_REQUESTS_PER_MINUTE) return true;
    times.push(t);
    return false;
  }

  function countAnswer(clientId, action, answer) {
    if (answer === 'yes') denials.delete(clientId);
    if (answer !== 'no') return;
    writeLine(clientId, action, 'denied');
    const n = (denials.get(clientId) ?? 0) + 1;
    denials.set(clientId, n);
    const s = state();
    if (n < MAX_DENIALS || !s) return;
    denials.delete(clientId);
    restamp({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, paused: true } : c)) });
    changed();
  }

  /**
   * A change the settings screen did not ask for. In memory it holds even if the write fails. The new stamp keeps an
   * older copy of the file, put back later, from undoing it; the main window takes the new stamp over only if it held
   * the one before.
   */
  function restamp(next) {
    const from = next.stamp;
    const stamped = { ...next, stamp: newStamp() };
    if (deps.store.save(account, stamped)) {
      loaded = { status: 'ok', state: stamped };
      superseded = [...superseded.slice(-20), from];
      tellRestamped();
      return;
    }
    loaded = { status: 'ok', state: next };
    log('agent access: a pause could not be saved');
  }

  /** Told again whenever the main window starts to listen: it may have been loading, locked or gone the first time. */
  function tellRestamped() {
    const s = state();
    if (s && superseded.length) deps.onRestamped?.(superseded, s.stamp);
  }

  /** The user's answer, or 'waiting' once an AI client should not be kept any longer. The question stays open. */
  function answerFor(promise, patient) {
    if (patient) return promise;
    let timer;
    const limit = new Promise((resolve) => {
      timer = setTimeout(() => resolve('waiting'), deps.patienceMs ?? PATIENCE_MS);
    });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
  }

  function refusalFor(answer) {
    if (answer === 'yes') return null;
    if (answer === 'no') return 'denied';
    if (answer === 'waiting') return 'waiting';
    return deps.gate.contentAllowed() ? 'no_answer' : 'locked';
  }

  function openCounts() {
    const g = state().grants;
    const notes = g.noteLists.length + (g.unlistedNotes ? 1 : 0);
    return `${count(notes, 'note list', 'note lists')} and ${count(g.taskLists.length, 'task list', 'task lists')}`;
  }

  /**
   * @param {{ action: string; terminalToken?: string; command?: string }} how `command`: a `cadence` command, which
   *   asks each time unless its terminal has a running permission.
   * @returns {Promise<string | null>} why not, or null once the user said yes
   */
  async function consent(session, how) {
    const t = now();
    if (session.allowedAt !== null && t - session.allowedAt < CONSENT_MS) return null;
    if (how.terminalToken && (terminals.get(how.terminalToken) ?? 0) > t) return null;
    const name = CLIENT_KINDS[client(session.clientId).kind];
    const question = how.command
      ? {
          title: how.command === 'session' ? 'Let this terminal read Cadence for 15 minutes?' : `Run “cadence ${how.command}”?`,
          detail:
            `A terminal command wants to read the lists you opened for agents (${openCounts()}). ` +
            'Say no if you did not type it and no agent of yours did.' +
            (how.command === 'session' ? '\n\nPrograms you start from this terminal in that time can use it too.' : ''),
          yes: 'Allow',
        }
      : {
          title: `Let ${name} read Cadence?`,
          detail:
            `A program connected as “${name}” wants to read the lists you opened for agents (${openCounts()}). ` +
            'Cadence cannot verify the name. Say no if you did not just start it.\n\n' +
            'Your yes ends when it disconnects, when Cadence locks, or after 12 hours.',
          yes: 'Allow',
        };
    const asked = questions.ask(`${session.clientId}|session|${session.serial}`, question, (answer) => {
      countAnswer(session.clientId, how.action, answer);
      if (answer === 'yes' && sessions.has(session)) session.allowedAt = now();
    });
    return refusalFor(await answerFor(asked, Boolean(how.command)));
  }

  /** Stops a client that read many different records in a short time until the user says to go on. */
  async function brake(session, how, recordIds) {
    let b = brakes.get(session.clientId);
    if (!b) brakes.set(session.clientId, (b = { seen: new Map(), freeUntil: 0 }));
    const t = now();
    for (const [id, at] of b.seen) if (t - at >= BRAKE_WINDOW_MS) b.seen.delete(id);
    if (b.freeUntil <= t && b.seen.size >= BRAKE_RECORDS && recordIds.some((id) => !b.seen.has(id))) {
      const name = CLIENT_KINDS[client(session.clientId).kind];
      const question = {
        title: `Let ${name} keep reading?`,
        detail: `It has read ${b.seen.size} different notes and tasks in the last 10 minutes. Your yes lasts 10 minutes.`,
        yes: 'Keep reading',
      };
      const asked = questions.ask(`${session.clientId}|brake`, question, (answer) => {
        countAnswer(session.clientId, how.action, answer);
        if (answer === 'yes') b.freeUntil = now() + BRAKE_WINDOW_MS;
      });
      const refused = refusalFor(await answerFor(asked, Boolean(how.command)));
      if (refused) return refused;
    }
    for (const id of recordIds) b.seen.set(id, now());
    return null;
  }

  /**
   * One request of a connected client.
   * @returns {Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; error: string }>}
   */
  async function handle(session, request, options = {}) {
    const refuse = (error) => ({ ok: false, error });
    if (tooMany(session.clientId)) return refuse('too_many');
    const how = { action: request.tool, ...options };
    let closed = closedReason(session.clientId) ?? (await consent(session, how)) ?? closedReason(session.clientId);
    if (closed) return refuse(closed);

    const { grants, stamp } = state();
    const outcome = await deps.relay.ask({ request, grants, stamp });
    closed = closedReason(session.clientId);
    if (closed) return refuse(closed);
    if (!outcome.ok) return refuse(outcome.error);
    if (typeof outcome.answer.result.error === 'string') return refuse(outcome.answer.result.error);

    closed = (await brake(session, how, outcome.answer.recordIds)) ?? closedReason(session.clientId);
    if (closed) return refuse(closed);
    // A list closed while a question stood on screen must not leave with the answer made before it.
    if (state().stamp !== stamp || !sessions.has(session)) return refuse('not_ready');
    if (!writeLine(session.clientId, request.tool, 'answered', outcome.answer)) return refuse('log_failed');
    return { ok: true, result: outcome.answer.result };
  }

  /** `cadence session`: a token that spares one terminal the question for a while. */
  async function startTerminal(session) {
    if (tooMany(session.clientId)) return { ok: false, error: 'too_many' };
    const closed =
      closedReason(session.clientId) ??
      (await consent(session, { action: 'session', command: 'session' })) ??
      closedReason(session.clientId);
    if (closed) return { ok: false, error: closed };
    if (!writeLine(session.clientId, 'session', 'answered')) return { ok: false, error: 'log_failed' };
    const token = crypto.randomBytes(24).toString('base64url');
    for (const [known, until] of terminals) if (until <= now()) terminals.delete(known);
    terminals.set(token, now() + TERMINAL_MS);
    return { ok: true, token };
  }

  /** @returns {Session} */
  function openSession(clientId) {
    const session = { clientId, serial: (serial += 1), allowedAt: null };
    sessions.add(session);
    changed();
    return session;
  }

  function closeSession(session) {
    if (!sessions.delete(session)) return;
    session.allowedAt = null;
    questions.cancel((key) => key === `${session.clientId}|session|${session.serial}`);
    changed();
  }

  // ---------- Settings screen ----------

  const failure = (error) => ({ ok: false, error });

  function changeBlocked() {
    if (!deps.supported) return 'This version of Cadence does not have agent access.';
    if (!deps.featureAllowed()) return 'Agent access is disabled by your organization policy.';
    if (!deps.gate.contentAllowed() || account === null || deps.currentAccount() !== account || !loaded) {
      return 'Unlock Cadence first.';
    }
    if (loaded.status === 'no-key') return 'Agent access needs an account whose data is encrypted.';
    return null;
  }

  function checkPin(pin) {
    if (!deps.pinIsSet()) return failure('Set a PIN first, in Account & security.');
    // Asked before the user typed one: not an attempt, so it must not count towards the lockout.
    if (pin === undefined) return { ok: false, needsPin: true, error: 'Enter your PIN.' };
    return deps.verifyPin(pin);
  }

  /** Puts a changed state on disk under a new stamp, then in force. The caller stores the stamp in the workspace. */
  async function commit(next) {
    const stamped = { ...next, stamp: newStamp() };
    if (!deps.store.save(account, stamped)) return failure('Could not save the agent access settings.');
    loaded = { status: 'ok', state: stamped };
    superseded = [];
    await refresh();
    return { ok: true, status: status() };
  }

  /** Turning on needs the PIN, and so does confirming settings that no longer match the workspace. */
  async function setEnabled({ enabled, pin } = {}) {
    const blocked = changeBlocked();
    if (blocked) return failure(blocked);
    if (enabled === true) {
      const pinOk = checkPin(pin);
      if (!pinOk.ok) return pinOk;
      return commit({ ...(state() ?? emptyState()), enabled: true });
    }
    const s = state();
    if (!s) return failure('Agent access is already off.');
    // In force before the disk write: off must hold even when saving fails.
    const off = { ...s, enabled: false, paused: false, clients: [], laterClients: [] };
    loaded = { status: 'ok', state: off };
    questions.cancel();
    endConsents();
    deps.channel.stop();
    for (const c of s.clients) removeClientFile(c.id);
    return commit(off);
  }

  function removeClientFile(id) {
    try {
      deps.clientFiles.remove(id);
    } catch {
      log('agent access: a client file could not be removed');
    }
  }

  async function setGrants({ grants, pin } = {}) {
    const blocked = changeBlocked();
    if (blocked) return failure(blocked);
    const s = state();
    const next = parseGrants(grants);
    if (!s || !s.enabled || !next) return failure('The lists could not be saved.');
    if (opensMore(s.grants, next)) {
      const pinOk = checkPin(pin);
      if (!pinOk.ok) return pinOk;
    }
    return commit({ ...s, grants: next });
  }

  /**
   * @param {{ kind?: string; pin?: string; grants?: unknown; entryName?: string }} request `grants`: the lists chosen on
   *   the way; one PIN then turns agent access on, opens them and lets the agent in. `entryName`: Cadence adds the
   *   agent's own entry next, under this name.
   */
  async function connect({ kind, pin, grants, entryName } = {}) {
    const blocked = changeBlocked();
    if (blocked) return failure(blocked);
    const s = state() ?? emptyState();
    const chosen = grants === undefined ? s.grants : parseGrants(grants);
    if (!chosen) return failure('The lists could not be saved.');
    if (!s.enabled && grants === undefined) return failure('Turn agent access on first.');
    if (typeof kind !== 'string' || !Object.hasOwn(CLIENT_KINDS, kind)) return failure('Unknown agent.');
    if (s.clients.length + (s.laterClients?.length ?? 0) >= MAX_CLIENTS) return failure('Remove an agent before you connect another.');
    const pinOk = checkPin(pin);
    if (!pinOk.ok) return pinOk;
    const added = { ...newClient(kind, new Date(now())), ...(entryName ? { entry: 'pending', entryName } : {}) };
    try {
      deps.clientFiles.write(added);
    } catch {
      return failure('Could not write the connection file.');
    }
    const done = await commit({ ...s, enabled: true, grants: chosen, clients: [...s.clients, added] });
    if (!done.ok) removeClientFile(added.id);
    return done.ok ? { ...done, clientId: added.id } : done;
  }

  /** The agent's settings hold our entry now, or, without a name, one the user put there. */
  async function entryAdded(clientId, entryName) {
    const blocked = changeBlocked();
    if (blocked) return failure(blocked);
    const s = state();
    if (!s || !client(clientId)) return failure('This agent is no longer connected.');
    const placed = ({ entry: _entry, entryName: _name, ...rest }) => (entryName ? { ...rest, entry: 'added', entryName } : rest);
    return commit({ ...s, clients: s.clients.map((c) => (c.id === clientId ? placed(c) : c)) });
  }

  async function revoke({ clientId } = {}) {
    const blocked = changeBlocked();
    if (blocked) return failure(blocked);
    const s = state();
    if (!s || !client(clientId)) return failure('This agent is no longer connected.');
    const without = { ...s, clients: s.clients.filter((c) => c.id !== clientId) };
    loaded = { status: 'ok', state: without };
    questions.cancel((key) => key.startsWith(`${clientId}|`));
    deps.channel.disconnect(clientId);
    removeClientFile(clientId);
    return commit(without);
  }

  async function resumeClient({ clientId } = {}) {
    const blocked = changeBlocked();
    if (blocked) return failure(blocked);
    const s = state();
    if (!s || !client(clientId)) return failure('This agent is no longer connected.');
    return commit({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, paused: false } : c)) });
  }

  /** Kept on disk, so an agent that restarts Cadence does not undo it. Holds in memory even if the write fails. */
  function setPaused(value) {
    const s = state();
    if (!s) return { ok: false, error: 'Agent access is off.' };
    const next = value === true;
    if (next) {
      questions.cancel();
      endConsents();
    }
    if ((s.paused === true) !== next) restamp({ ...s, paused: next });
    changed();
    return { ok: true, status: status() };
  }

  /** For the settings screen: no secret in it. */
  function status() {
    const s = state();
    const connected = new Set(deps.channel.connectedClients());
    return {
      supported: deps.supported,
      allowed: deps.featureAllowed(),
      pinSet: deps.pinIsSet(),
      /** `unreadable`: a settings file is there and does not open; turning on starts over. */
      unreadable: loaded?.status === 'unreadable',
      /** The account's data has no key here, so its settings could not be sealed. */
      noKey: loaded?.status === 'no-key',
      enabled: s?.enabled === true,
      paused: s?.paused === true,
      stamp: s?.stamp ?? null,
      grants: s?.grants ?? null,
      problem: channelError,
      clients: (s?.clients ?? []).map((c) => ({
        id: c.id,
        kind: c.kind,
        name: CLIENT_KINDS[c.kind],
        createdAt: c.createdAt,
        paused: c.paused === true,
        entry: c.entry ?? null,
        entryName: c.entryName ?? null,
        connected: connected.has(c.id),
      })),
    };
  }

  function activity() {
    if (account === null || !deps.gate.contentAllowed()) return { rows: [] };
    return deps.activity.list(account, state()?.recorded === true);
  }

  return {
    refresh,
    handle,
    startTerminal,
    openSession,
    closeSession,
    clientKind: (id) => client(id)?.kind ?? null,
    /** The channel asks this on every connection. */
    clientSecret: (id) => {
      const c = state()?.enabled ? client(id) : null;
      return c ? Buffer.from(c.secret, 'base64') : null;
    },
    status,
    activity,
    setEnabled,
    setGrants,
    connect,
    entryAdded,
    revoke,
    resumeClient,
    setPaused,
    tellRestamped,
    isOn: () => state()?.enabled === true && deps.supported && deps.featureAllowed(),
    isPaused: () => state()?.paused === true,
    cancelQuestions: () => questions.cancel(),
    stop: () => {
      questions.cancel();
      deps.channel.stop();
    },
  };
}

module.exports = { createAgentAccess, BRAKE_RECORDS, MAX_REQUESTS_PER_MINUTE, CONSENT_MS, TERMINAL_MS };
