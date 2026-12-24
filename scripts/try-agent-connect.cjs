#!/usr/bin/env node
/**
 * Tries, on a Mac, how Cadence adds itself to Claude Code, Codex and Cursor: adds an entry called "cadence-trial" with
 * the code the app uses, looks whether it arrived, and removes it. The entry starts /usr/bin/true, which does nothing.
 * Needs no installed packages. Prints a short result without file contents or personal paths.
 *
 *   node scripts/try-agent-connect.cjs
 */
'use strict';

const { spawnSync, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { createAgentConnector } = require('../electron/agentAccess/connect/agents.cjs');
const { createClaudeProgram } = require('../electron/agentAccess/connect/claudeProgram.cjs');
const { scanToml } = require('../electron/agentAccess/connect/toml.cjs');

const NAME = 'cadence-trial';
const home = os.homedir();
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-trial-')));
const server = { command: '/usr/bin/true', args: ['mcp', path.join(work, 'clients', 'trial.json')] };
const connector = createAgentConnector({
  home,
  clientsDir: path.join(work, 'clients'),
  backupDir: path.join(work, 'backup'),
  ourCommands: () => [server.command],
  openLink: (url) => new Promise((resolve, reject) => execFile('/usr/bin/open', [url], (err) => (err ? reject(err) : resolve()))),
});

const textOf = (file) => {
  try {
    return fs.readFileSync(path.join(home, file), 'utf8');
  } catch {
    return null;
  }
};
const hash = (value) => (value === null ? 'none' : crypto.createHash('sha256').update(value).digest('hex').slice(0, 8));
/** The other servers of a settings file, as one comparable value. */
const others = {
  'claude-code': () => {
    const { [NAME]: _own, ...rest } = JSON.parse(textOf('.claude.json') ?? '{}').mcpServers ?? {};
    return JSON.stringify(rest);
  },
  codex: () => {
    const text = textOf('.codex/config.toml');
    return JSON.stringify(text === null ? null : (scanToml(text)?.filter((s) => s.path[1] !== NAME).map((s) => [s.path, s.value]) ?? 'cannot be read'));
  },
  cursor: () => {
    const { mcpServers = {}, ...rest } = JSON.parse(textOf('.cursor/mcp.json') ?? '{}');
    const { [NAME]: _own, ...servers } = mcpServers;
    return JSON.stringify([servers, rest]);
  },
};

async function tryAgent(kind, extra = () => []) {
  const out = [];
  const before = others[kind]();
  const wasFree = connector.entry(kind, NAME).state;
  if (wasFree !== 'free') return [`cannot start: entry is ${wasFree}`];
  let started = Date.now();
  const added = await connector.add(kind, NAME, server);
  out.push(`add: ${added.ok ? 'ok' : `${added.error}${added.detail ? ` (${added.detail})` : ''}`} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (added.ok) out.push(...extra());
  started = Date.now();
  const removed = await connector.remove(kind, NAME);
  out.push(`remove: ${removed.ok ? 'ok' : `LEFT, delete by hand: ${removed.byHand.text}`} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  out.push(`other entries unchanged: ${others[kind]() === before ? 'yes' : 'NO'}`);
  return out;
}

const version = (file, args) => {
  const r = spawnSync(file, args, { encoding: 'utf8', timeout: 20_000 });
  return r.error ? 'not in this terminal' : r.stdout.trim().split('\n')[0].slice(0, 60);
};

async function main() {
  if (process.platform !== 'darwin') throw new Error('This trial is for macOS.');
  const found = connector.found();
  console.log(`This adds an entry called "${NAME}" to ${found.join(', ') || 'no agent (none found)'} and removes it again.`);
  console.log('Nothing else in their settings is changed. Cursor opens and asks you to install it: say yes there.\n');
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    await new Promise((resolve) => rl.question('Press Enter to start. ', resolve));
    rl.close();
  }
  const report = [`--- cadence connect trial --- macOS ${version('/usr/bin/sw_vers', ['-productVersion'])}, node ${process.version}`];
  const add = (kind, lines) => report.push(`${kind}:`, ...lines.map((l) => `  ${l}`));

  if (found.includes('claude-code')) {
    const program = await createClaudeProgram({ home }).find();
    const lines = [`signed program: ${program ? program.replace(home, '~') : 'not found'}`];
    add('claude-code', lines.concat(await tryAgent('claude-code').catch((err) => [`error: ${err.message}`])));
  } else add('claude-code', ['not found']);

  if (found.includes('codex')) {
    const text = textOf('.codex/config.toml');
    const lines = await tryAgent('codex', () => {
      const r = spawnSync('codex', ['mcp', 'get', NAME], { encoding: 'utf8', timeout: 20_000 });
      return [`codex reads it: ${r.error ? 'no codex command in this terminal' : r.status === 0 && r.stdout.includes('/usr/bin/true') ? 'yes' : `NO (${(r.stderr || r.stdout).trim().slice(0, 200).replaceAll(home, '~')})`}`];
    }).catch((err) => [`error: ${err.message}`]);
    add('codex', [`version: ${version('codex', ['--version'])}`, ...lines, `file as before: ${hash(textOf('.codex/config.toml')) === hash(text) ? 'yes' : 'no'}`]);
  } else add('codex', ['not found']);

  if (found.includes('cursor')) {
    console.log('Waiting for you in Cursor (up to 3 minutes)…');
    add('cursor', await tryAgent('cursor').catch((err) => [`error: ${err.message}`]));
  } else add('cursor', ['not found']);

  const left = found.filter((kind) => connector.entry(kind, NAME).state !== 'free');
  report.push(`left behind: ${left.join(', ') || 'nothing'}`, '--- end ---');
  console.log(`\n${report.join('\n')}\n`);
  if (!left.length) fs.rmSync(work, { recursive: true, force: true });
  else console.log(`Copies of the changed files are in ${work}/backup`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
