#!/usr/bin/env node
/**
 * Runs the real `cadence-agent` against the app's own channel and MCP server, the way agent apps use it: many at once,
 * left open for days, started while Cadence is closed, cut off in the middle of a change.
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

const require = createRequire(import.meta.url);
const access = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'electron', 'agentAccess');
const from = (name) => require(path.join(access, name));
const { createAgentChannel } = from('channel.cjs');
const { writeClientFile, writeToolList, removeClientFile, clientFilePath } = from('clientFile.cjs');
const { serveMcp, LET_GO } = from('mcpSession.cjs');
const { createClientPace } = from('lineGate.cjs');
const { INSTRUCTIONS, registerTools, toolList } = from('tools.cjs');

const helper = process.env.CADENCE_AGENT_HELPER ?? path.join(access, 'native', 'cadence-agent');
if (!fs.existsSync(helper)) {
  console.error(`No helper at ${helper}. Build it first: npm run build:agent-helper`);
  process.exit(1);
}

// Short: a socket path has room for 103 bytes on macOS.
const root = fs.mkdtempSync('/tmp/cah-');
const socketPath = path.join(root, 'agent.sock');
const secret = crypto.randomBytes(32);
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

const running = new Set();
/** One agent: a helper process with a client that speaks MCP to it. */
function startAgent() {
  const child = spawn(helper, ['mcp', clientFilePath(root, client.clientId)], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  running.add(child);
  child.on('exit', () => running.delete(child));
  child.stdin.on('error', () => {});
  const waiting = new Map();
  let text = '';
  let id = 0;
  const agent = { child, ended: new Promise((resolve) => child.on('exit', resolve)), answers: 0 };
  child.stdout.on('data', (chunk) => {
    text += chunk;
    for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n')) {
      const message = JSON.parse(text.slice(0, end));
      text = text.slice(end + 1);
      if (message.id === undefined) continue;
      agent.answers += 1;
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  agent.write = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  agent.ask = (method, params, ms = 20_000) =>
    new Promise((resolve, reject) => {
      id += 1;
      const timer = setTimeout(() => reject(new Error(`no answer to ${method}`)), ms);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      agent.write({ id, method, params });
    });
  agent.open = async () => {
    const hello = await agent.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } });
    agent.write({ method: 'notifications/initialized' });
    return hello;
  };
  agent.tools = async () => (await agent.ask('tools/list')).result?.tools ?? [];
  agent.call = async (name = 'cadence_lists', args = {}) => {
    const { result } = await agent.ask('tools/call', { name, arguments: args });
    return { error: result?.isError === true, text: result?.content?.[0]?.text ?? '' };
  };
  return agent;
}

const total = toolList().length;
let failed = 0;
async function check(name, run) {
  fs.rmSync(root, { recursive: true, force: true });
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

fs.rmSync(root, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : '\nOK');
process.exit(failed ? 1 : 0);
