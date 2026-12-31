import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_WRITES } from '../../src/lib/agentAccess/scope';

const require = createRequire(import.meta.url);
const { createAgentAccess, BRAKE_CHANGES, BRAKE_RECORDS, BRAKE_YES_MS, WRITES, CONSENT_MS, MAX_REQUESTS_PER_MINUTE, REQUEST_RESERVE, TERMINAL_MS } = require('./controller.cjs');
const { createAccessStore } = require('./accessStore.cjs');
const { createActivityLog } = require('./activityLog.cjs');
const { encryptPayload, decryptPayload } = require('../persistence/dataEnvelope.cjs');

const KEY = randomBytes(32);
const GRANTS = { noteLists: ['n'], unlistedNotes: false, taskLists: ['t'], hiddenNotes: [], hiddenTasks: [] };
type Result = { ok: boolean; error?: string; result?: unknown; needsPin?: boolean; status?: any; clientId?: string };

/** The controller with everything around it in memory. */
function setup(options: { turnMs?: number } = {}) {
  const files = new Map<string, string>();
  const w = {
    account: 'a' as string | null,
    unlocked: true,
    pin: true,
    allowed: true,
    writes: true,
    time: 1_000_000,
    keys: new Map([['a', KEY], ['b', randomBytes(32)]]),
    files,
    asked: [] as { title: string; detail: string }[],
    answers: [] as (boolean | null | Promise<boolean | null>)[],
    relayed: [] as any[],
    late: null as ((o: any) => void) | null,
    reply: { ok: true, answer: { result: { text: 'x' }, recordIds: ['r1'], hidden: 0 } } as any,
    clientFiles: new Set<string>(),
    listening: false,
    dropped: [] as string[],
    access: null as any,
    restamped: [] as [string[], string][],
    words: new Map<string, unknown>(),
    versions: [] as [string, any, any][],
    historyOk: true,
  };
  const sealed = (prefix: string) => ({
    readText: (id: string) => files.get(prefix + id) ?? null,
    writeText: (id: string, text: string) => w.writes && !!files.set(prefix + id, text),
    getKey: (id: string) => w.keys.get(id) ?? null,
    seal: encryptPayload,
    open: decryptPayload,
  });
  const make = () =>
    createAgentAccess({
      supported: true,
      currentAccount: () => w.account,
      gate: { contentAllowed: () => w.unlocked && w.account !== null },
      featureAllowed: () => w.allowed,
      pinIsSet: () => w.pin,
      verifyPin: (pin: unknown) => (pin === '1234' ? { ok: true } : { ok: false, error: 'Incorrect PIN.' }),
      store: createAccessStore(sealed('access-')),
      activity: createActivityLog({ ...sealed('log-'), setAside: (id: string) => files.delete('log-' + id), now: () => new Date(w.time) }),
      words: {
        put: (id: string, key: string, words: unknown) => w.writes && !!w.words.set(`${id}|${key}`, words),
        get: (id: string, key: string) => w.words.get(`${id}|${key}`) ?? null,
        remove: (id: string, key: string) => w.words.delete(`${id}|${key}`),
        prune: () => {},
      },
      keepNoteVersion: (id: string, note: unknown, after: unknown) => (w.versions.push([id, note, after]), w.historyOk),
      relay: {
        ask: async (body: unknown, options?: { onLate?: (o: any) => void }) => {
          w.relayed.push(body);
          w.late = options?.onLate ?? null;
          return typeof w.reply === 'function' ? w.reply(body) : w.reply;
        },
        failAll: () => {},
      },
      channel: {
        start: async () => ((w.listening = true), { ok: true }),
        stop: () => (w.listening = false),
        disconnect: (id: string) => w.dropped.push(id),
        connectedClients: () => [],
      },
      clientFiles: { write: (c: { id: string }) => (w.clientFiles.add(c.id), c.id), remove: (id: string) => w.clientFiles.delete(id) },
      showQuestion: async (q: { title: string; detail: string }, signal: AbortSignal) => {
        w.asked.push(q);
        const next = w.answers.length ? w.answers.shift()! : true;
        return Promise.race([next, new Promise<null>((r) => signal.addEventListener('abort', () => r(null)))]);
      },
      onRestamped: (from: string[], to: string) => w.restamped.push([from, to]),
      now: () => w.time,
      patienceMs: 40,
      ...options,
    });
  w.access = make();
  return { w, restart: async () => { w.access = make(); await w.access.refresh(); } };
}

describe('agent access', () => {
  let w: ReturnType<typeof setup>['w'];
  let restart: () => Promise<void>;
  beforeEach(async () => {
    ({ w, restart } = setup());
    await w.access.refresh();
  });
  afterEach(() => vi.useRealTimers());

  const read = { tool: 'read', id: 'r1' };
  async function turnOn(kind = 'claude-code') {
    expect((await w.access.setEnabled({ enabled: true, pin: '1234' })).ok).toBe(true);
    expect((await w.access.setGrants({ grants: GRANTS, pin: '1234' })).ok).toBe(true);
    const added: Result = await w.access.connect({ kind, pin: '1234' });
    expect(added.ok).toBe(true);
    return { id: added.clientId!, session: w.access.openSession(added.clientId) };
  }
  /** An agent connected by a version that asked at each session. */
  async function turnOnBefore() {
    const { id } = await turnOn();
    const saved = JSON.parse(decryptPayload(w.files.get('access-a')!, KEY)!);
    expect(saved.clients[0].allowed).toBe(true);
    delete saved.clients[0].allowed;
    w.files.set('access-a', encryptPayload(JSON.stringify(saved), KEY));
    await restart();
    return { id, session: w.access.openSession(id) };
  }
  const log = () => w.access.activity().rows as { outcome: string; action: string; records: number }[];

  it('keeps a client of a kind only a later version knows, and lets it in nowhere', () => {
    const files = new Map<string, string>();
    const store = createAccessStore({
      readText: (id: string) => files.get(id) ?? null,
      writeText: (id: string, text: string) => !!files.set(id, text),
      getKey: () => KEY,
      seal: encryptPayload,
      open: decryptPayload,
    });
    const known = { id: 'codex-1', kind: 'codex', secret: randomBytes(32).toString('base64'), createdAt: 'x' };
    const later = { id: 'claude-app-1', kind: 'claude-app', secret: 's', createdAt: 'x', extra: 1 };
    store.save('a', { enabled: true, stamp: 's', grants: GRANTS, clients: [known, later] });
    const { state } = store.load('a');
    expect(state.clients).toEqual([known]);
    store.save('a', { ...state, clients: [] });
    expect(JSON.parse(decryptPayload(files.get('a')!, KEY)!).clients).toEqual([later]);
    // Anything else out of shape is still not guessed at.
    store.save('a', { ...state, clients: [{ ...known, secret: 'short' }] });
    expect(store.load('a').status).toBe('unreadable');
  });

  it('asks nothing once an agent was connected with the PIN: not in a new session, after a lock, a day or a restart', async () => {
    expect(w.listening).toBe(false);
    const { id, session } = await turnOn();
    expect(w.listening).toBe(true);
    expect((await w.access.handle(session, read)).ok).toBe(true);
    w.unlocked = false;
    await w.access.refresh();
    expect((await w.access.handle(session, read)).error).toBe('locked');
    w.unlocked = true;
    w.time += 2 * CONSENT_MS;
    await w.access.refresh();
    expect((await w.access.handle(w.access.openSession(id), read)).ok).toBe(true);
    await restart();
    const again = w.access.openSession(id);
    expect((await w.access.handle(again, read)).ok).toBe(true);
    expect(w.asked).toEqual([]);
    await w.access.revoke({ clientId: id });
    expect((await w.access.handle(again, read)).error).toBe('off');
  });

  it('asks an agent connected before that once, and keeps the yes with it', async () => {
    const { id, session } = await turnOnBefore();
    expect(await w.access.handle(session, read)).toEqual({ ok: true, result: { text: 'x' } });
    expect(w.asked).toHaveLength(1);
    expect(w.asked[0].detail).toContain('1 note list and 1 task list');
    expect(w.relayed[0]).toMatchObject({ request: read, grants: GRANTS, stamp: w.access.status().stamp });
    expect(log()).toMatchObject([{ outcome: 'answered', action: 'read', records: 1 }]);
    await restart();
    await w.access.handle(w.access.openSession(id), read);
    expect(w.asked).toHaveLength(1);
  });

  it('a yes that cannot be saved holds for the session only', async () => {
    const { id, session } = await turnOnBefore();
    // The record of what was read has to be on disk, so only the settings file refuses.
    const { set } = w.files;
    w.files.set = function (key, value) {
      return key.startsWith('access-') ? (undefined as never) : set.call(this, key, value);
    };
    await w.access.handle(session, read);
    w.files.set = set;
    await w.access.handle(session, read);
    expect(w.asked).toHaveLength(1);
    await restart();
    await w.access.handle(w.access.openSession(id), read);
    expect(w.asked).toHaveLength(2);
  });

  it('lets connected assistants open Cadence, never a paused one or the command, and knows nothing before the first unlock', async () => {
    const may = () => w.access.mayOpenCadence();
    expect(may()).toEqual([]);
    const { id } = await turnOn();
    const codex = await turnOn('codex');
    await turnOn('cli');
    expect(may()).toEqual([id, codex.id]);
    w.unlocked = false;
    await w.access.refresh();
    expect(may()).toEqual([id, codex.id]);

    await restart();
    expect(may()).toBeNull();
    w.pin = false;
    expect(may()).toEqual([]);
    w.pin = true;
    w.allowed = false;
    expect(may()).toEqual([]);
    w.allowed = true;
    w.unlocked = true;
    await w.access.refresh();
    expect(may()).toEqual([id, codex.id]);

    w.access.setPaused(true);
    expect(may()).toEqual([]);
    w.access.setPaused(false);
    await w.access.revoke({ clientId: id });
    expect(may()).toEqual([codex.id]);
    // Signed out, and another account signed in but not unlocked: nothing of the first one stays.
    w.account = 'b';
    w.unlocked = false;
    await w.access.refresh();
    expect(may()).toEqual([]);
    w.account = null;
    await w.access.refresh();
    expect(may()).toEqual([]);
  });

  it('needs the right PIN to turn on, open lists or connect, and none to close', async () => {
    expect(await w.access.setEnabled({ enabled: true })).toMatchObject({ ok: false, needsPin: true });
    expect(await w.access.setEnabled({ enabled: true, pin: '0' })).toMatchObject({ ok: false, error: 'Incorrect PIN.' });
    const { id } = await turnOn();
    expect(await w.access.connect({ kind: 'codex' })).toMatchObject({ ok: false, needsPin: true });
    for (const grants of [
      { ...GRANTS, noteLists: ['n', 'm'] },
      { ...GRANTS, taskLists: ['t', 'u'] },
      { ...GRANTS, unlistedNotes: true },
      { ...GRANTS, write: { noteLists: ['n'], unlistedNotes: false, taskLists: [] } },
      { ...GRANTS, write: { noteLists: [], unlistedNotes: false, taskLists: ['t'] } },
    ]) {
      expect(await w.access.setGrants({ grants })).toMatchObject({ ok: false, needsPin: true });
    }
    expect((await w.access.setGrants({ grants: { ...GRANTS, hiddenNotes: ['x'], hiddenTasks: ['y'] } })).ok).toBe(true);
    expect(await w.access.setGrants({ grants: GRANTS })).toMatchObject({ ok: false, needsPin: true });
    expect((await w.access.setGrants({ grants: { ...GRANTS, noteLists: [], hiddenNotes: ['x'], hiddenTasks: ['y'] } })).ok).toBe(true);
    expect((await w.access.revoke({ clientId: id })).ok).toBe(true);
    expect((await w.access.setEnabled({ enabled: false })).ok).toBe(true);
  });

  it('one PIN turns it on, opens the chosen lists and lets the agent in; anything wrong changes nothing', async () => {
    const wizard = { kind: 'codex', grants: GRANTS, entryName: 'cadence' };
    expect(await w.access.connect({ kind: 'codex', pin: '1234' })).toMatchObject({ ok: false });
    expect(await w.access.connect(wizard)).toMatchObject({ ok: false, needsPin: true });
    expect(await w.access.connect({ ...wizard, pin: '0' })).toMatchObject({ ok: false, error: 'Incorrect PIN.' });
    expect(await w.access.connect({ ...wizard, pin: '1234', grants: { noteLists: 'n' } })).toMatchObject({ ok: false });
    w.writes = false;
    expect(await w.access.connect({ ...wizard, pin: '1234' })).toMatchObject({ ok: false });
    w.writes = true;
    expect(w.access.status()).toMatchObject({ enabled: false, clients: [] });
    expect(w.clientFiles.size).toBe(0);
    const { clientId } = await w.access.connect({ ...wizard, pin: '1234' });
    expect(w.access.status()).toMatchObject({ enabled: true, grants: GRANTS, clients: [{ entry: 'pending', entryName: 'cadence' }] });
    await restart();
    await w.access.entryAdded(clientId, 'cadence-notes');
    expect(w.access.status().clients).toMatchObject([{ id: clientId, entry: 'added', entryName: 'cadence-notes' }]);
    await w.access.entryAdded(clientId);
    expect(w.access.status().clients).toMatchObject([{ id: clientId, entry: null, entryName: null }]);
    expect(await w.access.entryAdded('gone', 'cadence')).toMatchObject({ ok: false });
  });

  it('a pause made outside the settings screen gets its own stamp, so an older file cannot undo it', async () => {
    await turnOn();
    const older = new Map(w.files);
    const from = w.access.status().stamp;
    w.access.setPaused(true);
    const to = w.access.status().stamp;
    expect(to).not.toBe(from);
    expect(w.restamped).toEqual([[[from], to]]);
    w.access.setPaused(true);
    expect(w.restamped).toHaveLength(1);
    // The window was not there: it is told again, with every stamp it may still hold.
    w.access.setPaused(false);
    const last = w.access.status().stamp;
    w.access.tellRestamped();
    expect(w.restamped.at(-1)).toEqual([[from, to], last]);
    await w.access.setGrants({ grants: GRANTS });
    w.access.tellRestamped();
    expect(w.restamped).toHaveLength(3);
    w.files.set('access-a', older.get('access-a')!);
    await restart();
    expect(w.access.status()).toMatchObject({ paused: false, stamp: from });
    w.writes = false;
    w.access.setPaused(true);
    // Not on disk: the workspace moves on, so the file from before does not match after a restart.
    const unsaved = w.access.status();
    expect(unsaved.paused).toBe(true);
    expect(unsaved.stamp).not.toBe(from);
    expect(w.restamped.at(-1)).toEqual([[from], unsaved.stamp]);
    await restart();
    expect(w.access.status()).toMatchObject({ paused: false, stamp: from });
  });

  it('refuses malformed lists whole', async () => {
    await turnOn();
    for (const grants of [null, {}, { ...GRANTS, hiddenNotes: undefined }, { ...GRANTS, noteLists: [1] }, { ...GRANTS, unlistedNotes: 'yes' }]) {
      expect((await w.access.setGrants({ grants, pin: '1234' })).ok).toBe(false);
    }
    expect(w.access.status().grants).toEqual(GRANTS);
  });

  it('gives nothing while locked, without a PIN, against the policy, or signed out', async () => {
    const { session } = await turnOn();
    await w.access.handle(session, read);
    const sent = w.relayed.length;
    const expectClosed = async (error: string) => {
      expect(await w.access.handle(session, read)).toEqual({ ok: false, error });
      expect(w.relayed).toHaveLength(sent);
    };
    w.unlocked = false;
    await w.access.refresh();
    await expectClosed('locked');
    w.unlocked = true;
    w.pin = false;
    await expectClosed('pin_missing');
    await w.access.refresh();
    expect(w.listening).toBe(false);
    w.pin = true;
    w.allowed = false;
    await expectClosed('off');
    w.allowed = true;
    w.account = null;
    await expectClosed('off');
  });

  it('a no is final for that request, and a second one pauses the client until resumed, restarts included', async () => {
    const { id, session } = await turnOnBefore();
    w.answers = [false, false];
    expect(await w.access.handle(session, read)).toEqual({ ok: false, error: 'denied' });
    expect(await w.access.handle(session, read)).toEqual({ ok: false, error: 'denied' });
    expect(await w.access.handle(session, read)).toEqual({ ok: false, error: 'client_paused' });
    expect(w.access.mayOpenCadence()).toEqual([]);
    expect(w.relayed).toHaveLength(0);
    expect(log().map((r) => r.outcome)).toEqual(['denied', 'denied']);
    await restart();
    const again = w.access.openSession(id);
    expect(await w.access.handle(again, read)).toEqual({ ok: false, error: 'client_paused' });
    expect((await w.access.resumeClient({ clientId: id })).ok).toBe(true);
    expect((await w.access.handle(again, read)).ok).toBe(true);
  });

  it('one question serves requests made at once, and counts one no', async () => {
    const { session } = await turnOnBefore();
    w.answers = [false];
    const outcomes = await Promise.all([1, 2, 3].map(() => w.access.handle(session, read)));
    expect(outcomes.every((o) => o.error === 'denied')).toBe(true);
    expect(w.asked).toHaveLength(1);
    expect((await w.access.handle(session, read)).ok).toBe(true);
  });

  it('does not keep an AI client waiting for the answer; a later yes still counts', async () => {
    const { session } = await turnOnBefore();
    let say!: (v: boolean) => void;
    w.answers = [new Promise((r) => (say = r))];
    expect(await w.access.handle(session, read)).toEqual({ ok: false, error: 'waiting' });
    say(true);
    await vi.waitFor(async () => expect((await w.access.handle(session, read)).ok).toBe(true));
    expect(w.asked).toHaveLength(1);
  });

  it('takes the question down on lock, and that is no answer', async () => {
    const { session } = await turnOnBefore();
    w.answers = [new Promise(() => {})];
    const pending = w.access.handle(session, read, { command: 'today' });
    await vi.waitFor(() => expect(w.asked).toHaveLength(1));
    w.unlocked = false;
    await w.access.refresh();
    expect(await pending).toEqual({ ok: false, error: 'locked' });
    expect(log()).toEqual([]);
  });

  it.each([
    ['locks', () => (w.unlocked = false), 'locked'],
    ['switches account', () => (w.account = 'b'), 'off'],
    ['loses its PIN', () => (w.pin = false), 'pin_missing'],
    ['stops saving the record', () => (w.writes = false), 'log_failed'],
  ])('drops an answer when the app %s before it leaves', async (_name, event, error) => {
    const { session } = await turnOn();
    w.reply = () => (event(), { ok: true, answer: { result: { text: 'secret' }, recordIds: ['r1'], hidden: 0 } });
    expect(await w.access.handle(session, read)).toEqual({ ok: false, error });
  });

  it('drops an answer made before a list was closed', async () => {
    const { session } = await turnOn();
    w.reply = async () => {
      await w.access.setGrants({ grants: { ...GRANTS, noteLists: [] } });
      return { ok: true, answer: { result: { text: 'secret' }, recordIds: ['r1'], hidden: 0 } };
    };
    expect(await w.access.handle(session, read)).toEqual({ ok: false, error: 'not_ready' });
  });

  it('stops a client that reads a lot, requests sent at once included', async () => {
    const { session } = await turnOn();
    let n = 0;
    w.reply = () => ({ ok: true, answer: { result: {}, recordIds: [`id${(n += 1)}`], hidden: 0 } });
    w.answers = [false];
    const outcomes: Result[] = [];
    for (let left = BRAKE_RECORDS + 10; left > 0; left -= MAX_REQUESTS_PER_MINUTE) {
      const now = Math.min(left, MAX_REQUESTS_PER_MINUTE);
      outcomes.push(...(await Promise.all(Array.from({ length: now }, () => w.access.handle(session, read)))));
      w.time += 60_000;
    }
    expect(outcomes.filter((o) => o.ok)).toHaveLength(BRAKE_RECORDS);
    expect(w.asked[0].title).toContain('keep reading');
    w.answers = [true];
    expect((await w.access.handle(session, read)).ok).toBe(true);
    expect((await w.access.handle(session, read)).ok).toBe(true);
    expect(w.asked).toHaveLength(2);
    // Another connection of the same client is under the same brake, and the yes covers it for an hour.
    expect((await w.access.handle(w.access.openSession(session.clientId), read)).ok).toBe(true);
    w.time += BRAKE_YES_MS;
    expect((await w.access.handle(session, read)).ok).toBe(true);
    expect(w.asked).toHaveLength(2);
  });

  it('counts every label a change makes as a change of its own', async () => {
    const { session } = await turnOn();
    await w.access.setGrants({ grants: { ...GRANTS, write: { noteLists: [], unlistedNotes: false, taskLists: ['t'] } }, pin: '1234' });
    const created = Array.from({ length: 10 }, (_x, i) => `label${i}`);
    w.reply = { ok: true, answer: { result: {}, recordIds: ['t1'], hidden: 0 }, undo: { kind: 'labels', id: 't1', added: created, removed: [], created } };
    w.answers = [false];
    let made = 0;
    while (made < BRAKE_CHANGES && (await w.access.handle(session, { tool: 'set_labels', id: 't1', add: created })).ok) made += 1;
    // Eleven each: the fifth goes past the limit, and the sixth is asked about.
    expect(made).toBe(Math.ceil(BRAKE_CHANGES / 11));
    expect(w.asked).toHaveLength(1);
  });

  it('a command asks every time, except in a terminal with a session', async () => {
    const { id } = await turnOn('cli');
    const run = (terminalToken?: string) => w.access.handle(w.access.openSession(id), read, { command: 'read', terminalToken });
    await run();
    await run();
    expect(w.asked.map((q) => q.title)).toEqual(['Run “cadence read”?', 'Run “cadence read”?']);
    const started = await w.access.startTerminal(w.access.openSession(id));
    expect(started).toMatchObject({ ok: true, token: expect.stringMatching(/^[\w-]{32}$/) });
    expect(w.asked).toHaveLength(3);
    await run(started.token);
    expect(w.asked).toHaveLength(3);
    await run('guessed');
    expect(w.asked).toHaveLength(4);
    w.time += TERMINAL_MS;
    await run(started.token);
    expect(w.asked).toHaveLength(5);
  });

  it('a lock ends a terminal session', async () => {
    const { id } = await turnOn('cli');
    const { token } = await w.access.startTerminal(w.access.openSession(id));
    w.unlocked = false;
    await w.access.refresh();
    w.unlocked = true;
    await w.access.refresh();
    w.answers = [false];
    expect(await w.access.handle(w.access.openSession(id), read, { command: 'read', terminalToken: token })).toEqual({ ok: false, error: 'denied' });
  });

  it('every change gets a new stamp, so an older settings file never matches again', async () => {
    const { id } = await turnOn();
    const older = w.files.get('access-a')!;
    const oldStamp = w.access.status().stamp;
    await w.access.setGrants({ grants: { ...GRANTS, noteLists: [] } });
    const closed = w.access.status().stamp;
    await w.access.revoke({ clientId: id });
    expect(new Set([oldStamp, closed, w.access.status().stamp]).size).toBe(3);
    w.files.set('access-a', older);
    await restart();
    await w.access.handle(w.access.openSession(id), read);
    // The main window compares this with the workspace's stamp and refuses.
    expect(w.relayed.at(-1).stamp).toBe(oldStamp);
  });

  it('a settings file that is tampered with, foreign or from another account closes access', async () => {
    const { id } = await turnOn();
    const good = w.files.get('access-a')!;
    const other = JSON.parse(decryptPayload(good, KEY));
    const cases = [
      'not json',
      good.replace(/"ct":"../, '"ct":"AA'),
      encryptPayload(JSON.stringify(other), randomBytes(32)),
      encryptPayload(JSON.stringify({ ...other, account: 'b' }), KEY),
      encryptPayload(JSON.stringify({ ...other, purpose: 'cadence-agent-activity' }), KEY),
      encryptPayload(JSON.stringify({ ...other, grants: { ...GRANTS, hiddenTasks: null } }), KEY),
      encryptPayload(JSON.stringify({ ...other, clients: [{ ...other.clients[0], secret: 'short' }] }), KEY),
      JSON.stringify(other),
    ];
    for (const text of cases) {
      w.files.set('access-a', text);
      await restart();
      expect(w.access.status()).toMatchObject({ enabled: false, unreadable: true, clients: [] });
      expect(w.listening).toBe(false);
      expect(w.access.clientSecret(id)).toBeNull();
      expect(await w.access.handle(w.access.openSession(id), read)).toEqual({ ok: false, error: 'off' });
    }
  });

  it('revoking and turning off end the client at once, even when the disk refuses', async () => {
    const { id, session } = await turnOn();
    w.writes = false;
    expect((await w.access.revoke({ clientId: id })).ok).toBe(false);
    expect(w.dropped).toContain(id);
    expect(w.clientFiles.size).toBe(0);
    expect(w.access.clientSecret(id)).toBeNull();
    expect((await w.access.handle(session, read)).error).toBe('off');
    const { stamp } = w.access.status();
    expect(w.restamped.at(-1)![1]).toBe(stamp);
    await restart();
    // The file still has the agent, under a stamp the workspace has left behind.
    expect(w.access.status()).toMatchObject({ clients: [{ id }] });
    expect(w.access.status().stamp).not.toBe(stamp);
    expect((await w.access.setEnabled({ enabled: false })).ok).toBe(false);
    expect(w.listening).toBe(false);
    expect(w.access.isOn()).toBe(false);
  });

  it('keeps nothing of a client that could not be saved', async () => {
    await turnOn();
    const before = w.clientFiles.size;
    w.writes = false;
    expect((await w.access.connect({ kind: 'codex', pin: '1234' })).ok).toBe(false);
    expect(w.clientFiles.size).toBe(before);
    expect(w.access.status().clients).toHaveLength(1);
  });

  it('another account sees nothing of this one', async () => {
    const { id } = await turnOn();
    w.account = 'b';
    await w.access.refresh();
    expect(w.access.status()).toMatchObject({ enabled: false, clients: [], grants: null });
    expect(w.access.clientSecret(id)).toBeNull();
    expect(w.access.activity().rows).toEqual([]);
    expect(w.listening).toBe(false);
  });

  it('an account without a data key cannot turn it on, and gets it once the key is there', async () => {
    w.keys.delete('b');
    w.account = 'b';
    await w.access.refresh();
    expect(w.access.status().noKey).toBe(true);
    expect((await w.access.setEnabled({ enabled: true, pin: '1234' })).ok).toBe(false);
    expect(w.files.has('access-b')).toBe(false);
    w.keys.set('b', randomBytes(32));
    await w.access.refresh();
    expect((await w.access.setEnabled({ enabled: true, pin: '1234' })).ok).toBe(true);
  });

  it('settings cannot change while locked', async () => {
    const { id } = await turnOn();
    w.unlocked = false;
    for (const call of [
      w.access.setEnabled({ enabled: false }),
      w.access.setGrants({ grants: GRANTS, pin: '1234' }),
      w.access.connect({ kind: 'codex', pin: '1234' }),
      w.access.revoke({ clientId: id }),
      w.access.resumeClient({ clientId: id }),
    ]) {
      expect((await call).ok).toBe(false);
    }
    expect(w.access.activity().rows).toEqual([]);
  });

  it('pausing stops every answer until the user resumes', async () => {
    const { session } = await turnOn();
    await w.access.handle(session, read);
    w.access.setPaused(true);
    expect((await w.access.handle(session, read)).error).toBe('paused');
    w.access.setPaused(false);
    expect((await w.access.handle(session, read)).ok).toBe(true);
    expect(w.asked).toHaveLength(0);
  });

  describe('changes', () => {
    const WRITE = { ...GRANTS, write: { noteLists: [], unlistedNotes: false, taskLists: ['t'] } };
    const add = { tool: 'add_task', title: 'zebrafish', listId: 't' };
    const undo = { kind: 'added_task', id: 'new', updatedAt: 'x' };
    const made = { ok: true, answer: { result: { task: { id: 'new' } }, recordIds: ['new'], hidden: 0 }, undo };
    async function turnOnWriting() {
      const on = await turnOn();
      expect((await w.access.setGrants({ grants: WRITE, pin: '1234' })).ok).toBe(true);
      w.reply = made;
      return on;
    }

    it('knows the same ones as the main window', () => {
      expect(WRITES).toEqual(AGENT_WRITES);
    });

    it('go to the window only when a list is open for writing, and never from the command', async () => {
      const { session } = await turnOn();
      expect(await w.access.handle(session, add)).toEqual({ ok: false, error: 'read_only' });
      expect((await w.access.setGrants({ grants: WRITE, pin: '1234' })).ok).toBe(true);
      const cli = await w.access.connect({ kind: 'cli', pin: '1234' });
      expect(await w.access.handle(w.access.openSession(cli.clientId), add, { command: 'add' })).toEqual({ ok: false, error: 'read_only' });
      expect(w.relayed).toEqual([]);
      expect(log()).toEqual([]);
    });

    it('have a line before they are made, completed with how to undo them, without words', async () => {
      const { session } = await turnOnWriting();
      let before: unknown;
      w.reply = () => ((before = log()), made);
      expect(await w.access.handle(session, add)).toEqual({ ok: true, result: { task: { id: 'new' } } });
      expect(before).toMatchObject([{ action: 'add_task', outcome: 'started', ids: [w.relayed[0].newId], key: expect.any(String) }]);
      expect(log()).toMatchObject([{ outcome: 'answered', ids: ['new'], undo }]);
      await w.access.handle(session, add);
      expect(log()).toHaveLength(2);
      expect(decryptPayload(w.files.get('log-a')!, KEY)).not.toContain('zebrafish');
      const { key } = w.access.activity().rows[0];
      expect(w.access.undone({ key })).toEqual({ ok: true });
      await restart();
      expect(log()).toMatchObject([{ undone: true, undo }, { outcome: 'answered' }]);
      expect(log()[0]).not.toHaveProperty('undoneStep');
      expect(w.access.undone({ key, step: { from: 'a', to: 'b', title: 'words' } }).ok).toBe(true);
      expect(log()[0]).toMatchObject({ undoneStep: { from: 'a', to: 'b' } });
      expect(JSON.stringify(log())).not.toContain('words');
      expect(w.access.undone({ key: 'nope' }).ok).toBe(false);
      w.unlocked = false;
      expect(w.access.undone({ key }).ok).toBe(false);
    });

    it('are not made when the record cannot be written', async () => {
      const { session } = await turnOnWriting();
      w.writes = false;
      expect(await w.access.handle(session, add)).toEqual({ ok: false, error: 'log_failed' });
      expect(w.relayed).toEqual([]);
    });

    it('that the window refuses say so', async () => {
      const { session } = await turnOnWriting();
      w.reply = { ok: false, error: 'task_closed' };
      expect(await w.access.handle(session, { tool: 'plan', id: 't1', box: 'schedule' })).toEqual({ ok: false, error: 'task_closed' });
      expect(log()).toMatchObject([{ outcome: 'refused', ids: ['t1'] }]);
      await w.access.handle(session, add);
      expect(log()).toMatchObject([{ outcome: 'refused', ids: [], records: 0 }, {}]);
    });

    it('answered too late end up right in the record', async () => {
      const { session } = await turnOnWriting();
      w.reply = { ok: false, error: 'unconfirmed' };
      expect(await w.access.handle(session, add)).toEqual({ ok: false, error: 'unconfirmed' });
      expect(log()).toMatchObject([{ outcome: 'unconfirmed' }]);
      w.late!(made);
      expect(log()).toMatchObject([{ outcome: 'answered', undo }]);
      // The other order, as after a switch of accounts.
      w.reply = () => (w.late!(made), { ok: false, error: 'unconfirmed' });
      await w.access.handle(session, add);
      expect(log()).toMatchObject([{ outcome: 'answered', undo }, {}]);
    });

    it.each([
      ['locks', async () => void (w.unlocked = false)],
      ['is paused', async () => void w.access.setPaused(true)],
      ['closes the list', async () => void (await w.access.setGrants({ grants: GRANTS }))],
    ])('made while the app %s are recorded, and the agent learns nothing', async (_name, event) => {
      const { session } = await turnOnWriting();
      w.reply = async () => (await event(), made);
      expect(await w.access.handle(session, add)).toEqual({ ok: false, error: 'unconfirmed' });
      w.unlocked = true;
      expect(log()).toMatchObject([{ outcome: 'answered', undo }]);
    });

    it('keep the words a change replaces only while it is on its way, and drop them after an undo or a refusal', async () => {
      const { session } = await turnOnWriting();
      const words = { title: { before: 'Old', after: 'New' } };
      let kept: Result | null = null;
      w.reply = (body: { key: string }) => ((kept = w.access.keepWords({ key: body.key, words })), made);
      expect((await w.access.handle(session, { tool: 'edit_task', id: 't1', updatedAt: 'x', title: 'New' })).ok).toBe(true);
      expect(kept).toEqual({ ok: true });
      const { key } = w.access.activity().rows[0];
      expect(w.relayed[0].key).toBe(key);
      expect(w.access.undoWords({ key })).toEqual({ ok: true, words });
      // Once nobody waits for it, words are not kept: the window then does not make the change.
      expect(w.access.keepWords({ key, words }).ok).toBe(false);
      expect(w.access.keepWords({ key: 'made-up', words }).ok).toBe(false);
      expect(w.access.undone({ key }).ok).toBe(true);
      expect(w.access.undoWords({ key }).ok).toBe(false);

      w.reply = (body: { key: string }) => (w.access.keepWords({ key: body.key, words }), { ok: false, error: 'changed_since' });
      expect(await w.access.handle(session, { tool: 'edit_task', id: 't1', updatedAt: 'x', title: 'New' })).toEqual({ ok: false, error: 'changed_since' });
      expect(w.words.size).toBe(0);
      w.unlocked = false;
      expect(w.access.undoWords({ key }).ok).toBe(false);
    });

    describe('of notes that are there already', () => {
      const EDIT = { ...GRANTS, write: { noteLists: [], unlistedNotes: false, taskLists: [], editNoteLists: ['n'] } };
      const AT = '2026-12-20T09:00:00.000Z';
      const LATER = '2026-12-20T09:05:00.000Z';
      const body = { body: 'old text', bodyFormat: 'markdown', bodyPlainText: 'old text' };
      const words = { title: { before: 'Old', after: 'New' }, details: { before: body, after: { body: 'new text' } } };
      const edit = { tool: 'edit_note', id: 'note-one', updatedAt: AT, title: 'New' };
      const done = { ok: true, answer: { result: {}, recordIds: ['note-one'], hidden: 0 }, undo: { kind: 'edit_note', id: 'note-one', step: { from: AT, to: LATER } } };

      it('need the PIN once, apart from adding notes, and none to be stopped; then nothing asks again', async () => {
        const { session } = await turnOn();
        const adding = { ...GRANTS, write: { noteLists: ['n'], unlistedNotes: false, taskLists: ['t'] } };
        expect((await w.access.setGrants({ grants: adding, pin: '1234' })).ok).toBe(true);
        const both = { ...adding, write: { ...adding.write, editNoteLists: ['n'] } };
        expect(await w.access.setGrants({ grants: both })).toMatchObject({ ok: false, needsPin: true });
        expect((await w.access.setGrants({ grants: both, pin: '1234' })).ok).toBe(true);
        w.reply = (b: { key: string }) => (w.access.keepWords({ key: b.key, words }), done);
        await restart();
        const again = w.access.openSession(session.clientId);
        for (let i = 0; i < 3; i += 1) expect((await w.access.handle(again, edit)).ok).toBe(true);
        expect(w.asked).toEqual([]);
        expect((await w.access.setGrants({ grants: adding })).ok).toBe(true);
        expect(w.access.status().grants.write.editNoteLists).toBeUndefined();
        const loose = { ...GRANTS, unlistedNotes: true };
        expect((await w.access.setGrants({ grants: loose, pin: '1234' })).ok).toBe(true);
        expect(await w.access.setGrants({ grants: { ...loose, write: { noteLists: [], unlistedNotes: false, taskLists: [], editUnlistedNotes: true } } })).toMatchObject({ needsPin: true });
      });

      it('never go wider than the lists open for reading, and close everything when malformed', async () => {
        await turnOn();
        expect((await w.access.setGrants({ grants: { ...EDIT, write: { ...EDIT.write, editNoteLists: ['n', 'closed'], editUnlistedNotes: true } }, pin: '1234' })).ok).toBe(true);
        expect(w.access.status().grants.write).toEqual(EDIT.write);
        expect((await w.access.setGrants({ grants: { ...EDIT, write: { ...EDIT.write, editNoteLists: 'n' } }, pin: '1234' })).ok).toBe(false);
      });

      it('put what the note said into its version history first, of the note the agent asked for', async () => {
        const { session } = await turnOn();
        await w.access.setGrants({ grants: EDIT, pin: '1234' });
        let kept: Result | null = null;
        w.reply = (b: { key: string }) => ((kept = w.access.keepWords({ key: b.key, words })), done);
        expect((await w.access.handle(session, edit)).ok).toBe(true);
        expect(kept).toEqual({ ok: true });
        expect(w.versions).toEqual([['a', { noteId: 'note-one', title: 'Old', ...body }, { title: words.title.after, body: words.details.after.body, bodyFormat: words.details.after.bodyFormat }]]);
        expect(decryptPayload(w.files.get('log-a')!, KEY)).not.toMatch(/Old|old text|new text/);
      });

      it('are not made when the earlier version could not be kept', async () => {
        const { session } = await turnOn();
        await w.access.setGrants({ grants: EDIT, pin: '1234' });
        w.historyOk = false;
        let kept: any = null;
        w.reply = (b: { key: string }) => ((kept = w.access.keepWords({ key: b.key, words })), { ok: false, error: 'no_history' });
        expect(await w.access.handle(session, edit)).toEqual({ ok: false, error: 'no_history' });
        expect(kept).toMatchObject({ ok: false, reason: 'history' });
        expect(w.words.size).toBe(0);
        w.historyOk = true;
        w.reply = (b: { key: string }) => ((kept = w.access.keepWords({ key: b.key, words: { title: words.title } })), done);
        await w.access.handle(session, edit);
        expect(kept.ok).toBe(false);
      });
    });

    describe('lists made by agents', () => {
      const LISTS = { ...WRITE, write: { ...WRITE.write, createTaskLists: true } };
      const list = { tool: 'add_task_list', name: 'Payments' };
      const madeList = (body: { newId: string }) => ({
        ok: true, answer: { result: { list: { id: body.newId } }, recordIds: [body.newId], hidden: 0 }, undo: { kind: 'added_list', id: body.newId },
      });
      const saved = () => JSON.parse(decryptPayload(w.files.get('access-a')!, KEY)!).grants;

      it('need the PIN to be allowed, and none to be stopped', async () => {
        const { session } = await turnOnWriting();
        expect(await w.access.handle(session, list)).toEqual({ ok: false, error: 'cannot_create_lists' });
        expect(w.relayed).toEqual([]);
        expect(await w.access.setGrants({ grants: LISTS })).toMatchObject({ ok: false, needsPin: true });
        expect((await w.access.setGrants({ grants: LISTS, pin: '1234' })).ok).toBe(true);
        expect(saved().write.createTaskLists).toBe(true);
        expect((await w.access.setGrants({ grants: WRITE })).ok).toBe(true);
        expect(saved().write.createTaskLists).toBeUndefined();
      });

      it('are opened to their own id on disk before they are made, under a new stamp', async () => {
        const { session } = await turnOnWriting();
        await w.access.setGrants({ grants: LISTS, pin: '1234' });
        const before = w.access.status().stamp;
        let onDisk: any = null;
        w.reply = (body: any) => ((onDisk = saved()), madeList(body));
        expect(await w.access.handle(session, list)).toMatchObject({ ok: true });
        const { newId, stamp, previousStamp, grants } = w.relayed[0];
        expect(previousStamp).toBe(before);
        expect(stamp).not.toBe(before);
        expect(onDisk.taskLists).toContain(newId);
        expect(onDisk.write).toMatchObject({ taskLists: ['t', newId], madeTaskLists: [newId] });
        expect(grants.write.madeTaskLists).toEqual([newId]);
        expect(w.access.status()).toMatchObject({ stamp, grants: { taskLists: ['t', newId] } });
        expect(w.restamped.at(-1)).toEqual([[before], stamp]);
        // Nothing else opened.
        expect(saved().taskLists).toEqual(['t', newId]);
      });

      it('close their id again when the list was not made', async () => {
        const { session } = await turnOnWriting();
        await w.access.setGrants({ grants: LISTS, pin: '1234' });
        for (const reply of [
          { ok: false, error: 'bad_request' },
          { ok: false, error: 'unconfirmed' },
          { ok: true, answer: { result: { alreadyThere: true, list: { id: 'older' } }, recordIds: ['older'], hidden: 0 } },
        ]) {
          w.reply = reply;
          await w.access.handle(session, list);
          expect(saved().taskLists).toEqual(['t']);
          expect(saved().write.madeTaskLists).toBeUndefined();
        }
      });

      it('are not opened when the settings cannot be saved', async () => {
        const { session } = await turnOnWriting();
        await w.access.setGrants({ grants: LISTS, pin: '1234' });
        // The first line of the record is noted in the settings too.
        await w.access.handle(session, add);
        w.relayed = [];
        const real = w.files.set.bind(w.files);
        w.files.set = (k: string, v: string) => (k === 'access-a' ? (undefined as never) : real(k, v));
        expect(await w.access.handle(session, list)).toEqual({ ok: false, error: 'not_writable' });
        expect(w.relayed).toEqual([]);
        expect(log()[0]).toMatchObject({ action: 'add_task_list', outcome: 'refused' });
      });

      it('can be marked only by main: the window can drop a mark, not add one', async () => {
        const { session } = await turnOnWriting();
        await w.access.setGrants({ grants: LISTS, pin: '1234' });
        w.reply = madeList;
        await w.access.handle(session, list);
        const id = w.relayed[0].newId;
        const forged = { ...LISTS, taskLists: ['t', id], write: { ...LISTS.write, taskLists: ['t', id], madeTaskLists: [id, 't'] } };
        expect((await w.access.setGrants({ grants: forged })).ok).toBe(true);
        expect(saved().write.madeTaskLists).toEqual([id]);
        const dropped = { ...forged, write: { ...forged.write, madeTaskLists: [] } };
        expect((await w.access.setGrants({ grants: dropped })).ok).toBe(true);
        expect(saved().write.madeTaskLists).toBeUndefined();
      });
    });

    it('stop after many in a short time until the user says to go on', async () => {
      const { session } = await turnOnWriting();
      w.answers = [false];
      const outcomes = await Promise.all(Array.from({ length: BRAKE_CHANGES + 1 }, () => w.access.handle(session, add)));
      expect(outcomes.filter((o) => o.ok)).toHaveLength(BRAKE_CHANGES);
      expect(outcomes.at(-1)).toEqual({ ok: false, error: 'denied' });
      expect(w.asked[0]!.title).toContain('keep making changes');
      expect(w.relayed).toHaveLength(BRAKE_CHANGES);
    });

    it('counts every task one change made or moved', async () => {
      const { session } = await turnOnWriting();
      w.reply = { ok: true, answer: { result: {}, recordIds: Array.from({ length: 21 }, (_v, i) => `r${i}`), hidden: 0 }, undo: { kind: 'added_task', id: 'r0', updatedAt: 'a' } };
      w.answers = [false];
      const outcomes = [];
      for (let i = 0; i < 4; i += 1) outcomes.push((await w.access.handle(session, add)).ok);
      expect(outcomes).toEqual([true, true, true, false]);
      expect(w.asked.at(-1)!.title).toContain('keep making changes');
    });
  });

  it('writes no title, text or search word to the record, and nothing readable to disk', async () => {
    const { session } = await turnOn();
    await w.access.handle(session, { tool: 'search', query: 'zebrafish' });
    for (const text of w.files.values()) {
      expect(text).not.toContain('claude');
      expect(decryptPayload(text, KEY)).not.toContain('zebrafish');
    }
    expect(JSON.stringify(w.access.status())).not.toContain('secret');
  });

  it('starts a new record when the old one does not open, and says so', async () => {
    const { session } = await turnOn();
    w.files.set('log-a', 'broken');
    expect((await w.access.handle(session, read)).ok).toBe(true);
    expect(log()).toMatchObject([{ outcome: 'answered' }, { action: 'restarted' }]);
  });

  it('says so when the record was deleted, and after a restart still', async () => {
    const { id, session } = await turnOn();
    expect(log()).toEqual([]);
    await w.access.handle(session, read);
    w.files.delete('log-a');
    await restart();
    expect(log()).toMatchObject([{ action: 'restarted' }]);
    await w.access.handle(w.access.openSession(id), read);
    await restart();
    expect(log()).toMatchObject([{ action: 'read' }, { action: 'restarted' }]);
  });

  it('limits how often a client may ask, whatever connection it uses', async () => {
    ({ w, restart } = setup({ turnMs: 0 }));
    await w.access.refresh();
    const { id, session } = await turnOn();
    const all = await Promise.all(Array.from({ length: REQUEST_RESERVE }, () => w.access.handle(session, read)));
    expect(all.filter((r) => r.ok)).toHaveLength(REQUEST_RESERVE);
    expect(await w.access.handle(w.access.openSession(id), read)).toEqual({ ok: false, error: 'too_many' });
    expect(await w.access.startTerminal(session)).toEqual({ ok: false, error: 'too_many' });
    // The same request over and over is one line.
    expect(log()).toMatchObject([{ action: 'read', times: REQUEST_RESERVE }]);
    // From then on so many a minute, not all of them again.
    w.time += 60_000;
    const later = await Promise.all(Array.from({ length: MAX_REQUESTS_PER_MINUTE + 5 }, () => w.access.handle(session, read)));
    expect(later.filter((r) => r.ok)).toHaveLength(MAX_REQUESTS_PER_MINUTE);
  });

  it('a request over the limit waits its turn, and is refused only when the wait would be long', async () => {
    ({ w, restart } = setup({ turnMs: 3_000 }));
    await w.access.refresh();
    const { id, session } = await turnOn();
    await Promise.all(Array.from({ length: REQUEST_RESERVE }, () => w.access.handle(session, read)));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const done: string[] = [];
      const ask = (name: string, by = session) => w.access.handle(by, read).then((r) => done.push(`${name} ${r.ok ? 'ok' : r.error}`));
      // One second each, whatever chat asks; what ends while it waits gets nothing.
      const other = w.access.openSession(id);
      const all = [ask('a'), ask('b', other), ask('c'), ask('d')];
      await vi.advanceTimersByTimeAsync(0);
      expect(done).toEqual(['d too_many']);
      w.access.closeSession(other);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(done).toEqual(['d too_many', 'a ok']);
      await vi.advanceTimersByTimeAsync(2_000);
      await Promise.all(all);
      expect(done).toEqual(['d too_many', 'a ok', 'b not_ready', 'c ok']);
      // A terminal that is gone when its turn comes is not asked about either.
      w.time += 3_000;
      const asked = w.asked.length;
      const terminal = w.access.openSession(id);
      const token = w.access.startTerminal(terminal);
      w.access.closeSession(terminal);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await token).toEqual({ ok: false, error: 'not_ready' });
      expect(w.asked).toHaveLength(asked);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays paused over a restart, and works again after a resume', async () => {
    const { id } = await turnOn();
    w.access.setPaused(true);
    await restart();
    expect(w.access.isPaused()).toBe(true);
    expect(await w.access.handle(w.access.openSession(id), read)).toEqual({ ok: false, error: 'paused' });
    w.access.setPaused(false);
    await restart();
    expect((await w.access.handle(w.access.openSession(id), read)).ok).toBe(true);
    // Off and on again starts unpaused.
    w.access.setPaused(true);
    await w.access.setEnabled({ enabled: false });
    expect(w.access.status().paused).toBe(false);
  });
});
