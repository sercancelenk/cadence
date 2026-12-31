'use strict';

/**
 * Agent access on the desktop: who may connect, when an answer may leave, and what the settings screen changes.
 * The main window reads, masks and writes (src/lib/agentAccess/); this side decides whether it may be asked at all.
 *
 * Every request passes the same checks before it is sent and again before its answer leaves: allowed by policy, on,
 * not paused, a PIN set, a known client, unlocked, the same account, and the user's yes. That yes comes with the PIN
 * when an agent is connected and holds until it is removed; the `cadence` command asks each time. The line in the
 * activity record is on disk before an answer leaves, and before a change is made. No Electron import, so all of it
 * is unit tested.
 */

const crypto = require('crypto');
const { CLIENT_KINDS, MAX_CLIENTS, parseGrants, opensMore, emptyState, newClient, newStamp } = require('./accessStore.cjs');
const { createQuestions } = require('./questions.cjs');
const { t, tn } = require('../i18n/index.cjs');

/** A yes that could not be kept with the client ends after this long, whatever the connection does. */
const CONSENT_MS = 12 * 60 * 60_000;
/** `cadence session`: how long one terminal is not asked again. */
const TERMINAL_MS = 15 * 60_000;
/** Codex gives a tool call 60 seconds. Past this, the call says the question is open and the question stays. */
const PATIENCE_MS = 45_000;
const BRAKE_WINDOW_MS = 10 * 60_000;
/**
 * Nothing else asks once an agent is let in, so these are what notices one that is stuck, or a stolen key: far more
 * than planning a week takes, in ten minutes. A yes lasts an hour.
 */
const BRAKE_RECORDS = 300;
const BRAKE_CHANGES = 50;
const BRAKE_YES_MS = 60 * 60_000;
/** What changes the workspace. The same as `AGENT_WRITES` in src/lib/agentAccess/scope.ts. */
const WRITES = Object.freeze(['add_note', 'add_task', 'set_status', 'plan', 'edit_task', 'move_task', 'link_note', 'add_task_list', 'set_labels', 'edit_note', 'archive_task']);
/** Lists agents made are marked in the sealed settings; the mark stays small. */
const MAX_MADE_LISTS = 1_000;
/**
 * For one stuck in a loop, or flooding the activity record. All chats of an agent count together, and a few of them at work
 * at once can come near it: so there is a reserve for bursts, and a request over it waits its turn (`TURN_MS`) and is
 * refused only when the wait would be long.
 */
const MAX_REQUESTS_PER_MINUTE = 60;
const REQUEST_RESERVE = 300;
/** Agent apps wait at least 60 seconds for an answer. */
const TURN_MS = 30_000;
/** Two times no in a row pause a client. */
const MAX_DENIALS = 2;

/** The kind's name in the user's questions and on the settings screen; `CLIENT_KINDS` itself stays as it is. */
function kindName(kind) {
  switch (kind) {
    case 'codex':
      return t('ChatGPT or Codex');
    case 'other':
      return t('Another agent');
    case 'cli':
      return t('cadence command');
    default:
      return CLIENT_KINDS[kind];
  }
}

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
 *   words: ReturnType<typeof import('./undoWords.cjs').createUndoWords>;
 *   keepNoteVersion?: (accountId: string, note: { noteId: string; title: string; body: string; bodyFormat?: string; bodyPlainText?: string }, after: { title: string; body?: string; bodyFormat?: string }) => boolean;
 *   relay: { ask: (body: object, options?: { onLate?: (o: import('./requestRelay.cjs').RelayOutcome) => void }) => Promise<import('./requestRelay.cjs').RelayOutcome>; failAll: (error: string) => void };
 *   channel: { start: () => Promise<{ ok: boolean; error?: string }>; stop: () => void; disconnect: (id?: string) => void; connectedClients: () => string[] };
 *   clientFiles: { write: (client: { id: string; secret: string }) => string; remove: (id: string) => void };
 *   showQuestion: (question: object, signal: AbortSignal) => Promise<boolean | null>;
 *   onChanged?: () => void;
 *   onRestamped?: (from: string[], to: string) => void;
 *   log?: (message: string) => void;
 *   now?: () => number;
 *   patienceMs?: number;
 *   turnMs?: number;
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
  /** @type {Map<string, { left: number; at: number }>} what each client may still ask right away; below 0: how many wait */
  const reserves = new Map();
  /** @type {Map<string, object>} changes on their way, by key, with their request: only they may keep words (`keepWords`) */
  const underway = new Map();

  const state = () => (loaded && loaded.status === 'ok' ? loaded.state : null);
  /** The account of this start was left: what was known about it no longer counts. */
  let leftAccount = false;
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
    reserves.clear();
    deps.activity.forget();
    underway.clear();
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
      leftAccount ||= account !== null;
      dropAccount();
      account = current;
    }
    const open = deps.gate.contentAllowed();
    if (!open) {
      questions.cancel();
      deps.relay.failAll('locked');
      endConsents();
    }
    if (deps.supported && account && open && (!loaded || loaded.status === 'no-key')) {
      loaded = deps.store.load(account);
      if (loaded.status === 'ok') deps.words.prune(account);
    }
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

  /**
   * Assistants whose question may open Cadence while it is closed (openForAgent.cjs). A paused one may not, and neither
   * may the `cadence` command, which asks each time.
   * @returns {string[] | null} null: not known before the account was unlocked for the first time
   */
  function mayOpenCadence() {
    if (!deps.supported || !deps.featureAllowed() || !deps.pinIsSet() || deps.currentAccount() === null) return [];
    if (!loaded || loaded.status === 'no-key') return leftAccount ? [] : null;
    const s = state();
    if (!s || !s.enabled || s.paused || deps.currentAccount() !== account) return [];
    return s.clients.filter((c) => c.kind !== 'cli' && !c.paused).map((c) => c.id);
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

  /** @param {string} [key] of a change, whose line is completed later. @returns {boolean} whether the line is on disk */
  function writeLine(clientId, action, outcome, answer, key) {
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
      ...(key ? { key } : {}),
    };
    return deps.activity.append(account, line, { expected });
  }

  /** @returns {Promise<boolean>} whether the client may ask now, after waiting its turn if need be */
  async function turnFor(clientId) {
    const perMs = MAX_REQUESTS_PER_MINUTE / 60_000;
    const moment = now();
    const r = reserves.get(clientId) ?? { left: REQUEST_RESERVE, at: moment };
    // The clock was set back: from there on.
    r.at = Math.min(r.at, moment);
    const left = Math.min(REQUEST_RESERVE, r.left + (moment - r.at) * perMs) - 1;
    const wait = left >= 0 ? 0 : -left / perMs;
    if (wait > (deps.turnMs ?? TURN_MS)) return false;
    reserves.set(clientId, { left, at: moment });
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    return true;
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
    const stamped = { ...next, stamp: newStamp() };
    if (!deps.store.save(account, stamped)) log('agent access: a change could not be saved');
    enforce(stamped, next.stamp);
  }

  /**
   * In force from now on, on disk or not. The workspace gets the new stamp either way: if the file still is the one
   * from before (a pause or a removed agent that could not be saved), it no longer matches after a restart, and agents
   * get nothing until the user confirms with the PIN.
   */
  function enforce(stamped, from) {
    loaded = { status: 'ok', state: stamped };
    superseded = [...superseded.slice(-20), from];
    tellRestamped();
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

  function openCounts(g = state().grants) {
    const notes = new Set([...g.noteLists, ...(g.editNoteLists ?? [])]).size + (g.unlistedNotes || g.editUnlistedNotes ? 1 : 0);
    return t('{notes} and {tasks}', {
      notes: tn(notes, '{n} note list', '{n} note lists'),
      tasks: tn(g.taskLists.length, '{n} task list', '{n} task lists'),
    });
  }

  /** The user's yes, kept with the client until it is removed. When it cannot be saved, it holds for this session. */
  function letIn(clientId) {
    const s = state();
    if (!s || client(clientId)?.kind === 'cli') return;
    const next = { ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, allowed: true } : c)) };
    if (deps.store.save(account, next)) loaded = { status: 'ok', state: next };
    changed();
  }

  /**
   * @param {{ action: string; terminalToken?: string; command?: string }} how `command`: a `cadence` command, which
   *   asks each time unless its terminal has a running permission.
   * @returns {Promise<string | null>} why not, or null once the user said yes
   */
  async function consent(session, how) {
    const moment = now();
    if (client(session.clientId).allowed) return null;
    if (session.allowedAt !== null && moment - session.allowedAt < CONSENT_MS) return null;
    if (how.terminalToken && (terminals.get(how.terminalToken) ?? 0) > moment) return null;
    // Only on screen, in the user's language; the question's key and the answer to the client stay as they are.
    const name = kindName(client(session.clientId).kind);
    const question = how.command
      ? {
          title: how.command === 'session' ? t('Let this terminal read Cadence for 15 minutes?') : t('Run “cadence {command}”?', { command: how.command }),
          detail:
            t('A terminal command wants to read the lists you opened for agents ({counts}). Say no if you did not type it and no agent of yours did.', {
              counts: openCounts(),
            }) + (how.command === 'session' ? `\n\n${t('Programs you start from this terminal in that time can use it too.')}` : ''),
          yes: t('Allow'),
        }
      : {
          title: t('Let {name} read Cadence?', { name }),
          detail:
            (state().grants.write
              ? t('A program connected as “{name}” wants to read the lists you opened for agents ({counts}) and to change {changeCounts} of them.', {
                  name,
                  counts: openCounts(),
                  changeCounts: openCounts(state().grants.write),
                })
              : t('A program connected as “{name}” wants to read the lists you opened for agents ({counts}).', { name, counts: openCounts() })) +
            ` ${t('Cadence cannot verify the name. Say no if you did not just start it.')}\n\n` +
            t('You are asked once: your yes lasts until you disconnect it in Settings. It reads nothing while Cadence is locked.'),
          yes: t('Allow'),
        };
    const asked = questions.ask(`${session.clientId}|session|${session.serial}`, question, (answer) => {
      countAnswer(session.clientId, how.action, answer);
      if (answer !== 'yes' || !sessions.has(session)) return;
      session.allowedAt = now();
      letIn(session.clientId);
    });
    return refusalFor(await answerFor(asked, Boolean(how.command)));
  }

  /**
   * Stops a client that read many different records, or made many changes, in a short time until the user says to go on.
   * @param {'read' | 'write'} what `ids`: of the records, or of the changes
   */
  async function brake(session, how, ids, what = 'read') {
    const limit = what === 'read' ? BRAKE_RECORDS : BRAKE_CHANGES;
    let b = brakes.get(`${session.clientId}|${what}`);
    if (!b) brakes.set(`${session.clientId}|${what}`, (b = { seen: new Map(), freeUntil: 0 }));
    const moment = now();
    for (const [id, at] of b.seen) if (moment - at >= BRAKE_WINDOW_MS) b.seen.delete(id);
    if (b.freeUntil <= moment && b.seen.size >= limit && ids.some((id) => !b.seen.has(id))) {
      const name = kindName(client(session.clientId).kind);
      const question = {
        title: what === 'read' ? t('Let {name} keep reading?', { name }) : t('Let {name} keep making changes?', { name }),
        detail:
          what === 'read'
            ? t('It has read {n} different notes and tasks in the last 10 minutes. Your yes lasts an hour.', { n: b.seen.size })
            : t('It has made {n} changes in the last 10 minutes. Your yes lasts an hour.', { n: b.seen.size }),
        yes: what === 'read' ? t('Keep reading') : t('Keep going'),
      };
      const asked = questions.ask(`${session.clientId}|brake|${what}`, question, (answer) => {
        countAnswer(session.clientId, how.action, answer);
        if (answer === 'yes') b.freeUntil = now() + BRAKE_YES_MS;
      });
      const refused = refusalFor(await answerFor(asked, Boolean(how.command)));
      if (refused) return refused;
    }
    for (const id of ids) b.seen.set(id, now());
    return null;
  }

  /**
   * One request of a connected client.
   * @returns {Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; error: string }>}
   */
  async function handle(session, request, options = {}) {
    const refuse = (error) => ({ ok: false, error });
    if (!(await turnFor(session.clientId))) return refuse('too_many');
    if (!sessions.has(session)) return refuse('not_ready');
    const how = { action: request.tool, ...options };
    let closed = closedReason(session.clientId) ?? (await consent(session, how)) ?? closedReason(session.clientId);
    if (closed) return refuse(closed);
    if (WRITES.includes(request.tool)) return change(session, request, how);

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

  /**
   * One change of a client that was let in. Its line is on disk before the main window is asked, and is completed with
   * how to undo it, also when the answer comes too late for the agent.
   */
  async function change(session, request, how) {
    const refuse = (error) => ({ ok: false, error });
    const { clientId } = session;
    // Only over MCP: anything on the computer can run the `cadence` command.
    if (client(clientId).kind === 'cli' || !state().grants.write) return refuse('read_only');
    const listing = request.tool === 'add_task_list';
    if (listing && state().grants.write.createTaskLists !== true) return refuse('cannot_create_lists');
    const key = crypto.randomUUID();
    const closed = (await brake(session, how, [key], 'write')) ?? closedReason(clientId);
    if (closed) return refuse(closed);
    if (!sessions.has(session)) return refuse('not_ready');

    const { grants, stamp } = state();
    const owner = account;
    // Named before it exists, so the line leads to it even when the app closes in between.
    const newId = crypto.randomUUID();
    const target = [typeof request.id === 'string' ? request.id.slice(0, 200) : newId];
    if (!writeLine(clientId, request.tool, 'started', { recordIds: target, hidden: 0 }, key)) return refuse('log_failed');
    // A new list is opened, on disk, before it is made, and to nothing but this one id.
    const previousStamp = stamp;
    if (listing && !openMadeList(newId)) {
      deps.activity.amend(owner, key, { outcome: 'refused', ids: [] });
      return refuse((state().grants.write.madeTaskLists ?? []).length >= MAX_MADE_LISTS ? 'not_possible' : 'not_writable');
    }
    let known = false;
    const complete = (outcome) => {
      const unconfirmed = !outcome.ok && ['unconfirmed', 'failed'].includes(outcome.error);
      // The real answer may have come in between: it stays.
      if (known && unconfirmed) return;
      known = !unconfirmed;
      const patch = outcome.ok
        ? { outcome: 'answered', ids: outcome.answer.recordIds, undo: outcome.undo }
        : unconfirmed ? { outcome: 'unconfirmed' } : { outcome: 'refused', ...(request.id === undefined ? { ids: [] } : {}) };
      if (!deps.activity.amend(owner, key, patch)) log('agent access: a change could not be completed in the record');
      // Kept only for a change that was made and can be undone.
      if (!unconfirmed && !(outcome.ok && outcome.undo)) deps.words.remove(owner, key);
    };
    // With a new list the settings have a new stamp, which the workspace takes over with the list.
    const sent = listing ? { grants: state().grants, stamp: state().stamp, previousStamp } : { grants, stamp };
    underway.set(key, request);
    const outcome = await deps.relay.ask({ request, ...sent, newId, key }, { onLate: complete });
    // Words that come later belong to a change nobody waits for any more: it is not made.
    underway.delete(key);
    complete(outcome);
    if (listing && !(outcome.ok && outcome.answer.recordIds[0] === newId && outcome.undo)) closeMadeList(newId);
    if (!outcome.ok) return refuse(outcome.error);
    // Every further task a change touched, and every label it made, counts for the brake as a change of its own.
    const further = outcome.answer.recordIds.length - 1 + (Array.isArray(outcome.undo?.created) ? outcome.undo.created.length : 0);
    for (let i = 0; i < further; i += 1) brakes.get(`${clientId}|write`)?.seen.set(`${key}/${i}`, now());
    // Made, but locked, paused or closed meanwhile: nothing about it leaves.
    if (closedReason(clientId) || state().stamp !== sent.stamp || !sessions.has(session)) return refuse('unconfirmed');
    return { ok: true, result: outcome.answer.result };
  }

  /** Opens `id` to agents for reading and writing and marks it as theirs. On disk first: nothing opens that is not saved. */
  function openMadeList(id) {
    const s = state();
    const g = s?.grants;
    if (!g?.write || account === null || (g.write.madeTaskLists ?? []).length >= MAX_MADE_LISTS) return false;
    const grants = {
      ...g,
      taskLists: [...g.taskLists, id],
      write: { ...g.write, taskLists: [...g.write.taskLists, id], madeTaskLists: [...(g.write.madeTaskLists ?? []), id] },
    };
    const stamped = { ...s, grants, stamp: newStamp() };
    if (!deps.store.save(account, stamped)) return false;
    enforce(stamped, s.stamp);
    changed();
    return true;
  }

  /** The list was not made after all: its id opens nothing. Holds in memory even if the write fails. */
  function closeMadeList(id) {
    const s = state();
    if (!s || account === null) return;
    const g = s.grants;
    const without = (ids) => (ids ?? []).filter((x) => x !== id);
    const made = without(g.write?.madeTaskLists);
    const { madeTaskLists: _made, ...rest } = g.write ?? {};
    const write = g.write && { ...rest, taskLists: without(g.write.taskLists), ...(made.length ? { madeTaskLists: made } : {}) };
    restamp({ ...s, grants: { ...g, taskLists: without(g.taskLists), ...(write ? { write } : {}) } });
    changed();
  }

  /** `cadence session`: a token that spares one terminal the question for a while. */
  async function startTerminal(session) {
    if (!(await turnFor(session.clientId))) return { ok: false, error: 'too_many' };
    if (!sessions.has(session)) return { ok: false, error: 'not_ready' };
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
    if (!deps.supported) return t('This version of Cadence does not have agent access.');
    if (!deps.featureAllowed()) return t('Agent access is disabled by your organization policy.');
    if (!deps.gate.contentAllowed() || account === null || deps.currentAccount() !== account || !loaded) {
      return t('Unlock Cadence first.');
    }
    if (loaded.status === 'no-key') return t('Agent access needs an account whose data is encrypted.');
    return null;
  }

  function checkPin(pin) {
    if (!deps.pinIsSet()) return failure(t('Set a PIN first, in Account & security.'));
    // Asked before the user typed one: not an attempt, so it must not count towards the lockout.
    if (pin === undefined) return { ok: false, needsPin: true, error: t('Enter your PIN.') };
    return deps.verifyPin(pin);
  }

  /**
   * Puts a changed state on disk under a new stamp, then in force. The caller stores the stamp in the workspace.
   * @param {boolean} [closing] in force even when it cannot be saved
   */
  async function commit(next, closing = false) {
    const stamped = { ...next, stamp: newStamp() };
    if (!deps.store.save(account, stamped)) {
      if (closing) enforce(stamped, next.stamp);
      return failure(t('Could not save the agent access settings.'));
    }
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
    if (!s) return failure(t('Agent access is already off.'));
    // In force before the disk write: off must hold even when saving fails.
    const off = { ...s, enabled: false, paused: false, clients: [], laterClients: [] };
    loaded = { status: 'ok', state: off };
    questions.cancel();
    endConsents();
    deps.channel.stop();
    for (const c of s.clients) removeClientFile(c.id);
    return commit(off, true);
  }

  /** Only main marks a list as made by an agent: what the window sends can drop a mark, never add one. */
  function madeOnlyHere(current, next) {
    if (!next?.write?.madeTaskLists) return next;
    const known = current?.write?.madeTaskLists ?? [];
    const made = next.write.madeTaskLists.filter((id) => known.includes(id));
    const { madeTaskLists: _sent, ...write } = next.write;
    return { ...next, write: made.length ? { ...write, madeTaskLists: made } : write };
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
    const next = madeOnlyHere(s?.grants, parseGrants(grants));
    if (!s || !s.enabled || !next) return failure(t('The lists could not be saved.'));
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
    const chosen = grants === undefined ? s.grants : madeOnlyHere(s.grants, parseGrants(grants));
    if (!chosen) return failure(t('The lists could not be saved.'));
    if (!s.enabled && grants === undefined) return failure(t('Turn agent access on first.'));
    if (typeof kind !== 'string' || !Object.hasOwn(CLIENT_KINDS, kind)) return failure(t('Unknown agent.'));
    if (s.clients.length + (s.laterClients?.length ?? 0) >= MAX_CLIENTS) return failure(t('Remove an agent before you connect another.'));
    const pinOk = checkPin(pin);
    if (!pinOk.ok) return pinOk;
    const added = { ...newClient(kind, new Date(now())), ...(kind === 'cli' ? {} : { allowed: true }), ...(entryName ? { entry: 'pending', entryName } : {}) };
    try {
      deps.clientFiles.write(added);
    } catch {
      return failure(t('Could not write the connection file.'));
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
    if (!s || !client(clientId)) return failure(t('This agent is no longer connected.'));
    const placed = ({ entry: _entry, entryName: _name, ...rest }) => (entryName ? { ...rest, entry: 'added', entryName } : rest);
    return commit({ ...s, clients: s.clients.map((c) => (c.id === clientId ? placed(c) : c)) });
  }

  async function revoke({ clientId } = {}) {
    const blocked = changeBlocked();
    if (blocked) return failure(blocked);
    const s = state();
    if (!s || !client(clientId)) return failure(t('This agent is no longer connected.'));
    const without = { ...s, clients: s.clients.filter((c) => c.id !== clientId) };
    loaded = { status: 'ok', state: without };
    questions.cancel((key) => key.startsWith(`${clientId}|`));
    deps.channel.disconnect(clientId);
    removeClientFile(clientId);
    return commit(without, true);
  }

  async function resumeClient({ clientId } = {}) {
    const blocked = changeBlocked();
    if (blocked) return failure(blocked);
    const s = state();
    if (!s || !client(clientId)) return failure(t('This agent is no longer connected.'));
    return commit({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, paused: false } : c)) });
  }

  /** Kept on disk, so an agent that restarts Cadence does not undo it. Holds in memory even if the write fails. */
  function setPaused(value) {
    const s = state();
    if (!s) return { ok: false, error: t('Agent access is off.') };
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
        name: kindName(c.kind),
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

  const isStep = (step) => [step?.from, step?.to].every((at) => typeof at === 'string' && at.length <= 40);

  /**
   * The user took a change back in the settings screen; the workspace has it already. `step`: the task's times before
   * and after, so a later undo of the task itself can tell this from a change the user made.
   */
  function undone({ key, step } = {}) {
    if (account === null || !deps.gate.contentAllowed() || deps.currentAccount() !== account) return failure(t('Unlock Cadence first.'));
    const marked = typeof key === 'string' && deps.activity.amend(account, key, { undone: true, ...(isStep(step) ? { undoneStep: { from: step.from, to: step.to } } : {}) });
    if (!marked) return failure(t('The record could not be updated.'));
    deps.words.remove(account, key);
    return { ok: true };
  }

  const unlocked = () => account !== null && deps.gate.contentAllowed() && deps.currentAccount() === account;

  /** What a note says before an agent changes it, into the note's own version history. */
  function keepNote(request, words) {
    const { title, details } = words ?? {};
    if (typeof request.id !== 'string' || typeof title?.before !== 'string' || typeof title.after !== 'string') return false;
    if (![details?.before, details?.after].every((d) => d && typeof d === 'object')) return false;
    const { body = '', bodyFormat, bodyPlainText } = details.before;
    const after = { title: title.after, body: details.after.body, bodyFormat: details.after.bodyFormat };
    return deps.keepNoteVersion?.(account, { noteId: request.id, title: title.before, body, bodyFormat, bodyPlainText }, after) === true;
  }

  /**
   * The main window keeps the words a change replaces, before it makes the change. Only for a change on its way: one
   * that was given up on is not made.
   */
  function keepWords({ key, words } = {}) {
    if (!unlocked()) return failure(t('Unlock Cadence first.'));
    const request = typeof key === 'string' ? underway.get(key) : undefined;
    if (!request) return failure(t('This change is no longer on its way.'));
    if (request.tool === 'edit_note' && !keepNote(request, words)) {
      return { ...failure(t('Could not keep what the change replaces.')), reason: 'history' };
    }
    return deps.words.put(account, key, words) ? { ok: true } : failure(t('Could not keep what the change replaces.'));
  }

  /** What a change replaced, for the settings screen to put back. */
  function undoWords({ key } = {}) {
    if (!unlocked()) return failure(t('Unlock Cadence first.'));
    const words = typeof key === 'string' ? deps.words.get(account, key) : null;
    return words ? { ok: true, words } : failure(t('What this change replaced is no longer kept.'));
  }

  return {
    refresh,
    mayOpenCadence,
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
    undone,
    keepWords,
    undoWords,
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

module.exports = { createAgentAccess, WRITES, BRAKE_RECORDS, BRAKE_CHANGES, BRAKE_YES_MS, MAX_REQUESTS_PER_MINUTE, REQUEST_RESERVE, CONSENT_MS, TERMINAL_MS };
