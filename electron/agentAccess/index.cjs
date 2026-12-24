'use strict';

/**
 * Agent access put together for the desktop app: files, the local channel, MCP, the `cadence` command and the
 * settings screen's calls. main.cjs supplies the account, the lock, the PIN and the windows.
 *
 * macOS only for now: the native helper exists for macOS alone.
 */

const nodeFs = require('fs');
const path = require('path');
const { createAccessStore, CLIENT_KINDS } = require('./accessStore.cjs');
const { createActivityLog } = require('./activityLog.cjs');
const { createAgentChannel } = require('./channel.cjs');
const { clientFilePath, writeClientFile, removeClientFile } = require('./clientFile.cjs');
const { createAgentAccess } = require('./controller.cjs');
const { createRequestRelay } = require('./requestRelay.cjs');
const { serveCli } = require('./cli.cjs');
const { connectSteps, createCommandFile } = require('./setup.cjs');

const accessFile = (dataDir, accountId) => path.join(dataDir, `agent-access-${accountId}.json`);
const activityFile = (dataDir, accountId) => path.join(dataDir, `agent-activity-${accountId}.json`);

/** Sealed under the account's data key, so a password change has to carry them along (main.cjs, sidecar re-key). */
function listAgentAccessFiles(dataDir, accountId, fs = nodeFs) {
  return [accessFile(dataDir, accountId), activityFile(dataDir, accountId)].filter((f) => fs.existsSync(f));
}

/**
 * @param {{
 *   platform: string;
 *   dataDir: () => string;
 *   homeDir: () => string;
 *   helperPath: () => string;
 *   version: () => string;
 *   isPackaged: () => boolean;
 *   currentAccount: () => string | null;
 *   gate: { contentAllowed: () => boolean };
 *   featureAllowed: () => boolean;
 *   pinIsSet: () => boolean;
 *   verifyPin: (pin: unknown) => { ok: true } | { ok: false; error: string };
 *   getKey: (accountId: string) => Buffer | null;
 *   seal: (plain: string, key: Buffer) => string;
 *   open: (sealed: string, key: Buffer) => string | null;
 *   writeFile: (file: string, bytes: Buffer) => boolean;
 *   newId: () => string;
 *   sendToMain: (channel: string, payload: unknown) => boolean;
 *   showQuestion: (question: object, signal: AbortSignal) => Promise<boolean | null>;
 *   log?: (message: string) => void;
 *   fs?: typeof nodeFs;
 *   patienceMs?: number;
 * }} deps writeFile replaces a file whole and only says true once it is on disk.
 */
function createDesktopAgentAccess(deps) {
  const fs = deps.fs ?? nodeFs;
  const log = deps.log ?? (() => {});
  const rootDir = () => path.join(deps.dataDir(), 'agent-access');
  const socketPath = () => path.join(rootDir(), 'agent.sock');
  const name = () => (deps.isPackaged() ? 'cadence' : 'cadence-dev');
  const helperExists = () => fs.existsSync(deps.helperPath());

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

  const relay = createRequestRelay({
    newId: deps.newId,
    currentAccount: deps.currentAccount,
    send: (payload) => deps.sendToMain('agent-access:request', payload),
  });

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
    relay,
    channel: {
      start: () => getChannel().start(),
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
    onChanged: () => deps.sendToMain('agent-access:changed', null),
    log,
    patienceMs: deps.patienceMs,
  });

  const command = () => createCommandFile({ dir: path.join(deps.homeDir(), '.local', 'bin'), name: name(), fs });

  /** A client proved its secret: speak the command's or MCP's language with it. */
  function serve({ clientId, stream }) {
    const session = access.openSession(clientId);
    stream.on('close', () => access.closeSession(session));
    if (access.clientKind(clientId) === 'cli') {
      serveCli({
        stream,
        app: {
          handle: (request, options) => access.handle(session, request, options),
          startTerminal: () => access.startTerminal(session),
          status: () => `Cadence ${deps.version()} is running and ${deps.gate.contentAllowed() ? 'unlocked' : 'locked'}.`,
        },
      });
      return;
    }
    // Loaded only when an agent connects: most launches never need the MCP package.
    const { serveMcp } = require('./mcpSession.cjs');
    const { INSTRUCTIONS, registerReadTools } = require('./tools.cjs');
    serveMcp({
      stream,
      version: deps.version(),
      instructions: INSTRUCTIONS,
      registerTools: (server) => registerReadTools(server, (request) => access.handle(session, request)),
      onError: (err) => log(`agent access: ${err.message}`),
    });
  }

  function status() {
    const s = access.status();
    const cli = command();
    return { ...s, helperMissing: s.supported && !helperExists(), command: { name: name(), installed: cli.whose() === 'ours', path: cli.path } };
  }
  const withStatus = (r) => (r.ok ? { ...r, status: status() } : r);

  function setup({ clientId } = {}) {
    const kind = access.clientKind(clientId);
    if (!kind || kind === 'cli' || !deps.gate.contentAllowed()) return { ok: false, error: 'This agent is no longer connected.' };
    return {
      ok: true,
      ...connectSteps({
        kind,
        name: name(),
        helperPath: deps.helperPath(),
        clientFile: clientFilePath(rootDir(), clientId),
        dataDir: deps.dataDir(),
      }),
    };
  }

  /** Connects the `cadence` command and puts its file in place; nothing stays when either part fails. */
  async function installCommand(request = {}) {
    if (!helperExists()) return { ok: false, error: 'The helper program is missing from this copy of Cadence.' };
    const cli = command();
    if (cli.whose() === 'other') return { ok: false, error: `Another program is already at ${cli.path}. Nothing was changed.` };
    const old = access.status().clients.filter((c) => c.kind === 'cli');
    const added = await access.connect({ kind: 'cli', pin: request.pin });
    if (!added.ok) return added;
    const written = cli.install(deps.helperPath(), clientFilePath(rootDir(), added.clientId));
    // One command file reaches one client; earlier ones would only be spare keys.
    for (const c of written.ok ? old : [{ id: added.clientId }]) await access.revoke({ clientId: c.id });
    // The caller stores the newest stamp either way.
    return written.ok ? { ok: true, status: status() } : { ...written, status: status() };
  }

  async function revoke(request = {}) {
    const wasCli = access.clientKind(request.clientId) === 'cli';
    const done = await access.revoke(request);
    if (wasCli) command().remove();
    return withStatus(done);
  }

  async function setEnabled(request = {}) {
    const hadCli = access.status().clients.some((c) => c.kind === 'cli');
    const done = await access.setEnabled(request);
    if (request.enabled !== true && hadCli) command().remove();
    return withStatus(done);
  }

  return {
    refresh: () => void access.refresh().catch(() => log('agent access: refresh failed')),
    relay,
    isOn: access.isOn,
    isPaused: access.isPaused,
    setPaused: access.setPaused,
    cancelQuestions: access.cancelQuestions,
    stop: access.stop,
    /** The settings screen's calls, by name. */
    calls: {
      status,
      setEnabled,
      setGrants: async (r) => withStatus(await access.setGrants(r ?? {})),
      connect: async (r) => {
        if (!helperExists()) return { ok: false, error: 'The helper program is missing from this copy of Cadence.' };
        if (r?.kind === 'cli') return { ok: false, error: 'Unknown agent.' };
        return withStatus(await access.connect(r ?? {}));
      },
      setup: (r) => setup(r ?? {}),
      installCommand,
      revoke,
      resumeClient: async (r) => withStatus(await access.resumeClient(r ?? {})),
      setPaused: (r) => withStatus(access.setPaused(r?.paused === true)),
      activity: access.activity,
    },
  };
}

module.exports = { createDesktopAgentAccess, listAgentAccessFiles, CLIENT_KINDS };
