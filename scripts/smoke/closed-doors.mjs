#!/usr/bin/env node
/**
 * The packaged app as users get it, untouched: it starts, and none of the known ways lets another program of the same
 * user look into it (electron/closedDoors.cjs, `build.electronFuses`, build/entitlements.mac.plist).
 *
 *   node scripts/smoke/closed-doors.mjs <path to the packaged executable> [--signed]
 *
 * --signed: a build with our certificate, so macOS must refuse to load foreign code into it too.
 * Uses throwaway data folders only, and no debugger: that is the point. What the app does once it is open is checked on a
 * copy made for it (scripts/smoke/open-for-checks.mjs).
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const executable = path.resolve(process.argv[2] ?? '');
const signed = process.argv.includes('--signed');
if (!process.argv[2] || !fs.existsSync(executable)) {
  console.error('Usage: node scripts/smoke/closed-doors.mjs <path to the packaged executable> [--signed]');
  process.exit(1);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cad-doors-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${what}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failed += 1;
};
const listens = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => (socket.destroy(), resolve(true)));
    socket.on('error', () => resolve(false));
  });
const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
let windows = null;
const state = path.join(scratch, 'appstate');
if (process.platform === 'darwin') {
  execFileSync('swiftc', ['-O', path.join(here, 'mac-app-state.swift'), '-o', state]);
  windows = (pid) => JSON.parse(execFileSync(state, [String(pid)], { encoding: 'utf8' })).windows;
}

/** Starts it the way another program could, runs `look` once it is up, and ends it. */
async function withApp({ args = [], env = {}, program = executable, upMs = 90_000 }, look) {
  const data = fs.mkdtempSync(path.join(scratch, 'data-'));
  const root = process.platform === 'linux' && process.getuid() === 0 && !env.ELECTRON_RUN_AS_NODE ? ['--no-sandbox'] : [];
  const child = spawn(program, [...root, ...args], { env: { ...process.env, CADENCE_USER_DATA_DIR: data, ...env }, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (d) => (said += d));
  // Whoever starts it with --remote-debugging-pipe talks to it on these two.
  let piped = '';
  child.stdio[4].on('data', (d) => (piped += d));
  child.stdio[3].on('error', () => undefined);
  child.stdio[3].write(`${JSON.stringify({ id: 1, method: 'Browser.getVersion' })}\0`);
  const ended = new Promise((resolve) => child.once('exit', resolve));
  // With a foreign switch it starts anew without it, as a process of its own. Chromium's lock says which one is running.
  const running = () => {
    try {
      const pid = Number(fs.readlinkSync(path.join(data, 'SingletonLock')).split('-').pop());
      process.kill(pid, 0);
      return pid;
    } catch {
      return 0;
    }
  };
  try {
    // Chromium writes this once a page of the app has been loaded.
    const up = async () => {
      const end = Date.now() + upMs;
      let last = 0;
      while (Date.now() < end) {
        const pid = running();
        if (pid && fs.existsSync(path.join(data, 'Local Storage')) && (!windows || windows(pid) > 0)) return pid;
        // Ended for good: nothing took its place for a while.
        if (pid || child.exitCode === null) last = Date.now();
        if (last && Date.now() - last > 10_000) break;
        await sleep(250);
      }
      return 0;
    };
    const pid = await up();
    await sleep(1500);
    await look({ child, pid, isUp: pid > 0 && running() === pid, said: () => said, piped: () => piped });
  } finally {
    const pid = running();
    if (pid) process.kill(pid, 'SIGKILL');
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await ended;
    for (let i = 0; i < 40 && running(); i += 1) await sleep(100);
  }
}

await withApp({}, async ({ pid, isUp, said }) => {
  check(isUp, 'the app opens its window', said().slice(-600));
  if (process.platform === 'win32') return;
  if (pid) process.kill(pid, 'SIGUSR1');
  await sleep(1500);
  check(!(await listens(9229)), 'the signal that turns on Node’s debugger does not');
});

for (const dashes of ['--', '-']) {
  const port = await freePort();
  await withApp({ args: [`${dashes}remote-debugging-port=${port}`] }, async ({ isUp, said }) => {
    check(isUp && !(await listens(port)) && !said().includes('DevTools listening'), `${dashes}remote-debugging-port opens nothing`, said().slice(-300));
  });
}
await withApp({ args: ['--remote-debugging-pipe'] }, async ({ isUp, piped }) => {
  check(isUp && piped() === '', '--remote-debugging-pipe answers nothing', piped().slice(0, 200));
});
{
  const port = await freePort();
  await withApp({ args: [`--inspect=${port}`] }, async ({ isUp, said }) => {
    check(isUp && !(await listens(port)), '--inspect opens nothing', said().slice(-300));
  });
}
if (process.platform !== 'win32') {
  // Chromium's own way to start its page processes through another program.
  const proof = path.join(scratch, 'wrapped');
  const wrapper = path.join(scratch, 'wrapper');
  fs.writeFileSync(wrapper, `#!/bin/sh\ntouch '${proof}'\nexec "$@"\n`, { mode: 0o755 });
  await withApp({ args: [`--renderer-cmd-prefix=${wrapper}`, `--utility-cmd-prefix=${wrapper}`, `--gpu-launcher=${wrapper}`] }, ({ isUp }) => {
    check(isUp && !fs.existsSync(proof), 'no other program is put around its own processes');
  });
}
{
  const proof = path.join(scratch, 'ran');
  const code = `require('fs').writeFileSync(${JSON.stringify(proof)}, 'x')`;
  await withApp({ args: ['-e', code], env: { ELECTRON_RUN_AS_NODE: '1' }, upMs: 5000 }, () => undefined);
  check(!fs.existsSync(proof), 'ELECTRON_RUN_AS_NODE runs no foreign code');
  const hook = path.join(scratch, 'hook.cjs');
  fs.writeFileSync(hook, code);
  await withApp({ env: { NODE_OPTIONS: `--require ${hook}` }, upMs: 5000 }, () => undefined);
  check(!fs.existsSync(proof), 'NODE_OPTIONS loads no foreign code');
}
{
  let asked = 0;
  const server = http.createServer((_req, res) => ((asked += 1), res.end('<title>not Cadence</title>'))).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  await withApp({ env: { VITE_DEV_SERVER_URL: `http://127.0.0.1:${server.address().port}` } }, ({ isUp }) => {
    check(isUp && asked === 0, 'the address of a development page is ignored');
  });
  server.closeAllConnections();
  server.close();
}
{
  const keys = path.join(scratch, 'keys');
  await withApp({ env: { SSLKEYLOGFILE: keys } }, ({ isUp }) => check(isUp && !fs.existsSync(keys), 'the keys of its encrypted connections are written nowhere'));
}
{
  // These work before any code of ours: only a new start gets rid of them.
  const log = path.join(scratch, 'log');
  await withApp({ args: ['--enable-logging=file', `--log-file=${log}`, '--v=1', '--js-flags=--trace-gc'], env: { ELECTRON_ENABLE_LOGGING: '1', ELECTRON_DISABLE_SANDBOX: '1' } }, async ({ pid, isUp }) => {
    const args = pid && process.platform !== 'win32' ? execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'args='], { encoding: 'utf8' }) : '';
    check(isUp && !/logging|log-file|--v=|js-flags|disable-sandbox/.test(args), 'logging and engine switches do not reach the Cadence that runs', args);
  });
}
if (process.platform !== 'win32') {
  // The same program under the name that Electron takes for a development copy: nothing runs.
  const inside = path.dirname(executable);
  const copy = path.join(scratch, 'copy');
  const bundle = process.platform === 'darwin' ? path.resolve(inside, '../..') : inside;
  if (process.platform === 'darwin') execFileSync('ditto', [bundle, `${copy}.app`]);
  else fs.cpSync(bundle, copy, { recursive: true });
  const folder = process.platform === 'darwin' ? path.join(`${copy}.app`, 'Contents/MacOS') : copy;
  // macOS itself ends a changed copy that it has never seen ("Taskgated Invalid Signature"), but not one that ran before the change.
  await withApp({ program: path.join(folder, path.basename(executable)) }, ({ isUp, said }) => check(isUp, 'a copy of it opens too', said().slice(-300)));
  const renamed = path.join(folder, 'Electron');
  fs.linkSync(path.join(folder, path.basename(executable)), renamed);
  const port = await freePort();
  await withApp({ program: renamed, args: [`--remote-debugging-port=${port}`], upMs: 15_000 }, async ({ child, isUp }) => {
    // 1 is our own answer: anything else would be a copy that did not work.
    check(!isUp && child.exitCode === 1 && !(await listens(port)), 'it does not run under another name', `ended with ${child.exitCode ?? child.signalCode}`);
  });
}
if (process.platform === 'darwin' && signed) {
  const contents = path.resolve(path.dirname(executable), '..');
  // Every program and library in it, Electron's own included: the first four bytes say whether a file is one.
  const parts = fs.readdirSync(contents, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => {
      const start = Buffer.alloc(4);
      const open = fs.openSync(file);
      fs.readSync(open, start, 0, 4, 0);
      fs.closeSync(open);
      return ['cafebabe', 'cffaedfe'].includes(start.toString('hex'));
    });
  /** For both processors; one that a file is not for says nothing. */
  const flags = (part) => ['arm64', 'x86_64'].flatMap((arch) => spawnSync('codesign', ['-d', '--verbose=2', '-a', arch, part], { encoding: 'utf8' }).stderr.match(/flags=\S+/)?.[0] ?? []);
  const strict = (said) => /[(,]library-validation[,)]/.test(said) && /[(,]runtime[,)]/.test(said);
  const weak = parts.filter((part) => flags(part).length === 0 || !flags(part).every(strict));
  check(parts.length > 10 && weak.length === 0, `each of its ${parts.length} programs and libraries is signed to take our own libraries only`, weak.map((part) => `${path.relative(contents, part)} ${flags(part)}`).join('; '));

  const proof = path.join(scratch, 'injected');
  const source = path.join(scratch, 'inject.c');
  const lib = path.join(scratch, 'inject.dylib');
  fs.writeFileSync(source, `#include <stdio.h>\n__attribute__((constructor)) static void in(void) { FILE *f = fopen(${JSON.stringify(proof)}, "w"); if (f) fclose(f); }\n`);
  execFileSync('clang', ['-dynamiclib', '-arch', 'arm64', '-arch', 'x86_64', source, '-o', lib]);
  execFileSync('/bin/sh', ['-c', 'cp "$0" "$1" && codesign -f -s - "$1" && DYLD_INSERT_LIBRARIES="$2" "$1"', state, path.join(scratch, 'open'), lib], { stdio: 'ignore' });
  check(fs.existsSync(proof), 'the foreign library loads into a program without this protection');
  fs.rmSync(proof, { force: true });
  await withApp({ env: { DYLD_INSERT_LIBRARIES: lib } }, ({ isUp, said }) => {
    check(!fs.existsSync(proof), 'DYLD_INSERT_LIBRARIES loads it not into Cadence');
    check(isUp, 'which opens all the same', said().slice(-600));
  });
  fs.rmSync(proof, { force: true });
  for (const helper of fs.readdirSync(path.join(path.dirname(executable), 'helpers'))) {
    try {
      execFileSync(path.join(path.dirname(executable), 'helpers', helper), ['--none'], { env: { ...process.env, DYLD_INSERT_LIBRARIES: lib }, stdio: 'ignore', timeout: 5000 });
    } catch {
      /* what it answers does not matter */
    }
  }
  check(!fs.existsSync(proof), 'nor into the helpers');
}

fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`(${os.arch()})`);
console.log(failed ? `\n${failed} check(s) failed` : '\nAll doors are closed');
process.exit(failed ? 1 : 0);
