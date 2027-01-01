'use strict';

/**
 * Agent access put together for the desktop app: files, the local channel, MCP, the `cadence` command and the
 * settings screen's calls. main.cjs supplies the account, the lock, the PIN and the windows.
 *
 * macOS only for now: the native helper exists for macOS alone.
 */

const nodeFs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { createAccessStore, CLIENT_KINDS } = require('./accessStore.cjs');
const { createActivityLog } = require('./activityLog.cjs');
const { createUndoWords, wordFiles } = require('./undoWords.cjs');
const { createAgentChannel } = require('./channel.cjs');
const { clientFilePath, writeClientFile, writeToolList, removeClientFile } = require('./clientFile.cjs');
const { createAgentAccess } = require('./controller.cjs');
const { createRequestRelay } = require('./requestRelay.cjs');
const { serveCli } = require('./cli.cjs');
const { createClientPace } = require('./lineGate.cjs');
const { connectSteps, createCommandFile } = require('./setup.cjs');
const { t } = require('../i18n/index.cjs');
const { createHelperLink, isTemporaryPlace } = require('./helperLink.cjs');
const { PERMIT_FILENAME, createStartPermit } = require('./openForAgent.cjs');
const { createAgentConnector } = require('./connect/agents.cjs');

/** How long the helper may take to start, reach Cadence and answer: a few seconds at most, unless something hangs. */
const PROBE_MS = 10_000;
/** The clients checked at once by "Refresh connection". More are rare; the first ones show whether the way works. */
const MAX_PROBES = 8;

const accessFile = (dataDir, accountId) => path.join(dataDir, `agent-access-${accountId}.json`);
const activityFile = (dataDir, accountId) => path.join(dataDir, `agent-activity-${accountId}.json`);
const undoDir = (dataDir, accountId) => path.join(dataDir, `agent-undo-${accountId}`);

/** Sealed under the account's data key, so a password change has to carry them along (main.cjs, sidecar re-key). */
function listAgentAccessFiles(dataDir, accountId, fs = nodeFs) {
  return [
    ...[accessFile(dataDir, accountId), activityFile(dataDir, accountId)].filter((f) => fs.existsSync(f)),
    ...wordFiles(undoDir(dataDir, accountId), fs),
  ];
}

/**
 * @param {{
 *   platform: string;
 *   dataDir: () => string;
 *   homeDir: () => string;
 *   helperPath: () => string;
 *   version: () => string;
 *   isPackaged: () => boolean;
 *   opensForAgents?: () => boolean;
 *   appBundle?: () => string | null;
 *   currentAccount: () => string | null;
 *   gate: { contentAllowed: () => boolean };
 *   featureAllowed: () => boolean;
 *   pinIsSet: () => boolean;
 *   verifyPin: (pin: unknown) => { ok: true } | { ok: false; error: string };
 *   getKey: (accountId: string) => Buffer | null;
 *   seal: (plain: string, key: Buffer) => string;
 *   open: (sealed: string, key: Buffer) => string | null;
 *   writeFile: (file: string, bytes: Buffer) => boolean;
 *   keepNoteVersion?: (accountId: string, note: object, after: object) => boolean;
 *   newId: () => string;
 *   sendToMain: (channel: string, payload: unknown) => boolean;
 *   openLink?: (url: string) => Promise<void>;
 *   connector?: ReturnType<typeof createAgentConnector>;
 *   showQuestion: (question: object, signal: AbortSignal) => Promise<boolean | null>;
 *   log?: (message: string) => void;
 *   fs?: typeof nodeFs;
 *   patienceMs?: number;
 *   runHelper?: (args: string[]) => import('child_process').ChildProcess;
 *   probeMs?: number;
 *   startedAt?: () => number;
 * }} deps writeFile replaces a file whole and only says true once it is on disk. runHelper: starts the helper as an
 *   agent would (tests put a stand-in there). startedAt: when this copy started, in ms.
 */
function createDesktopAgentAccess(deps) {
  const fs = deps.fs ?? nodeFs;
  const log = deps.log ?? (() => {});
  const rootDir = () => path.join(deps.dataDir(), 'agent-access');
  const socketPath = () => path.join(rootDir(), 'agent.sock');
  const name = () => (deps.isPackaged() ? 'cadence' : 'cadence-dev');
  const helperExists = () => fs.existsSync(deps.helperPath());
  /** Created on first use, like the channel below. */
  let link = null;
  const getLink = () => (link ??= createHelperLink({ file: path.join(rootDir(), `${name()}-agent`), helperPath: deps.helperPath, fs }));
  let connector = deps.connector ?? null;
  const getConnector = () =>
    (connector ??= createAgentConnector({
      home: deps.homeDir(),
      clientsDir: path.dirname(clientFilePath(rootDir(), 'any')),
      backupDir: path.join(rootDir(), 'backups'),
      // The link, or the helper itself in an entry made by hand from an earlier build's steps.
      ourCommands: () => [getLink().path, deps.helperPath()],
      openLink: deps.openLink ?? (async () => {}),
      fs,
    }));

  const readText = (file) => {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  };
  const sealed = (fileFor) => ({
    readText: (id) => readText(fileFor(deps.dataDir(), id)),
    writeText: (id, text) => deps.writeFile(fileFor(deps.dataDir(), id), Buffer.from(text, 'utf8')),
    getKey: deps.getKey,
    seal: deps.seal,
    open: deps.open,
  });

  const permit = createStartPermit({
    file: () => path.join(rootDir(), PERMIT_FILENAME),
    appBundle: () => (deps.opensForAgents?.() && !isTemporaryPlace(deps.helperPath()) ? (deps.appBundle?.() ?? null) : null),
    version: deps.version,
    fs,
  });
  /** Which assistants may open Cadence while it is closed. Kept up to date with everything that can change it. */
  function keepStartPermit() {
    if (deps.platform !== 'darwin') return;
    try {
      permit.set(access.mayOpenCadence());
    } catch (err) {
      log(`agent access: who may open Cadence could not be written: ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  /** At most one word to the window for many connections at once. */
  let telling = null;
  function tellChanged() {
    keepStartPermit();
    telling ??= setTimeout(() => {
      telling = null;
      deps.sendToMain('agent-access:changed', null);
    }, 100);
    telling.unref?.();
  }

  const relay = createRequestRelay({
    newId: deps.newId,
    currentAccount: deps.currentAccount,
    send: (payload) => deps.sendToMain('agent-access:request', payload),
  });

  /** One for all connections of a client. @type {Map<string, ReturnType<typeof createClientPace>>} */
  const paces = new Map();
  const paceOf = (clientId) => {
    if (!paces.has(clientId)) paces.set(clientId, createClientPace());
    return paces.get(clientId);
  };

  let toolListKept = false;
  /** Once per start, when the folder is there: an update may have brought new tools. */
  function keepToolList() {
    if (toolListKept) return;
    toolListKept = true;
    try {
      writeToolList(rootDir(), require('./tools.cjs').toolList(), fs);
    } catch (err) {
      log(`agent access: the list of tools could not be written: ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  /** Created on first use: the data folder can still move while the app starts. */
  let channel = null;
  const getChannel = () =>
    (channel ??= createAgentChannel({
      socketPath: socketPath(),
      getClientSecret: (id) => access.clientSecret(id),
      onSession: serve,
      log,
    }));

  const access = createAgentAccess({
    supported: deps.platform === 'darwin',
    currentAccount: deps.currentAccount,
    gate: deps.gate,
    featureAllowed: deps.featureAllowed,
    pinIsSet: deps.pinIsSet,
    verifyPin: deps.verifyPin,
    store: createAccessStore(sealed(accessFile)),
    activity: createActivityLog({
      ...sealed(activityFile),
      setAside: (id) => {
        const file = activityFile(deps.dataDir(), id);
        fs.renameSync(file, `${file}.unreadable`);
      },
    }),
    words: createUndoWords({
      dir: (id) => undoDir(deps.dataDir(), id),
      fs,
      writeFile: deps.writeFile,
      getKey: deps.getKey,
      seal: deps.seal,
      open: deps.open,
    }),
    keepNoteVersion: deps.keepNoteVersion,
    relay,
    channel: {
      start: async () => {
        const started = await getChannel().start();
        if (started.ok) keepToolList();
        return started;
      },
      stop: () => channel?.stop(),
      disconnect: (id) => channel?.disconnect(id),
      connectedClients: () => channel?.connectedClients() ?? [],
    },
    clientFiles: {
      write: (c) =>
        writeClientFile(rootDir(), { clientId: c.id, secret: Buffer.from(c.secret, 'base64'), socketPath: socketPath() }, fs),
      remove: (id) => removeClientFile(rootDir(), id, fs),
    },
    showQuestion: deps.showQuestion,
    onChanged: tellChanged,
    onRestamped: (from, to) => deps.sendToMain('agent-access:restamped', { from, to }),
    log,
    patienceMs: deps.patienceMs,
  });

  /**
   * An assistant asked while Cadence was locked, and nobody has unlocked it since: the lock screen and the menu bar say
   * so, in one line. Memory only, and nothing of the question: not who, not what.
   */
  let waiting = false;
  function setWaiting(next) {
    if (waiting === next) return;
    waiting = next;
    deps.sendToMain('agent-access:waiting', next);
  }
  /**
   * Locked since it started, as after an update, Cadence does not listen, so nobody can ask it. The helper then touches
   * this empty file (native/main.swift, `sayWaiting`). Anyone who can write here runs as the user already, and all it does
   * is show the line.
   */
  const waitingFile = () => path.join(rootDir(), 'waiting');
  let watched = null;
  function watchForWaiting(onWaiting = () => {}) {
    if (watched || deps.platform !== 'darwin' || deps.gate.contentAllowed()) return;
    const file = waitingFile();
    const since = deps.startedAt?.() ?? performance.timeOrigin;
    const say = () => {
      if (waiting || deps.gate.contentAllowed()) return;
      setWaiting(true);
      onWaiting();
    };
    watched = file;
    // One look at one file every two seconds, and only until the unlock.
    // Any new time counts from here on, also an earlier one: the clock may be set back meanwhile.
    nodeFs.watchFile(file, { interval: 2000, persistent: false }, (now, before) => {
      if (now.mtimeMs > 0 && now.mtimeMs !== before.mtimeMs) say();
    });
    try {
      if (nodeFs.lstatSync(file).mtimeMs >= since) say();
    } catch {
      /* nobody asked yet */
    }
  }
  function unwatchWaiting() {
    if (!watched) return;
    nodeFs.unwatchFile(watched);
    try {
      nodeFs.rmSync(watched, { force: true });
    } catch {
      /* too old to count the next time */
    }
    watched = null;
  }
  /** Notes a refusal for the lock on the way out, the answer unchanged. */
  const noteLocked = (answer) => {
    if (answer && answer.ok === false && answer.error === 'locked') setWaiting(true);
    return answer;
  };

  const command = () => createCommandFile({ dir: path.join(deps.homeDir(), '.local', 'bin'), name: name(), fs });

  /** A client proved its secret: speak the command's or MCP's language with it. */
  function serve(connection) {
    const { clientId, stream } = connection;
    const session = access.openSession(clientId);
    let underway = 0;
    const counted = async (work) => {
      underway += 1;
      try {
        return await work;
      } finally {
        underway -= 1;
      }
    };
    const handle = (request, options) => counted(access.handle(session, request, options).then(noteLocked));
    connection.isBusy = () => underway > 0;
    stream.on('close', () => access.closeSession(session));
    if (access.clientKind(clientId) === 'cli') {
      serveCli({
        stream,
        app: {
          handle,
          startTerminal: () => counted(access.startTerminal(session)),
          status: () => `Cadence ${deps.version()} is running and ${deps.gate.contentAllowed() ? 'unlocked' : 'locked'}.`,
        },
      });
      return;
    }
    // Loaded only when an agent connects: most launches never need the MCP package.
    const { serveMcp, LET_GO } = require('./mcpSession.cjs');
    const { INSTRUCTIONS, registerTools } = require('./tools.cjs');
    connection.letGo = () => stream.write(LET_GO);
    const served = serveMcp({
      stream,
      pace: paceOf(clientId),
      version: deps.version(),
      instructions: INSTRUCTIONS,
      registerTools: (server) => registerTools(server, (request) => handle(request)),
      onError: (err) => log(`agent access: ${err.message}`),
    });
    connection.isBusy = () => underway > 0 || served.isWaiting();
  }

  function status() {
    const s = access.status();
    const cli = command();
    return {
      ...s,
      helperMissing: s.supported && !helperExists(),
      misplaced: isTemporaryPlace(deps.helperPath()),
      command: { name: name(), installed: cli.whose() === 'ours', path: cli.path },
    };
  }
  const withStatus = (r) => (r.ok ? { ...r, status: status() } : r);

  // ---------- Cadence's entry in an agent's own settings ----------

  /** The change under way; only one at a time touches another program's settings. */
  let working = null;
  const entryNames = () => [name(), `${name()}-notes`];
  const serverOf = (clientId) => ({ command: getLink().path, args: ['mcp', clientFilePath(rootDir(), clientId)] });
  const clientOf = (clientId) => access.status().clients.find((c) => c.id === clientId) ?? null;

  /** Installed agents, found without starting any of them. */
  function agents() {
    return { found: getConnector().found(), automatic: ['claude-code', 'codex', 'cursor'].filter(getConnector().supports) };
  }

  async function connect(request) {
    if (!helperExists()) return { ok: false, error: t('The helper program is missing from this copy of Cadence.') };
    if (request.kind === 'cli') return { ok: false, error: t('Unknown agent.') };
    if (!getLink().refresh()) return { ok: false, error: t('Move Cadence to your Applications folder and open it from there first.') };
    const automatic = getConnector().supports(request.kind);
    return withStatus(await access.connect({ kind: request.kind, pin: request.pin, grants: request.grants, entryName: automatic ? name() : undefined }));
  }

  /** What `addEntry` would add, word for word. */
  function plan({ clientId, entryName = name() } = {}) {
    const c = clientOf(clientId);
    if (!c || !deps.gate.contentAllowed() || !entryNames().includes(entryName) || !getConnector().supports(c.kind)) {
      return { ok: false, error: t('This agent is no longer connected.') };
    }
    const { state, byCadence } = getConnector().entry(c.kind, entryName);
    return { ok: true, entryName, state, byCadence: byCadence === true, otherName: entryNames().find((n) => n !== entryName), ...getConnector().describe(c.kind, entryName, serverOf(clientId)) };
  }

  /** Runs on the user's click, after `plan` was on screen. */
  async function addEntry({ clientId, entryName = name() } = {}) {
    const shown = plan({ clientId, entryName });
    if (!shown.ok) return { ...shown, reason: 'gone' };
    if (working) return { ok: false, error: t('Another change is still running.'), reason: 'busy' };
    if (!getLink().refresh()) return { ok: false, error: t('The helper program could not be linked.'), reason: 'failed' };
    const c = clientOf(clientId);
    const before = getConnector().entry(c.kind, entryName);
    const abort = new AbortController();
    const run = getConnector().add(c.kind, entryName, serverOf(clientId), abort.signal);
    working = { abort, done: run };
    const outcome = await run.finally(() => (working = null));
    if (!outcome.ok) return { ok: false, error: outcome.detail ?? '', reason: outcome.error, status: status() };
    let done = await access.entryAdded(clientId, entryName);
    // The entry had this name before, for a client nothing uses any more.
    if (done.ok && before.state === 'ours' && before.clientId !== clientId && clientOf(before.clientId)) {
      done = await access.revoke({ clientId: before.clientId });
    }
    return done.ok ? { ok: true, status: status() } : { ...done, reason: 'failed', status: status() };
  }

  async function cancelEntry() {
    working?.abort.abort();
    await working?.done.catch(() => {});
    return { ok: true, status: status() };
  }

  /** After the key is gone, so what stays behind reaches nothing. @returns what the user has to delete by hand */
  async function removeEntries(clients) {
    const byHand = [];
    for (const c of clients) {
      if (!getConnector().supports(c.kind)) continue;
      // Every name we use: one accepted late, or whose name an older build dropped, is found too.
      for (const entryName of [...new Set([c.entryName ?? name(), ...entryNames()])]) {
        const done = await getConnector().remove(c.kind, entryName, c.id);
        if (done.ok) continue;
        byHand.push({ agent: c.name, ...done.byHand });
        break;
      }
    }
    return byHand;
  }

  /** The name for an entry the user adds: the one asked for or in use, never one that is somebody else's. */
  function freeName(kind, wanted) {
    if (!getConnector().supports(kind)) return name();
    const names = [...new Set([entryNames().includes(wanted) ? wanted : name(), ...entryNames()])];
    return names.find((n) => getConnector().entry(kind, n).state !== 'taken') ?? names[0];
  }

  function setup({ clientId, entryName } = {}) {
    const kind = access.clientKind(clientId);
    if (!kind || kind === 'cli' || !deps.gate.contentAllowed()) return { ok: false, error: t('This agent is no longer connected.') };
    return {
      ok: true,
      ...connectSteps({
        kind,
        name: freeName(kind, entryName ?? clientOf(clientId)?.entryName),
        helperPath: getLink().path,
        clientFile: clientFilePath(rootDir(), clientId),
        dataDir: deps.dataDir(),
      }),
    };
  }

  /** Connects the `cadence` command and puts its file in place; nothing stays when either part fails. */
  async function installCommand(request = {}) {
    if (!helperExists()) return { ok: false, error: t('The helper program is missing from this copy of Cadence.') };
    if (!getLink().refresh()) return { ok: false, error: t('Move Cadence to your Applications folder and open it from there first.') };
    const cli = command();
    if (cli.whose() === 'other') return { ok: false, error: t('Another program is already at {path}. Nothing was changed.', { path: cli.path }) };
    const old = access.status().clients.filter((c) => c.kind === 'cli');
    const added = await access.connect({ kind: 'cli', pin: request.pin });
    if (!added.ok) return added;
    const written = cli.install(getLink().path, clientFilePath(rootDir(), added.clientId));
    // One command file reaches one client; earlier ones would only be spare keys.
    for (const c of written.ok ? old : [{ id: added.clientId }]) await access.revoke({ clientId: c.id });
    // The caller stores the newest stamp either way.
    return written.ok ? { ok: true, status: status() } : { ...written, status: status() };
  }

  async function revoke(request = {}) {
    await cancelEntry();
    const c = clientOf(request.clientId);
    const done = await access.revoke(request);
    if (c?.kind === 'cli') command().remove();
    if (!done.ok) return done;
    const byHand = c ? await removeEntries([c]) : [];
    return { ...withStatus(done), byHand };
  }

  // ---------- "Refresh connection" in the settings screen ----------

  /** A program the user's shell or agent app set up may change what the helper does: it gets only what it needs. */
  const runHelper =
    deps.runHelper ??
    ((args) =>
      // The link was checked just before; what it leads to is started directly, so nothing can be put in its place meanwhile.
      childProcess.spawn(deps.helperPath(), args, {
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'TMPDIR'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])), PATH: '/usr/bin:/bin' },
      }));

  /**
   * Starts the helper for one client, the way its agent does, and asks what needs no permission and leaves no line in the
   * activity record: the tools over MCP, or `status` for the `cadence` command. Only an answer from this Cadence counts;
   * one the helper gives by itself while Cadence is away does not.
   * @returns {Promise<boolean>}
   */
  function probe(c) {
    const cli = c.kind === 'cli';
    const file = clientFilePath(rootDir(), c.id);
    return new Promise((resolve) => {
      /** @type {import('child_process').ChildProcess} */
      let child;
      try {
        child = runHelper(cli ? ['cli', file, 'status'] : ['mcp', file]);
      } catch {
        resolve(false);
        return;
      }
      let out = '';
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.stdin?.end();
        child.kill();
        resolve(ok);
      };
      // Reached only when the helper or Cadence hangs: the user hears that it did not answer.
      const timer = setTimeout(() => done(false), deps.probeMs ?? PROBE_MS);
      const send = (message) => child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
      child.on('error', () => done(false));
      child.stdin?.on('error', () => {});
      child.on('close', (code) => done(cli && code === 0 && out.startsWith(`Cadence ${deps.version()} is running`)));
      child.stdout?.on('data', (chunk) => {
        out += chunk;
        if (out.length > 4_000_000) return done(false);
        if (cli) return;
        for (let end = out.indexOf('\n'); end !== -1; end = out.indexOf('\n')) {
          let message = null;
          try {
            message = JSON.parse(out.slice(0, end));
          } catch {
            /* not ours to read */
          }
          out = out.slice(end + 1);
          if (message?.id === 1) {
            if (message.result?.serverInfo?.version !== deps.version()) return done(false);
            send({ method: 'notifications/initialized' });
            send({ id: 2, method: 'tools/list', params: {} });
          } else if (message?.id === 2) {
            return done(Array.isArray(message.result?.tools) && message.result.tools.length === require('./tools.cjs').toolList().length);
          }
        }
      });
      if (cli) child.stdin?.end();
      else send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cadence-check', version: deps.version() } } });
    });
  }

  /**
   * Lets go of unused connections, so that their helpers connect anew with their next question, points the link at this
   * copy's helper, listens again if listening had stopped, and checks the whole way with the real helper. It changes no
   * setting, asks for no PIN and cuts no question at work. Presses while one runs share its answer.
   * @returns {Promise<{ ok: boolean; result: 'works' | 'paused' | 'off' | 'locked' | 'helper_missing' | 'misplaced' | 'not_listening' | 'no_answer'; status: ReturnType<typeof status> }>}
   */
  async function checkConnection() {
    const answer = (result) => ({ ok: result === 'works' || result === 'paused', result, status: status() });
    if (!deps.gate.contentAllowed()) return answer('locked');
    if (!access.isOn()) return answer('off');
    if (!helperExists()) return answer('helper_missing');
    if (!getLink().refresh()) return answer('misplaced');
    // Starts listening when it stopped; what listens goes on.
    await access.refresh();
    const s = access.status();
    if (!channel?.isListening()) return answer(s.enabled ? 'not_listening' : 'off');
    channel.releaseUnused();
    const reached = await Promise.all(s.clients.slice(0, MAX_PROBES).map(probe));
    if (!reached.every(Boolean)) return answer('no_answer');
    return answer(s.paused ? 'paused' : 'works');
  }
  let checking = null;
  const refreshConnection = () => (checking ??= checkConnection().finally(() => (checking = null)));

  async function setEnabled(request = {}) {
    const { clients } = access.status();
    if (request.enabled !== true) await cancelEntry();
    const done = await access.setEnabled(request);
    if (request.enabled === true || !done.ok) return withStatus(done);
    if (clients.some((c) => c.kind === 'cli')) command().remove();
    return { ...withStatus(done), byHand: await removeEntries(clients) };
  }

  return {
    refresh: () => {
      if (deps.gate.contentAllowed()) {
        setWaiting(false);
        unwatchWaiting();
      }
      void access
        .refresh()
        .then(() => {
          if (access.isOn()) getLink().refresh();
          // Copies of agents' settings can hold keys: they go after a while, also once agent access is off.
          if (deps.platform === 'darwin') getConnector().pruneBackups();
        })
        .catch(() => log('agent access: refresh failed'));
    },
    relay,
    keepStartPermit,
    /** Once this is the only Cadence: what a crash left behind must not read as one that is too busy to answer. */
    clearLeftovers: () => {
      if (deps.platform !== 'darwin') return;
      try {
        getChannel().clearLeftover();
      } catch {
        /* listening will say what is wrong */
      }
    },
    /** @param {'quit' | 'update' | 'declined'} why declined: opened for an assistant and quit unseen */
    onQuit: (why) => {
      if (deps.platform !== 'darwin') return;
      try {
        permit.closing(why);
      } catch {
        /* then an assistant can open Cadence again a little sooner */
      }
    },
    isOn: access.isOn,
    isPaused: access.isPaused,
    isWaiting: () => waiting,
    watchForWaiting,
    /** Opened for an assistant: it waits for the unlock. */
    markWaiting: () => {
      if (!deps.gate.contentAllowed()) setWaiting(true);
    },
    setPaused: access.setPaused,
    tellRestamped: access.tellRestamped,
    cancelQuestions: access.cancelQuestions,
    stop: () => {
      working?.abort.abort();
      access.stop();
    },
    /** The settings screen's calls, by name. */
    calls: {
      status,
      setEnabled,
      setGrants: async (r) => withStatus(await access.setGrants(r ?? {})),
      agents,
      connect: (r) => connect(r ?? {}),
      plan: (r) => plan(r ?? {}),
      addEntry: (r) => addEntry(r ?? {}),
      cancelEntry,
      addedByHand: async (r) => withStatus(await access.entryAdded(r?.clientId)),
      setup: (r) => setup(r ?? {}),
      installCommand,
      revoke,
      resumeClient: async (r) => withStatus(await access.resumeClient(r ?? {})),
      setPaused: (r) => withStatus(access.setPaused(r?.paused === true)),
      refreshConnection,
      waiting: () => ({ waiting }),
      activity: access.activity,
      undone: (r) => access.undone(r ?? {}),
      keepWords: (r) => access.keepWords(r ?? {}),
      undoWords: (r) => access.undoWords(r ?? {}),
    },
  };
}

module.exports = { createDesktopAgentAccess, listAgentAccessFiles, CLIENT_KINDS };
