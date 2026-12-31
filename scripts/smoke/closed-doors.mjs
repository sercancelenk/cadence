#!/usr/bin/env node
/**
 * The packaged app as users get it, untouched: it starts, and none of the known ways lets another program of the same
 * user look into it (electron/closedDoors.cjs, `build.electronFuses`, build/entitlements.mac.plist).
 *
 *   node scripts/smoke/closed-doors.mjs <path to the packaged executable> [--signed]
 *
 * --signed: a build with the hardened runtime, so macOS must refuse to load foreign code into it too.
 * Uses throwaway data folders only, and no debugger: that is the point. What the app does once it is open is checked on a
 * copy made for it (scripts/smoke/open-for-checks.mjs).
 */
import { execFileSync, spawn } from 'node:child_process';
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
if (process.platform === 'darwin') {
  const state = path.join(scratch, 'appstate');
  execFileSync('swiftc', ['-O', path.join(here, 'mac-app-state.swift'), '-o', state]);
  windows = (pid) => JSON.parse(execFileSync(state, [String(pid)], { encoding: 'utf8' })).windows;
}

/** Starts it the way another program could, runs `look` once it is up, and ends it. */
async function withApp({ args = [], env = {} }, look) {
  const data = fs.mkdtempSync(path.join(scratch, 'data-'));
  const root = process.platform === 'linux' && process.getuid() === 0 && !env.ELECTRON_RUN_AS_NODE ? ['--no-sandbox'] : [];
  const child = spawn(executable, [...root, ...args], { env: { ...process.env, CADENCE_USER_DATA_DIR: data, ...env }, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (d) => (said += d));
  // Whoever starts it with --remote-debugging-pipe talks to it on these two.
  let piped = '';
  child.stdio[4].on('data', (d) => (piped += d));
  child.stdio[3].on('error', () => undefined);
  child.stdio[3].write(`${JSON.stringify({ id: 1, method: 'Browser.getVersion' })}\0`);
  const ended = new Promise((resolve) => child.once('exit', (code, signal) => resolve(`ended with ${code ?? signal}`)));
  try {
    // Chromium writes this once a page of the app has been loaded.
    const up = async () => {
      for (let i = 0; i < 120 && child.exitCode === null && child.signalCode === null; i += 1) {
        if (fs.existsSync(path.join(data, 'Local Storage')) && (!windows || windows(child.pid) > 0)) return true;
        await sleep(250);
      }
      return false;
    };
    const isUp = await up();
    await sleep(1500);
    await look({ child, isUp: isUp && child.exitCode === null && child.signalCode === null, said: () => said, piped: () => piped });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await ended;
  }
}

await withApp({}, async ({ child, isUp, said }) => {
  check(isUp, 'the app opens its window', said().slice(-600));
  if (process.platform === 'win32') return;
  child.kill('SIGUSR1');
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
  await withApp({ args: ['-e', code], env: { ELECTRON_RUN_AS_NODE: '1' } }, () => undefined);
  check(!fs.existsSync(proof), 'ELECTRON_RUN_AS_NODE runs no foreign code');
  const hook = path.join(scratch, 'hook.cjs');
  fs.writeFileSync(hook, code);
  await withApp({ env: { NODE_OPTIONS: `--require ${hook}` } }, () => undefined);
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
if (process.platform === 'darwin' && signed) {
  const proof = path.join(scratch, 'injected');
  const source = path.join(scratch, 'inject.c');
  const lib = path.join(scratch, 'inject.dylib');
  fs.writeFileSync(source, `#include <stdio.h>\n__attribute__((constructor)) static void in(void) { FILE *f = fopen(${JSON.stringify(proof)}, "w"); if (f) fclose(f); }\n`);
  execFileSync('clang', ['-dynamiclib', '-arch', 'arm64', '-arch', 'x86_64', source, '-o', lib]);
  await withApp({ env: { DYLD_INSERT_LIBRARIES: lib } }, ({ isUp }) => {
    check(isUp && !fs.existsSync(proof), 'DYLD_INSERT_LIBRARIES loads no foreign library');
  });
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
console.log(failed ? `\n${failed} check(s) failed` : '\nAll doors are closed');
process.exit(failed ? 1 : 0);
