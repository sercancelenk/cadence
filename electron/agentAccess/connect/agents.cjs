'use strict';

/**
 * Adds Cadence to an AI agent's own settings and takes it out again, on the user's click only.
 *
 *   Claude Code  its own command. `~/.claude.json` also holds its state and is rewritten while it runs, so it is only read.
 *   Codex        one table at the end of `~/.codex/config.toml`, which its terminal, editor and desktop versions share.
 *   Claude app   an extension it installs after asking the user (claudeApp.cjs). Only the user can uninstall it.
 *   Cursor       its install link; Cursor asks the user itself. Removal takes one entry out of `~/.cursor/mcp.json`.
 *
 * An entry is Cadence's when it starts the helper with one of our client files. Any other entry of the same name is
 * never touched. Success is what the settings say afterwards, not what a program or a write reported.
 */

const nodeFs = require('fs');
const path = require('path');
const { createSettingsFiles } = require('./settingsFile.cjs');
const { createClaudeProgram } = require('./claudeProgram.cjs');
const { createClaudeApp } = require('./claudeApp.cjs');
const { removeJsonMember } = require('./json.cjs');
const { scanToml, parseString, parseStringArray, startsWithPath } = require('./toml.cjs');

const NAME_RE = /^[a-z][a-z0-9-]{0,40}$/;
const CODEX_MARK = '# Added by Cadence. Disconnect in Cadence to remove it.';
/** How long the user has to say yes in the other program. */
const USER_WAIT_MS = 3 * 60_000;
const POLL_MS = 700;
/** Claude Code's file grows with its state. */
const MAX_CLAUDE_JSON = 200 * 1024 * 1024;

const quote = (value) => `'${value.replace(/'/g, `'\\''`)}'`;
/** What another program printed, for the screen: no colors or controls, home folder shortened, one paragraph. */
const readable = (text, home) =>
  text
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ')
    .split(home)
    .join('~')
    .trim()
    .slice(0, 500);

/**
 * @typedef {{ command: string; args: string[] }} Server
 * @typedef {{ state: 'free' } | { state: 'ours'; clientId: string } | { state: 'taken' } | { state: 'unknown' }} Entry
 *   unknown: the settings cannot be read or are written in a way Cadence does not change.
 * @typedef {{ ok: true } | { ok: false; error: 'taken' | 'settings' | 'not-found' | 'failed' | 'timeout' | 'cancelled'; detail?: string }} Outcome
 * @param {{
 *   home: string;
 *   clientsDir: string;
 *   backupDir: string;
 *   openLink: (url: string) => Promise<void>;
 *   openWith: (app: string, file: string) => Promise<void>;
 *   icon?: () => Buffer | null;
 *   tools?: () => { name: string; description: string }[];
 *   isConnected?: (clientId: string) => boolean;
 *   appDirs?: string[];
 *   fs?: typeof nodeFs;
 *   claude?: ReturnType<typeof createClaudeProgram>;
 *   files?: ReturnType<typeof createSettingsFiles>;
 *   userWaitMs?: number;
 *   pollMs?: number;
 * }} deps clientsDir: where our client files are; an entry that points there is ours.
 *   isConnected: whether that client has proved its key just now.
 */
function createAgentConnector(deps) {
  const { home } = deps;
  const fs = deps.fs ?? nodeFs;
  const claude = deps.claude ?? createClaudeProgram({ home, fs });
  const files = deps.files ?? createSettingsFiles({ backupDir: deps.backupDir, fs });
  const appDirs = deps.appDirs ?? ['/Applications', path.join(home, 'Applications')];
  const claudeApp = createClaudeApp({
    home,
    workDir: path.dirname(deps.clientsDir),
    appDirs,
    icon: deps.icon ?? (() => null),
    tools: deps.tools ?? (() => []),
    openWith: deps.openWith,
    fs,
  });
  const claudeJson = path.join(home, '.claude.json');
  const codexToml = path.join(home, '.codex', 'config.toml');
  const cursorJson = path.join(home, '.cursor', 'mcp.json');

  /** @returns {Entry} */
  function whose(command, args) {
    if (!deps.ourCommands().includes(command)) return { state: 'taken' };
    if (!Array.isArray(args) || args.length !== 2 || args[0] !== 'mcp' || typeof args[1] !== 'string') return { state: 'taken' };
    if (path.dirname(args[1]) !== deps.clientsDir || !args[1].endsWith('.json')) return { state: 'taken' };
    return { state: 'ours', clientId: path.basename(args[1], '.json'), command };
  }

  /** @returns {Entry} */
  function jsonEntry(text, name) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      return { state: 'unknown' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { state: 'unknown' };
    const servers = raw.mcpServers;
    if (servers === undefined) return { state: 'free' };
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return { state: 'unknown' };
    return Object.hasOwn(servers, name) ? whose(servers[name]?.command, servers[name]?.args) : { state: 'free' };
  }

  /** @returns {Entry} */
  function tomlEntry(text, name) {
    const statements = scanToml(text);
    if (!statements) return { state: 'unknown' };
    const own = statements.filter((s) => startsWithPath(s.path, ['mcp_servers', name]));
    if (own.length) {
      const value = (key) => own.find((s) => s.type === 'pair' && s.path.length === 3 && s.path[2] === key)?.value;
      return whose(parseStringArray(`[${value('command') ?? ''}]`)?.[0], parseStringArray(value('args') ?? ''));
    }
    // `mcp_servers = { … }` in one piece: a table added at the end would make the file invalid.
    const closed = statements.some((s) => s.path.length === 1 && s.path[0] === 'mcp_servers' && s.type !== 'table');
    return { state: closed ? 'unknown' : 'free' };
  }

  function fileEntry(file, parse, name) {
    const r = files.read(file);
    if (r.state === 'missing') return { state: 'free' };
    return r.state === 'ok' ? parse(r.text, name) : { state: 'unknown' };
  }

  /** @returns {Entry} */
  function claudeEntry(name) {
    try {
      // Only read, so a link is fine.
      if (fs.statSync(claudeJson).size > MAX_CLAUDE_JSON) return { state: 'unknown' };
      return jsonEntry(fs.readFileSync(claudeJson, 'utf8'), name);
    } catch (err) {
      return { state: err && err.code === 'ENOENT' ? 'free' : 'unknown' };
    }
  }

  // ---------- Codex ----------

  const codexBlock = (name, server) =>
    [CODEX_MARK, `[mcp_servers.${name}]`, `command = ${JSON.stringify(server.command)}`, `args = [${server.args.map((a) => JSON.stringify(a)).join(', ')}]`, ''];

  function codexAdd(name, server) {
    const before = files.read(codexToml);
    if (before.state === 'refused') return { ok: false, error: 'settings' };
    if (before.state === 'missing') {
      fs.mkdirSync(path.dirname(codexToml), { recursive: true });
      files.create(codexToml, codexBlock(name, server).join('\n'));
      return { ok: true };
    }
    const eol = before.text.includes('\r\n') ? '\r\n' : '\n';
    const gap = before.text === '' ? '' : (before.text.endsWith('\n') ? '' : eol) + eol;
    const addition = gap + codexBlock(name, server).join(eol);
    const was = scanToml(before.text);
    const next = scanToml(before.text + addition);
    // The file as it will be must hold everything it held, in the same places, and ours after it.
    if (!was || !next || !was.every((s, i) => next[i].start === s.start && next[i].value === s.value)) return { ok: false, error: 'settings' };
    return files.append('codex', codexToml, before, addition) ? { ok: true } : { ok: false, error: 'failed', detail: 'Its settings changed at the same moment.' };
  }

  function withoutTomlTable(text, name) {
    const all = scanToml(text);
    if (!all) return null;
    const prefix = ['mcp_servers', name];
    const isOwn = (s) => startsWithPath(s.path, prefix);
    let next = '';
    let at = 0;
    for (let i = 0; i < all.length; i += 1) {
      if (!isOwn(all[i])) continue;
      let last = i;
      // Only empty lines between two of ours go with them; a comment there is the user's.
      while (last + 1 < all.length && isOwn(all[last + 1]) && text.slice(all[last].end, all[last + 1].start).trim() === '') last += 1;
      let from = text.lastIndexOf('\n', all[i].start - 1) + 1;
      const above = text.slice(0, from);
      const mark = /(?:^|\n)(# Added by Cadence\.[^\n]*\n)$/.exec(above);
      if (mark) {
        from -= mark[1].length;
        // The empty line that was added with it.
        const gap = /\n(\r?\n)$/.exec(text.slice(0, from));
        if (gap) from -= gap[1].length;
      }
      next += text.slice(at, from);
      at = all[last].end;
      i = last;
    }
    next += text.slice(at);
    const left = scanToml(next);
    const others = all.filter((x) => !isOwn(x));
    const same = (s, i) => {
      const o = others[i];
      return o && o.type === s.type && o.value === s.value && o.path.join('\0') === s.path.join('\0');
    };
    return left && left.length === others.length && left.every(same) ? next : null;
  }

  function fileRemove(label, file, name, without) {
    const before = files.read(file);
    if (before.state !== 'ok') return;
    const next = without(before.text, name);
    if (next !== null) files.replace(label, file, before, next);
  }

  // ---------- Claude Code ----------

  async function claudeRun(args) {
    const program = await claude.find();
    if (!program) return { ok: false, error: 'not-found' };
    try {
      const r = await claude.run(program, args);
      if (r.timedOut) return { ok: false, error: 'timeout' };
      return r.code === 0 ? { ok: true } : { ok: false, error: 'failed', detail: readable(r.output, home) };
    } catch {
      return { ok: false, error: 'not-found' };
    }
  }

  // ---------- Cursor ----------

  function cursorLink(name, server) {
    const config = Buffer.from(JSON.stringify({ command: server.command, args: server.args }), 'utf8').toString('base64');
    return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(config)}`;
  }

  /** The other program asks the user; this waits for the answer to show. */
  async function untilAdded(kind, name, server, signal) {
    const until = Date.now() + (deps.userWaitMs ?? USER_WAIT_MS);
    while (Date.now() < until) {
      if (signal?.aborted) return { ok: false, error: 'cancelled' };
      if (isEntryFor(kind, name, server)) return { ok: true };
      await new Promise((resolve) => setTimeout(resolve, deps.pollMs ?? POLL_MS));
    }
    return { ok: false, error: 'timeout' };
  }

  async function cursorAdd(name, server, signal) {
    await deps.openLink(cursorLink(name, server));
    return untilAdded('cursor', name, server, signal);
  }

  // ---------- Claude app ----------

  /** @returns {Entry} */
  function claudeAppEntry(name) {
    const found = claudeApp.installed(name);
    return found ? whose(found.server.command, found.server.args) : { state: 'free' };
  }

  async function claudeAppAdd(name, server, signal) {
    const offered = await claudeApp.offer(name, server);
    return offered.ok ? untilAdded('claude-app', name, server, signal) : offered;
  }

  // ---------- All ----------

  const AGENTS = {
    'claude-code': {
      found: () => claude.present(),
      where: 'Claude Code’s own command',
      entry: claudeEntry,
      text: (name, s) => `claude mcp add --scope user ${name} -- ${quote(s.command)} ${s.args.map(quote).join(' ')}`,
      add: (name, s) => claudeRun(['mcp', 'add', '--scope', 'user', name, '--', s.command, ...s.args]),
      remove: (name) => claudeRun(['mcp', 'remove', '--scope', 'user', name]),
      byHand: (name) => ({ where: 'Run in a terminal', text: `claude mcp remove --scope user ${name}` }),
    },
    'claude-app': {
      found: () => claudeApp.found(),
      where: 'The Claude app asks you to install it',
      entry: claudeAppEntry,
      text: (name, s) => JSON.stringify({ [name]: { command: s.command, args: s.args } }, null, 2),
      add: claudeAppAdd,
      // It asks the user, and installs a newer one over an older one.
      replaces: true,
      remove: async () => {},
      byHand: (name) =>
        claudeApp.installed(name)?.by === 'file'
          ? { where: 'Delete from claude_desktop_config.json (Settings > Developer > Edit Config)', text: `"${name}"` }
          : { where: 'Uninstall Cadence in its Settings, under Extensions', text: '' },
    },
    codex: {
      found: () => fs.existsSync(path.dirname(codexToml)) || appDirs.some((dir) => fs.existsSync(path.join(dir, 'ChatGPT.app'))),
      where: '~/.codex/config.toml',
      entry: (name) => fileEntry(codexToml, tomlEntry, name),
      text: (name, s) => codexBlock(name, s).join('\n').trimEnd(),
      add: async (name, s) => codexAdd(name, s),
      remove: async (name) => fileRemove('codex', codexToml, name, withoutTomlTable),
      byHand: (name) => ({ where: 'Delete from ~/.codex/config.toml', text: `[mcp_servers.${name}]` }),
    },
    cursor: {
      found: () => appDirs.some((dir) => fs.existsSync(path.join(dir, 'Cursor.app'))),
      where: 'Cursor asks you to install it',
      entry: (name) => fileEntry(cursorJson, jsonEntry, name),
      text: (name, s) => JSON.stringify({ [name]: { command: s.command, args: s.args } }, null, 2),
      add: cursorAdd,
      remove: async (name) => fileRemove('cursor', cursorJson, name, (text, n) => removeJsonMember(text, ['mcpServers', n])),
      byHand: (name) => ({ where: 'Delete from ~/.cursor/mcp.json', text: `"${name}"` }),
    },
  };

  const agent = (kind) => (Object.hasOwn(AGENTS, kind) ? AGENTS[kind] : null);

  function isEntryFor(kind, name, server) {
    const e = agent(kind).entry(name);
    const id = path.basename(server.args[1], '.json');
    // The Claude app starts an extension as soon as it is installed: that proves it, wherever the app keeps it.
    if (kind === 'claude-app' && deps.isConnected?.(id)) return true;
    return e.state === 'ours' && e.clientId === id && e.command === server.command;
  }

  /** Adding never throws: a file or program that fails is an answer. @returns {Promise<Outcome>} */
  async function add(kind, name, server, signal) {
    const a = agent(kind);
    if (!a || !NAME_RE.test(name)) return { ok: false, error: 'settings' };
    try {
      const now = a.entry(name);
      if (now.state === 'taken') return { ok: false, error: 'taken' };
      if (now.state === 'unknown') return { ok: false, error: 'settings' };
      if (isEntryFor(kind, name, server)) return { ok: true };
      if (now.state === 'ours' && !a.replaces && !(await remove(kind, name)).ok) return { ok: false, error: 'settings' };
      const done = await a.add(name, server, signal);
      if (isEntryFor(kind, name, server)) return { ok: true };
      return done.ok ? { ok: false, error: 'failed' } : done;
    } catch {
      return isEntryFor(kind, name, server) ? { ok: true } : { ok: false, error: 'failed' };
    }
  }

  /**
   * Takes out the entry of this name if it is ours, or only that of one client.
   * @returns {Promise<{ ok: true } | { ok: false; byHand: { where: string; text: string } }>} byHand: what is left to delete
   */
  async function remove(kind, name, clientId) {
    const a = agent(kind);
    if (!a || !NAME_RE.test(name)) return { ok: true };
    const isLeft = () => {
      const e = a.entry(name);
      return e.state === 'unknown' || (e.state === 'ours' && (clientId === undefined || e.clientId === clientId));
    };
    try {
      if (a.entry(name).state === 'ours' && isLeft()) await a.remove(name);
    } catch {
      /* what the settings say now is the answer */
    }
    return isLeft() ? { ok: false, byHand: a.byHand(name) } : { ok: true };
  }

  return {
    supports: (kind) => agent(kind) !== null,
    found: () => Object.keys(AGENTS).filter((kind) => AGENTS[kind].found()),
    entry: (kind, name) => agent(kind)?.entry(name) ?? { state: 'unknown' },
    describe: (kind, name, server) => ({ where: agent(kind).where, text: agent(kind).text(name, server) }),
    add,
    remove,
    pruneBackups: files.pruneBackups,
  };
}

module.exports = { createAgentConnector, CODEX_MARK };
