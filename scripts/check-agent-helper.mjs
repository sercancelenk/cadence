#!/usr/bin/env node
/**
 * Runs the real `cadence-agent` against the app's own channel and MCP server, the way agent apps use it: many at once,
 * left open for days, started while Cadence is closed, cut off in the middle of a change, opening Cadence themselves.
 *
 *   npm run check:agent-helper            on a Mac, with the helper `npm run dev` or `npm run build:agent-helper` made
 *   CADENCE_AGENT_HELPER=<program> …      another build of it, such as the one for Linux (build-agent-helper-linux.mjs)
 *
 * It uses a folder of its own and none of Cadence's data. The vitest suite cannot do this: it runs without the helper.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { running, startAgent as startAgentOf } from './smoke/agentClient.mjs';

const require = createRequire(import.meta.url);
const access = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'electron', 'agentAccess');
const from = (name) => require(path.join(access, name));
const { createAgentChannel } = from('channel.cjs');
const { writeClientFile, writeToolList, removeClientFile, clientFilePath } = from('clientFile.cjs');
const { serveMcp, LET_GO } = from('mcpSession.cjs');
const { createClientPace } = from('lineGate.cjs');
const { INSTRUCTIONS, registerTools, toolList } = from('tools.cjs');
const { createStartPermit, START_FLAG } = from('openForAgent.cjs');
/** This script also plays Cadence itself, as a program of its own (`openedCadence`). */
const AS_CADENCE = '--as-cadence';

let helper = process.env.CADENCE_AGENT_HELPER ?? path.join(access, 'native', 'cadence-agent');
if (!fs.existsSync(helper) && process.argv[2] !== AS_CADENCE) {
  console.error(`No helper at ${helper}. Build it first: npm run build:agent-helper`);
  process.exit(1);
}

// Short: a socket path has room for 103 bytes on macOS.
const base = process.argv[2] === AS_CADENCE ? process.argv[3] : fs.mkdtempSync('/tmp/cah-');
const root = path.join(base, 'agent-access');
const socketPath = path.join(root, 'agent.sock');
const secret = Buffer.alloc(32, 7);
const client = { clientId: 'codex-check', secret, socketPath };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (check()) return true;
  return check();
}

/** The app's side. `answer`: what a request gets; may be a promise that never settles. */
function openApp({ answer = async () => ({ ok: true, result: {} }), ...options } = {}) {
  const app = { asked: [], answer };
  const pace = createClientPace();
  app.channel = createAgentChannel({
    socketPath,
    getClientSecret: (id) => (id === client.clientId ? secret : null),
    onSession: (session) => {
      let underway = 0;
      session.letGo = () => session.stream.write(LET_GO);
      const served = serveMcp({
        stream: session.stream,
        pace,
        version: 'check',
        instructions: INSTRUCTIONS,
        registerTools: (server) =>
          registerTools(server, async (request) => {
            app.asked.push(request);
            underway += 1;
            try {
              return await app.answer(request);
            } finally {
              underway -= 1;
            }
          }),
      });
      session.isBusy = () => underway > 0 || served.isWaiting();
    },
    ...options,
  });
  return app.channel.start().then((started) => {
    if (!started.ok) throw new Error(`the channel did not start: ${JSON.stringify(started)}`);
    return app;
  });
}

/**
 * Cadence as a helper opens it: running at once, as Electron's lock says, and listening from the moment `unlocked` appears.
 * It writes down how it was started and what it was asked.
 */
async function openedCadence() {
  const lock = path.join(base, 'SingletonLock');
  fs.appendFileSync(path.join(base, 'starts'), `${JSON.stringify({ args: process.argv.slice(4), env: Object.keys(process.env) })}\n`);
  if (fs.existsSync(path.join(base, 'crashes'))) process.exit(1);
  await wait(300);
  fs.rmSync(lock, { force: true });
  fs.symlinkSync(`some-mac.local-${process.pid}`, lock);
  await until(() => fs.existsSync(path.join(base, 'unlocked')), 100_000);
  await openApp({
    answer: async (request) => {
      fs.appendFileSync(path.join(base, 'asked'), `${request.tool}\n`);
      return { ok: true, result: {} };
    },
  });
  await wait(100_000);
}
if (process.argv[2] === AS_CADENCE) {
  await openedCadence();
  process.exit(0);
}

const startAgent = (env) => startAgentOf(helper, clientFilePath(root, client.clientId), env);

const total = toolList().length;
let failed = 0;
/** `CADENCE_CHECK_ONLY=<words>`: the checks whose name has them. */
const only = process.env.CADENCE_CHECK_ONLY ?? '';
async function check(name, run) {
  if (!name.includes(only)) return;
  fs.rmSync(base, { recursive: true, force: true });
  writeClientFile(root, client);
  writeToolList(root, toolList());
  const apps = [];
  const app = async (options) => {
    const opened = await openApp(options);
    apps.push(opened);
    return opened;
  };
  const expect = (value, what) => {
    if (!value) throw new Error(what);
  };
  try {
    await run({ app, expect });
    console.log(`✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`✗ ${name}: ${err instanceof Error ? err.message : err}`);
  }
  for (const child of [...running]) child.kill('SIGKILL');
  for (const a of apps) a.channel.stop();
  await until(() => running.size === 0);
}

await check('a new chat gets the tools and an answer while 40 old ones are still open', async ({ app, expect }) => {
  const a = await app();
  const old = Array.from({ length: 40 }, () => startAgent());
  await Promise.all(old.map((agent) => agent.open()));
  const agent = startAgent();
  await agent.open();
  expect((await agent.tools()).length === total, 'the new chat has no tools');
  expect(!(await agent.call()).error, 'the new chat gets no answer');
  expect(!(await old[0].call()).error, 'an old chat gets no answer');
  for (const o of old) o.child.stdin.end();
  expect(await until(() => a.channel.connectionCount() === 1), 'connections of ended agents are kept');
});

await check('few unused connections are kept: the quietest chat makes room and connects again when it speaks', async ({ app, expect }) => {
  const a = await app({ maxUnused: 3 });
  const old = Array.from({ length: 3 }, () => startAgent());
  for (const agent of old) await agent.open();
  await wait(500);
  for (let round = 0; round < 3; round += 1) {
    const agent = startAgent();
    await agent.open();
    expect(!(await agent.call()).error, `chat ${round + 4} gets no answer`);
    expect(a.channel.connectionCount() <= 4, 'more connections than allowed');
    await wait(400);
    expect(!(await old[0].call()).error, 'an old chat gets no answer');
    await wait(400);
  }
});

await check('started while Cadence is closed: names the tools, says what is wrong, works once it is open', async ({ app, expect }) => {
  const agent = startAgent();
  const hello = await agent.open();
  expect(hello.result?.instructions?.includes('Cadence is not open now'), 'it does not say that Cadence is closed');
  expect((await agent.tools()).length === total, 'no tools while Cadence is closed');
  const refused = await agent.call();
  expect(refused.error && refused.text.includes('Ask the user to open'), `a call says: ${refused.text}`);
  const modern = await agent.ask('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
  expect(modern.result?.resultType === 'complete' && modern.result.tools.length === total, 'a client of the newer protocol gets no list');
  const a = await app();
  expect(!(await agent.call()).error && a.asked.length === 1, 'no answer right after Cadence opened');
});

await check('gives its connection back after a long silence, and the next question connects again', async ({ app, expect }) => {
  const a = await app({ idleMs: 1000, sweepMs: 200 });
  const agent = startAgent();
  await agent.open();
  expect(!(await agent.call()).error, 'no first answer');
  expect(await until(() => a.channel.connectionCount() === 0), 'the connection is kept');
  await wait(2500);
  expect(a.channel.connectionCount() === 0, 'it connects again without being asked');
  for (let i = 0; i < 3; i += 1) {
    const before = Date.now();
    expect(!(await agent.call()).error, 'no answer after a silence');
    expect(Date.now() - before < 1500, 'the answer after a silence is slow');
    expect(await until(() => a.channel.connectionCount() === 0), 'the connection is kept');
  }
  a.channel.stop();
  const next = await app();
  expect(!(await agent.call()).error && next.asked.length === 1, 'no answer after a silence and a restart of Cadence');
});

await check('a request that takes longer than the silence keeps its connection', async ({ app, expect }) => {
  const a = await app({ idleMs: 1000, sweepMs: 200, answer: () => wait(4000).then(() => ({ ok: true, result: {} })) });
  const agent = startAgent();
  await agent.open();
  expect(!(await agent.call()).error, 'the answer was lost');
  expect(a.asked.length === 1, 'it was asked twice');
});

await check('follows Cadence through restarts', async ({ app, expect }) => {
  const agent = startAgent();
  await agent.open();
  await (await app()).channel.stop();
  for (let i = 0; i < 4; i += 1) {
    const a = await app();
    expect(!(await agent.call()).error, `no answer after restart ${i + 1}`);
    expect((await agent.tools()).length === total, `no tools after restart ${i + 1}`);
    a.channel.stop();
    // It may take a moment to notice; a call in that moment hears that its connection ended.
    await wait(500);
  }
});

await check('a change that was cut off is never sent again, and the agent hears that it may have been made', async ({ app, expect }) => {
  const a = await app({ answer: () => new Promise(() => {}) });
  const agent = startAgent();
  await agent.open();
  const call = agent.call('cadence_add_note', { title: 'once', list_id: 'l' });
  expect(await until(() => a.asked.length === 1), 'the change did not arrive');
  a.channel.stop();
  const next = await app();
  const said = await call;
  expect(said.error && said.text.includes('may or may not have been made'), `it says: ${said.text}`);
  expect(!(await agent.call()).error, 'no answer to the next question');
  expect(next.asked.length === 1 && next.asked[0].tool === 'lists', 'the change was sent again');
  expect(agent.answers === 3, `${agent.answers} answers to 3 questions`);
});

await check('ends with its client: connected, silent, without Cadence, and while Cadence does not read', async ({ app, expect }) => {
  const ends = async (agent, what) => {
    agent.child.stdin.end();
    expect((await Promise.race([agent.ended.then(() => 'ended'), wait(12_000)])) === 'ended', `it stays ${what}`);
  };
  const away = startAgent();
  await away.open();
  await ends(away, 'without Cadence');
  const asking = startAgent();
  await asking.open();
  void asking.call().catch(() => {});
  await ends(asking, 'while it tries to connect');
  const a = await app({ idleMs: 1000, sweepMs: 200 });
  const connected = startAgent();
  await connected.open();
  await ends(connected, 'when connected');
  const silent = startAgent();
  await silent.open();
  expect(await until(() => a.channel.connectionCount() === 0), 'the connection is kept');
  await ends(silent, 'after a silence');
  a.channel.stop();
  // An app that takes the connection and then hangs.
  const { createServer } = await import('node:net');
  const { createFrameReader, encodeFrame, deriveSession, parseHello, MAX_FRAME } = from('protocol.cjs');
  const hung = createServer((socket) => {
    const reader = createFrameReader(() => MAX_FRAME);
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      reader.push(chunk);
      const hello = parseHello(reader.next());
      const nonce = crypto.randomBytes(32);
      const keys = deriveSession(secret, hello.clientId, hello.nonce, nonce);
      socket.write(encodeFrame(Buffer.from(JSON.stringify({ v: 1, nonce: nonce.toString('base64'), proof: keys.serverProof.toString('base64') }))));
      socket.pause();
    });
  });
  await new Promise((resolve) => hung.listen(socketPath, resolve));
  const stuck = startAgent();
  await wait(1500);
  stuck.write({ id: 1, method: 'tools/call', params: { name: 'cadence_add_note', arguments: { title: 'x', text: 'y'.repeat(3_000_000) } } });
  await wait(500);
  await ends(stuck, 'while Cadence does not read');
  hung.close();
});

await check('says so when the user disconnected it, and reaches nothing any more', async ({ app, expect }) => {
  const a = await app();
  const agent = startAgent();
  await agent.open();
  expect(!(await agent.call()).error, 'no answer before');
  removeClientFile(root, client.clientId);
  a.channel.disconnect(client.clientId);
  await wait(200);
  const said = await agent.call();
  expect(said.error && said.text.includes('no longer connected'), `it says: ${said.text}`);
  expect(a.asked.length === 1, 'the app was asked');
  const late = startAgent();
  expect((await Promise.race([late.ended.then(() => 'ended'), wait(8000)])) === 'ended', 'one without a key stays');
});

// ---------- Opening Cadence ----------

/**
 * The helper inside an app of its own, with this script as the app and in the place of macOS's `open`. Only the build for
 * Linux takes another `open`; on a Mac, scripts/smoke/agentStart.mjs does this with the packaged app.
 */
const apps = fs.mkdtempSync('/tmp/cap-');
const bundle = path.join(apps, 'Cadence.app');
const inside = path.join(bundle, 'Contents', 'MacOS');
function buildBundle() {
  fs.cpSync(path.dirname(helper), path.join(inside, 'helpers'), { recursive: true, filter: (f) => !/\.(swift\w*|abi\.json)$/.test(f) });
  fs.copyFileSync(process.execPath, path.join(inside, 'Cadence'));
  fs.chmodSync(path.join(inside, 'Cadence'), 0o755);
  setVersion('2026.12.200');
  helper = path.join(inside, 'helpers', 'cadence-agent');
  const open = path.join(apps, 'open');
  const run = [path.join(inside, 'Cadence'), fileURLToPath(import.meta.url), AS_CADENCE, base].map((part) => `'${part}'`).join(' ');
  // Swift on Linux takes a program for running as long as one it started holds its files.
  const letGo = 'for f in /proc/self/fd/*; do n=${f##*/}; [ $n -gt 2 ] && [ $n -lt 255 ] && eval "exec $n>&-"; done 2>/dev/null';
  fs.writeFileSync(open, `#!/bin/bash\nprintf '%s\\n' "$*" >> '${apps}/opened'\n[ -e '${apps}/fails' ] && exit 1\n( ${letGo}; exec setsid ${run} "$@" >/dev/null 2>&1 ) &\n`, { mode: 0o755 });
  process.env.CADENCE_CHECK_OPEN = open;
}
function setVersion(version) {
  fs.writeFileSync(
    path.join(bundle, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Cadence</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`,
  );
}
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : []);
const opened = () => lines(path.join(apps, 'opened')).length;
const starts = () => lines(path.join(base, 'starts')).map((line) => JSON.parse(line));
const asked = () => lines(path.join(base, 'asked'));
const mark = (name) => fs.writeFileSync(path.join(base, name), '');
const permitFile = path.join(root, 'start.json');
const permit = (version = '2026.12.200', app = bundle) =>
  createStartPermit({ file: () => permitFile, appBundle: () => app, version: () => version });
/** As if the earlier starts were longer ago than the pause after one. */
const forgetStarts = () => fs.rmSync(path.join(root, 'start.lock'), { force: true });
async function quitCadence() {
  const lock = path.join(base, 'SingletonLock');
  try {
    process.kill(Number(fs.readlinkSync(lock).split('-').pop()), 'SIGKILL');
  } catch {
    /* not running */
  }
  fs.rmSync(lock, { force: true });
  await wait(100);
}
async function checkOpening(name, run) {
  fs.rmSync(path.join(apps, 'opened'), { force: true });
  setVersion('2026.12.200');
  await check(name, async (tools) => {
    try {
      await run(tools);
    } finally {
      await quitCadence();
    }
  });
}
const saysLocked = (said) => said.error && said.text.includes('open in the background and locked') && said.text.includes('Nothing was read or changed');

if (process.platform === 'linux') {
  buildBundle();

  await checkOpening('a question opens Cadence once, in the background, and is answered when the user unlocks it', async ({ expect }) => {
    permit().set([client.clientId]);
    const agent = startAgent({ ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--no-warnings', CADENCE_USER_DATA_DIR: '/tmp/elsewhere' });
    await agent.open();
    await agent.tools();
    await agent.ask('ping');
    await wait(1500);
    expect(opened() === 0, 'it was opened before anything was asked');
    const call = agent.call('cadence_lists', {}, 40_000);
    expect(await until(() => starts().length === 1), 'it was not opened');
    await wait(2000);
    mark('unlocked');
    const said = await call;
    expect(!said.error && asked().join() === 'lists', `it says: ${said.text}`);
    const [{ args, env }] = starts();
    expect(args.join(' ') === `-n -g ${bundle} --args ${START_FLAG}`, `it was opened with: ${args.join(' ')}`);
    expect(!env.some((key) => /ELECTRON|NODE_OPTIONS|CADENCE/.test(key)), `the agent's environment came along: ${env}`);
    expect(!(await agent.call()).error && opened() === 1, 'the next question is not answered');
  });

  await checkOpening('while it stays locked, one question waits and the next ones hear why at once', async ({ expect }) => {
    permit().set([client.clientId]);
    const agent = startAgent();
    await agent.open();
    const before = Date.now();
    const asking = agent.call('cadence_lists', {}, 45_000);
    const behind = agent.call('cadence_lists', {}, 60_000).then((said) => ({ said, at: Date.now() }));
    const first = await asking;
    const took = Date.now() - before;
    expect(saysLocked(first), `it says: ${first.text}`);
    expect(took > 25_000 && took < 40_000, `it waited ${took} ms`);
    const again = Date.now();
    expect(saysLocked(await agent.call()) && Date.now() - again < 2500, 'the next question waits too');
    // One that was asked at the same time as the first had to wait behind it.
    expect((await behind).at - before < 45_000, 'a question behind another one starts to wait anew');
    expect(opened() === 1, `it was opened ${opened()} times`);
    mark('unlocked');
    await wait(800);
    expect(!(await agent.call()).error, 'no answer after it was unlocked');
  });

  await checkOpening('60 chats asking at once open one Cadence, and all get their answer', async ({ expect }) => {
    permit().set([client.clientId]);
    const agents = Array.from({ length: 60 }, () => startAgent());
    await Promise.all(agents.map((agent) => agent.open()));
    const calls = agents.map((agent) => agent.call('cadence_lists', {}, 45_000));
    expect(await until(() => starts().length > 0), 'it was not opened');
    await wait(4000);
    mark('unlocked');
    const said = await Promise.all(calls);
    expect(said.every((one) => !one.error), `one says: ${said.find((one) => one.error)?.text}`);
    expect(opened() === 1, `it was opened ${opened()} times`);
  });

  await checkOpening('does not open it: not on the list, right after a quit, during an update, another copy, an older one', async ({ expect }) => {
    const agent = startAgent();
    await agent.open();
    const refused = async (what, words) => {
      const said = await agent.call();
      expect(said.error && said.text.includes(words) && said.text.includes('othing was read or changed'), `${what}: it says: ${said.text}`);
      expect(opened() === 0, `${what}: it was opened`);
    };
    await refused('no list', 'Cadence is not open');
    permit().set(['another-client']);
    await refused('not on the list', 'Cadence is not open');
    permit().set([client.clientId]);
    const good = fs.readFileSync(permitFile);
    for (const [what, spoil] of [
      ['open to others', () => fs.chmodSync(permitFile, 0o644)],
      ['not JSON', () => fs.writeFileSync(permitFile, '{', { mode: 0o600 })],
      ['too long', () => fs.writeFileSync(permitFile, Buffer.concat([good, Buffer.alloc(20_000, 32)]), { mode: 0o600 })],
      ['a link', () => (fs.renameSync(permitFile, `${permitFile}.real`), fs.symlinkSync(`${permitFile}.real`, permitFile))],
    ]) {
      fs.rmSync(permitFile, { force: true });
      fs.writeFileSync(permitFile, good, { mode: 0o600 });
      spoil();
      await refused(what, 'Cadence is not open');
    }
    fs.rmSync(permitFile, { force: true });
    permit('2026.12.200', '/Applications/Cadence.app').set([client.clientId]);
    await refused('another copy', 'moved or replaced');
    permit('2026.12.201').set([client.clientId]);
    await refused('an older one', 'moved or replaced');
    const quitting = permit();
    quitting.set([client.clientId]);
    quitting.closing('quit');
    await refused('after a quit', 'closed Cadence a moment ago');
    const updating = permit();
    updating.set([client.clientId]);
    updating.closing('update');
    await refused('during an update', 'being updated');
    const declining = permit();
    declining.set([client.clientId]);
    declining.closing('declined');
    await refused('after the user closed one that was opened for an assistant', 'the user closed it');
    // An update brings a higher number: that one is opened. The list says until when to wait.
    fs.writeFileSync(permitFile, JSON.stringify({ ...JSON.parse(good), notBefore: Date.now() / 1000 - 1, closing: 'update' }), { mode: 0o600 });
    setVersion('2026.12.201');
    mark('unlocked');
    expect(!(await agent.call('cadence_lists', {}, 40_000)).error && opened() === 1, 'the new version is not opened after the update');
  });

  await checkOpening('one that does not stay open is not opened over and over', async ({ expect }) => {
    permit().set([client.clientId]);
    mark('crashes');
    const agent = startAgent();
    await agent.open();
    const first = await agent.call('cadence_lists', {}, 30_000);
    expect(first.error && first.text.includes('could not be opened'), `it says: ${first.text}`);
    const second = await agent.call();
    expect(second.error && second.text.includes('did not stay open') && opened() === 1, `it says: ${second.text}`);
  });

  await checkOpening('one that runs is never opened again, also when it does not listen; what a crash left behind does not count', async ({ expect }) => {
    permit().set([client.clientId]);
    const agent = startAgent();
    await agent.open();
    const lock = path.join(base, 'SingletonLock');
    const other = spawn(path.join(inside, 'Cadence'), ['-e', 'setInterval(() => {}, 1000)']);
    fs.symlinkSync(`mac-${other.pid}`, lock);
    // Started long ago: nobody is about to unlock it, so the question does not wait.
    const earlier = Date.now() / 1000 - 600;
    fs.lutimesSync(lock, earlier, earlier);
    // A socket file nobody listens on, as after a crash.
    const { createServer } = await import('node:net');
    const gone = createServer();
    await new Promise((resolve) => gone.listen(socketPath, resolve));
    fs.renameSync(socketPath, `${socketPath}.kept`);
    await new Promise((resolve) => gone.close(resolve));
    fs.renameSync(`${socketPath}.kept`, socketPath);
    const busy = await agent.call();
    expect(busy.error && opened() === 0, `it says: ${busy.text}`);
    fs.rmSync(socketPath);
    expect(saysLocked(await agent.call()) && opened() === 0, 'a running one is opened again');
    other.kill('SIGKILL');
    // The number belongs to another program now.
    fs.rmSync(lock);
    fs.symlinkSync(`mac-${process.pid}`, lock);
    mark('unlocked');
    expect(!(await agent.call('cadence_lists', {}, 40_000)).error && opened() === 1, 'it is not opened after a crash');
  });

  await checkOpening('after an update restarted Cadence: a question waits for the unlock, and Cadence learns that one waits', async ({ expect }) => {
    permit().set([client.clientId]);
    const agent = startAgent();
    await agent.open();
    const waiting = path.join(root, 'waiting');
    fs.rmSync(waiting, { force: true });
    // Nobody opened it for an assistant: macOS's updater did.
    spawn(path.join(inside, 'Cadence'), [fileURLToPath(import.meta.url), AS_CADENCE, base], { detached: true, stdio: 'ignore' }).unref();
    expect(await until(() => fs.readdirSync(base).includes('SingletonLock')), 'the stand-in does not run');
    const before = Date.now();
    const call = agent.call('cadence_lists', {}, 40_000);
    expect(await until(() => fs.existsSync(waiting)), 'Cadence does not learn of it');
    const { mode, mtimeMs, size } = fs.statSync(waiting);
    expect((mode & 0o077) === 0 && mtimeMs >= before - 1000 && size === 0, `the file: ${mode.toString(8)}, ${mtimeMs - before} ms, ${size} bytes`);
    await wait(2000);
    mark('unlocked');
    const said = await call;
    expect(!said.error && opened() === 0, `opened ${opened()} times, it says: ${said.text}`);
  });

  await checkOpening('a change taken back while Cadence was locked is not made after the unlock', async ({ expect }) => {
    permit().set([client.clientId]);
    const agent = startAgent();
    await agent.open();
    const call = agent.call('cadence_add_note', { title: 'x', list_id: 'l' }, 40_000);
    expect(await until(() => starts().length === 1), 'it was not opened');
    await wait(1000);
    const takeBack = () => agent.write({ method: 'notifications/cancelled', params: { requestId: agent.lastId() } });
    const first = agent.lastId();
    // The next one waits behind it, and is taken back too.
    let answered = 0;
    void call.then(() => (answered += 1), () => undefined);
    void agent.call('cadence_add_note', { title: 'y', list_id: 'l' }, 40_000).then(() => (answered += 1), () => undefined);
    takeBack();
    const before = Date.now();
    await agent.ask('ping');
    expect(Date.now() - before < 2000, 'it does not say that it is there while a question waits');
    agent.write({ method: 'notifications/cancelled', params: { requestId: first } });
    await wait(1000);
    mark('unlocked');
    await wait(800);
    expect(!(await agent.call()).error && asked().join() === 'lists', `Cadence was asked: ${asked()}`);
    expect(answered === 0, 'a question that was taken back got an answer');
  });

  await checkOpening('opens it again for the next question after the user quit it a while ago', async ({ expect }) => {
    permit().set([client.clientId]);
    mark('unlocked');
    const agent = startAgent();
    await agent.open();
    expect(!(await agent.call('cadence_lists', {}, 40_000)).error, 'no answer');
    await quitCadence();
    fs.rmSync(socketPath, { force: true });
    forgetStarts();
    await wait(500);
    const said = await agent.call('cadence_lists', {}, 40_000);
    expect(!said.error && opened() === 2, `opened ${opened()} times, it says: ${said.text}`);
  });
}
fs.rmSync(apps, { recursive: true, force: true });
fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : '\nOK');
process.exit(failed ? 1 : 0);
