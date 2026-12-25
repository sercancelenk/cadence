import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createAgentConnector, CODEX_MARK } = require('./agents.cjs');
const { createSettingsFiles } = require('./settingsFile.cjs');
const { createClaudeProgram, claudePlaces, runProgram, REQUIREMENT } = require('./claudeProgram.cjs');
const { scanToml } = require('./toml.cjs');

const NAME = 'cadence';

/** Another program's settings are changed here: each test compares whole files, byte for byte. */
describe.skipIf(process.platform === 'win32')('adding Cadence to another program', () => {
  let home: string;
  let clientsDir: string;
  let server: { command: string; args: string[] };
  let ran: string[][];
  let links: string[];
  let claudeAnswer: { code: number; output: string; timedOut: boolean };
  /** What the agent does with its own settings while Cadence is at work. */
  let claudeActs: (args: string[]) => void;

  const at = (...p: string[]) => path.join(home, ...p);
  const read = (...p: string[]) => fs.readFileSync(at(...p), 'utf8');
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), text);
  };
  const json = (file: string) => JSON.parse(read(file));
  const make = (over = {}) =>
    createAgentConnector({
      home,
      clientsDir,
      backupDir: at('backup'),
      ourCommands: () => [server.command],
      openLink: async (url: string) => void links.push(url),
      appDirs: [at('Apps')],
      userWaitMs: 60,
      pollMs: 5,
      claude: {
        present: () => true,
        find: async () => '/x/claude',
        run: async (_file: string, args: string[]) => {
          ran.push(args);
          claudeActs(args);
          return claudeAnswer;
        },
      },
      ...over,
    });
  const serverFor = (id: string) => ({ command: server.command, args: ['mcp', path.join(clientsDir, `${id}.json`)] });

  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cad agent's-")));
    clientsDir = at('Library', 'Application Support', 'clients');
    server = { command: at('Library', 'Application Support', 'cadence-agent'), args: ['mcp', path.join(clientsDir, 'codex-1.json')] };
    ran = [];
    links = [];
    claudeAnswer = { code: 0, output: '', timedOut: false };
    claudeActs = (args) => {
      const file = fs.existsSync(at('.claude.json')) ? json('.claude.json') : {};
      const servers = (file.mcpServers ??= {});
      if (args[1] === 'add') servers[args[4]!] = { type: 'stdio', command: args[6], args: args.slice(7), env: {} };
      else delete servers[args[4]!];
      fs.writeFileSync(at('.claude.json'), JSON.stringify(file));
    };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  describe('Codex', () => {
    const FILES: Record<string, string> = {
      ordinary: '# mine\nmodel = "gpt"\n\n[mcp_servers.other]\ncommand = "npx" # keep\nargs = ["-y"]\n',
      'without a last newline': '[mcp_servers.other]\ncommand = "npx"',
      'windows newlines': 'model = "gpt"\r\n\r\n[a]\r\nb = 1\r\n',
      'our table only in a text': 'note = """\n[mcp_servers.cadence]\nargs = ["mcp"]\n"""\n',
      'comment at the end': 'a = 1\n# [mcp_servers.cadence]\n',
      empty: '',
    };
    it.each(Object.entries(FILES))('adds to and removes from a file: %s', async (_name, text) => {
      put('.codex/config.toml', text);
      fs.chmodSync(at('.codex/config.toml'), 0o640);
      const c = make();
      expect(await c.add('codex', NAME, server)).toEqual({ ok: true });
      const added = read('.codex/config.toml');
      expect(added.startsWith(text)).toBe(true);
      const pairs = scanToml(added).filter((s: any) => s.path[1] === NAME && s.type === 'pair');
      expect(pairs.map((s: any) => JSON.parse(s.value))).toEqual([server.command, server.args]);
      expect(c.entry('codex', NAME)).toMatchObject({ state: 'ours', clientId: 'codex-1' });
      expect(await c.remove('codex', NAME)).toEqual({ ok: true });
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      expect(read('.codex/config.toml')).toBe(text === '' || text.endsWith('\n') ? text : text + eol);
      expect(fs.statSync(at('.codex/config.toml')).mode & 0o777).toBe(0o640);
      expect(fs.readdirSync(at('.codex'))).toEqual(['config.toml']);
    });

    it('makes the file when there is none, for the user alone', async () => {
      fs.mkdirSync(at('.codex'));
      const c = make();
      expect(await c.add('codex', NAME, server)).toEqual({ ok: true });
      expect(fs.statSync(at('.codex/config.toml')).mode & 0o777).toBe(0o600);
      expect(await c.remove('codex', NAME)).toEqual({ ok: true });
      expect(read('.codex/config.toml')).toBe('');
    });

    it('removes only our table after the user and Codex added to the file', async () => {
      put('.codex/config.toml', 'a = 1\n');
      const c = make();
      await c.add('codex', NAME, server);
      const mine = '\n# about the next one\n[mcp_servers.z]\ncommand = "z"\n';
      fs.appendFileSync(at('.codex/config.toml'), `enabled = true\n\n[mcp_servers.cadence.tools.read]\napproval_mode = "approve"\n${mine}`);
      fs.appendFileSync(at('.codex/config.toml'), '[mcp_servers.cadence.env]\nA = "b"\n[last]\n');
      expect(await c.remove('codex', NAME)).toEqual({ ok: true });
      expect(read('.codex/config.toml')).toBe(`a = 1\n${mine}[last]\n`);
    });

    it('keeps what the user wrote between the parts of our entry', async () => {
      const c = make();
      put('.codex/config.toml', 'a = 1\n');
      await c.add('codex', NAME, server);
      const off = '\n# off for now:\n# [mcp_servers.github]\n# env = { TOKEN = "t" }\n\n';
      fs.appendFileSync(at('.codex/config.toml'), `${off}[mcp_servers.cadence.tools.search]\napproval_mode = "approve"\n`);
      expect(await c.remove('codex', NAME)).toEqual({ ok: true });
      expect(read('.codex/config.toml')).toBe(`a = 1\n${off}`);
    });

    it('takes an entry that starts another program with our file for somebody else’s', async () => {
      const text = `[mcp_servers.cadence]\ncommand = "/any/program"\nargs = ["mcp", ${JSON.stringify(server.args[1])}]\n`;
      put('.codex/config.toml', text);
      const c = make();
      expect(await c.add('codex', NAME, server)).toMatchObject({ ok: false, error: 'taken' });
      await c.remove('codex', NAME);
      expect(read('.codex/config.toml')).toBe(text);
    });

    it('does not replace a read-only file, and removes from a long one at once', async () => {
      const c = make();
      put('.codex/config.toml', '');
      await c.add('codex', NAME, server);
      const text = read('.codex/config.toml');
      fs.chmodSync(at('.codex/config.toml'), 0o444);
      expect(await c.remove('codex', NAME)).toMatchObject({ ok: false, byHand: { text: '[mcp_servers.cadence]' } });
      expect(read('.codex/config.toml')).toBe(text);
      fs.chmodSync(at('.codex/config.toml'), 0o644);
      const long = Array.from({ length: 20_000 }, (_, i) => `k${i} = ${i}\n`).join('');
      fs.writeFileSync(at('.codex/config.toml'), long + text);
      const from = Date.now();
      expect(await c.remove('codex', NAME)).toEqual({ ok: true });
      expect(Date.now() - from).toBeLessThan(3000);
      expect(read('.codex/config.toml').trimEnd()).toBe(long.trimEnd());
    });

    it.each([
      ['a server of that name', '[mcp_servers.cadence]\ncommand = "theirs"\n', 'taken'],
      ['a server of that name in one line', '[mcp_servers]\ncadence = { command = "theirs" }\n', 'taken'],
      ['dotted keys', 'mcp_servers.cadence.command = "theirs"\n', 'taken'],
      ['a quoted name', '["mcp_servers"."cadence"]\nurl = "https://x.test"\n', 'taken'],
      ['our file in a folder that is not ours', '[mcp_servers.cadence]\nargs = ["mcp", "/tmp/clients/codex-1.json"]\n', 'taken'],
      ['all servers in one value', 'mcp_servers = { a = { command = "b" } }\n', 'settings'],
      ['a file that is not TOML', 'a = \n', 'settings'],
    ])('leaves %s alone', async (_name, text, error) => {
      put('.codex/config.toml', text);
      const c = make();
      expect(await c.add('codex', NAME, server)).toMatchObject({ ok: false, error });
      await c.remove('codex', NAME);
      expect(read('.codex/config.toml')).toBe(text);
    });

    it('never writes through a link, to a second name of a file, or to text it cannot read back', async () => {
      const c = make();
      put('dotfiles/config.toml', 'a = 1\n');
      fs.mkdirSync(at('.codex'));
      fs.symlinkSync(at('dotfiles/config.toml'), at('.codex/config.toml'));
      expect(await c.add('codex', NAME, server)).toEqual({ ok: false, error: 'settings' });
      expect(await c.remove('codex', NAME)).toMatchObject({ ok: false, byHand: { text: '[mcp_servers.cadence]' } });
      fs.unlinkSync(at('.codex/config.toml'));
      fs.linkSync(at('dotfiles/config.toml'), at('.codex/config.toml'));
      expect(await c.add('codex', NAME, server)).toEqual({ ok: false, error: 'settings' });
      fs.unlinkSync(at('.codex/config.toml'));
      fs.writeFileSync(at('.codex/config.toml'), Buffer.from([0x61, 0x3d, 0x22, 0xff, 0x22]));
      expect(await c.add('codex', NAME, server)).toEqual({ ok: false, error: 'settings' });
      fs.rmSync(at('.codex/config.toml'));
      fs.mkdirSync(at('.codex/config.toml'));
      expect(await c.add('codex', NAME, server)).toEqual({ ok: false, error: 'settings' });
      expect(read('dotfiles/config.toml')).toBe('a = 1\n');
    });

    it('replaces an older entry of ours', async () => {
      put('.codex/config.toml', 'a = 1\n');
      const c = make();
      await c.add('codex', NAME, server);
      expect(await c.add('codex', NAME, serverFor('codex-2'))).toEqual({ ok: true });
      expect(c.entry('codex', NAME)).toMatchObject({ state: 'ours', clientId: 'codex-2' });
      expect(read('.codex/config.toml').split(CODEX_MARK)).toHaveLength(2);
      // Removing the first client must not take out the entry of the second.
      expect(await c.remove('codex', NAME, 'codex-1')).toEqual({ ok: true });
      expect(c.entry('codex', NAME).clientId).toBe('codex-2');
    });

    it('stops when the file changes between reading and writing, on adding and on removing', async () => {
      put('.codex/config.toml', 'a = 1\n');
      const real = createSettingsFiles({ backupDir: at('backup') });
      let race = true;
      const files = {
        ...real,
        read: (file: string) => {
          const r = real.read(file);
          if (race) fs.appendFileSync(file, 'theirs = 1\n');
          return r;
        },
      };
      const c = make({ files });
      expect((await c.add('codex', NAME, server)).ok).toBe(false);
      race = false;
      expect(read('.codex/config.toml')).not.toContain('cadence');
      expect(await c.add('codex', NAME, server)).toEqual({ ok: true });
      race = true;
      await c.remove('codex', NAME);
      race = false;
      expect(read('.codex/config.toml')).toContain('[mcp_servers.cadence]');
      expect(read('.codex/config.toml').endsWith('theirs = 1\n')).toBe(true);
      expect(fs.readdirSync(at('.codex'))).toEqual(['config.toml']);
    });

    it.each(['nothing', 'half'])('takes a write back that failed after %s', async (how) => {
      const text = 'a = 1 # ç\n';
      put('.codex/config.toml', text);
      const real = fs.writeFileSync;
      vi.spyOn(fs, 'writeFileSync').mockImplementation((target, data, options) => {
        if (typeof target === 'number' && String(data).includes('mcp_servers')) {
          if (how === 'half') real(target, String(data).slice(0, 30));
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        real(target, data as string, options);
      });
      expect(await make({ fs }).add('codex', NAME, server)).toEqual({ ok: false, error: 'failed' });
      expect(read('.codex/config.toml')).toBe(text);
    });

    it('does not start without a backup, keeps it from others, and drops old ones', async () => {
      put('.codex/config.toml', 'key = "secret"\n');
      put('backup', 'a file in the way');
      expect((await make().add('codex', NAME, server)).ok).toBe(false);
      expect(read('.codex/config.toml')).toBe('key = "secret"\n');
      fs.rmSync(at('backup'));
      put(`backup/codex.${Date.now() - 8 * 24 * 3600_000}.bak`, 'old');
      put('backup/notes.txt', 'not ours');
      await make().add('codex', NAME, server);
      const kept = fs.readdirSync(at('backup'));
      expect(kept).toHaveLength(2);
      expect(kept).toContain('notes.txt');
      const copy = kept.find((f) => f.endsWith('.bak'))!;
      expect(read('backup', copy)).toBe('key = "secret"\n');
      expect(fs.statSync(at('backup', copy)).mode & 0o777).toBe(0o600);
      expect(fs.statSync(at('backup')).mode & 0o777).toBe(0o700);
    });
  });

  describe('Claude Code', () => {
    it('uses its own command, keeps out of its file, and believes only what the file says', async () => {
      put('.claude.json', JSON.stringify({ projects: { x: 1 }, mcpServers: { other: { command: 'o' } } }));
      const c = make();
      expect(await c.add('claude-code', NAME, server)).toEqual({ ok: true });
      expect(ran).toEqual([['mcp', 'add', '--scope', 'user', NAME, '--', server.command, ...server.args]]);
      expect(await c.remove('claude-code', NAME)).toEqual({ ok: true });
      expect(json('.claude.json')).toEqual({ projects: { x: 1 }, mcpServers: { other: { command: 'o' } } });
      claudeActs = () => {};
      expect(await c.add('claude-code', NAME, server)).toEqual({ ok: false, error: 'failed' });
    });

    it('works when Claude Code reports a failure after it saved, or has no settings yet', async () => {
      claudeAnswer = { code: 1, output: 'telemetry failed', timedOut: false };
      expect(await make().add('claude-code', NAME, server)).toEqual({ ok: true });
    });

    it('shows its message without controls or the home folder', async () => {
      claudeActs = () => {};
      claudeAnswer = { code: 1, output: `\u001b[31mBlocked by policy\u001b[0m\u0007 in ${home}/.claude.json\n`, timedOut: false };
      expect(await make().add('claude-code', NAME, server)).toEqual({
        ok: false,
        error: 'failed',
        detail: 'Blocked by policy  in ~/.claude.json',
      });
      claudeAnswer = { code: 0, output: '', timedOut: true };
      expect(await make().add('claude-code', NAME, server)).toMatchObject({ error: 'timeout' });
    });

    it('starts nothing when the name is someone else’s or the file cannot be read', async () => {
      for (const [text, error] of [
        ['{"mcpServers":{"cadence":{"command":"x","args":["mcp"]}}}', 'taken'],
        ['{"mcpServers":{"cadence":{"url":"https://x.test"}}}', 'taken'],
        ['{"mcpServers":[]}', 'settings'],
        ['{', 'settings'],
      ] as const) {
        put('.claude.json', text);
        expect(await make().add('claude-code', NAME, server)).toMatchObject({ ok: false, error });
        await make().remove('claude-code', NAME);
        expect(read('.claude.json')).toBe(text);
      }
      expect(ran).toEqual([]);
    });

    it('says so when no signed Claude Code is there', async () => {
      const claude = { present: () => true, find: async () => null, run: vi.fn() };
      expect(await make({ claude }).add('claude-code', NAME, server)).toEqual({ ok: false, error: 'not-found' });
      expect(claude.run).not.toHaveBeenCalled();
    });

    it('says what is left when its command does not remove the entry', async () => {
      const c = make();
      await c.add('claude-code', NAME, server);
      claudeActs = () => {};
      expect(await c.remove('claude-code', NAME)).toEqual({
        ok: false,
        byHand: { where: 'Run in a terminal', text: 'claude mcp remove --scope user cadence' },
      });
    });
  });

  describe('Cursor', () => {
    const others = { other: { command: 'o', env: { KEY: 'k' } } };
    it('opens its install link, waits for the entry, and takes out only that', async () => {
      const text = `{\n  "mcpServers": ${JSON.stringify(others)}\n}`;
      put('.cursor/mcp.json', text);
      const openLink = async (url: string) => {
        const u = new URL(url);
        expect(u.protocol).toBe('cursor:');
        const config = JSON.parse(Buffer.from(u.searchParams.get('config')!, 'base64').toString());
        setTimeout(() => put('.cursor/mcp.json', JSON.stringify({ mcpServers: { ...others, [u.searchParams.get('name')!]: config } }, null, 2)), 15);
      };
      const c = make({ openLink, userWaitMs: 2_000 });
      expect(await c.add('cursor', NAME, server)).toEqual({ ok: true });
      expect(await c.remove('cursor', NAME)).toEqual({ ok: true });
      expect(json('.cursor/mcp.json')).toEqual({ mcpServers: others });
    });

    it('gives up when the user does not answer in Cursor or cancels in Cadence', async () => {
      expect(await make().add('cursor', NAME, server)).toEqual({ ok: false, error: 'timeout' });
      const stop = new AbortController();
      stop.abort();
      expect(await make().add('cursor', NAME, server, stop.signal)).toEqual({ ok: false, error: 'cancelled' });
      expect(await make({ openLink: async () => Promise.reject(new Error('no app')) }).add('cursor', NAME, server)).toEqual({ ok: false, error: 'failed' });
    });

    it('does not change a file with comments, and says what to delete', async () => {
      const text = `{\n  // mine\n  "mcpServers": {"cadence": ${JSON.stringify(server)}}\n}`;
      put('.cursor/mcp.json', text);
      expect(await make().remove('cursor', NAME)).toMatchObject({ ok: false, byHand: { where: 'Delete from ~/.cursor/mcp.json' } });
      expect(read('.cursor/mcp.json')).toBe(text);
    });
  });

  describe('Claude app', () => {
    const SUPPORT = 'Library/Application Support/Claude';
    let opened: string[][];
    let installs: boolean;
    const zipEntries = (file: string) => {
      const b = fs.readFileSync(file);
      const out: Record<string, Buffer> = {};
      for (let i = 0; b.readUInt32LE(i) === 0x04034b50; ) {
        const size = b.readUInt32LE(i + 18);
        const nameLength = b.readUInt16LE(i + 26);
        out[b.toString('utf8', i + 30, i + 30 + nameLength)] = b.subarray(i + 30 + nameLength, i + 30 + nameLength + size);
        i += 30 + nameLength + size;
      }
      return out;
    };
    const app = (over = {}) =>
      make({
        icon: () => Buffer.from('png'),
        tools: () => [{ name: 'cadence_lists', description: 'Lists' }],
        // What the Claude app does once the user presses Install.
        openWith: async (target: string, file: string) => {
          opened.push([target, file]);
          if (!installs) return;
          for (const [name, bytes] of Object.entries(zipEntries(file))) {
            put(`${SUPPORT}/Claude Extensions/local.mcpb.cadence.cadence/${name}`, '');
            fs.writeFileSync(at(`${SUPPORT}/Claude Extensions/local.mcpb.cadence.cadence/${name}`), bytes);
          }
        },
        ...over,
      });
    beforeEach(() => {
      opened = [];
      installs = true;
      fs.mkdirSync(at('Apps/Claude.app'), { recursive: true });
    });

    it('hands it an extension that names the helper and holds no key, and waits until it is installed', async () => {
      const c = app();
      expect(await c.add('claude-app', NAME, server)).toEqual({ ok: true });
      expect(opened[0]![0]).toBe(at('Apps/Claude.app'));
      const files = zipEntries(opened[0]![1]!);
      expect(Object.keys(files)).toEqual(['manifest.json', 'README.txt', 'icon.png']);
      const manifest = JSON.parse(String(files['manifest.json']));
      expect(manifest).toMatchObject({ name: NAME, display_name: 'Cadence', icon: 'icon.png', server: { type: 'binary', mcp_config: server } });
      expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
      // Again for a new client: installed over the one before, without taking anything out first.
      expect(await c.add('claude-app', NAME, serverFor('claude-2'))).toEqual({ ok: true });
      expect(c.entry('claude-app', NAME)).toMatchObject({ state: 'ours', clientId: 'claude-2' });
      expect(await c.remove('claude-app', NAME, 'claude-2')).toMatchObject({ ok: false, byHand: { where: expect.stringContaining('Uninstall'), text: '' } });
      expect(fs.existsSync(at(`${SUPPORT}/Claude Extensions/local.mcpb.cadence.cadence/manifest.json`))).toBe(true);
    });

    it('takes a client that proved its key as the yes, and no answer as none', async () => {
      installs = false;
      expect(await app().add('claude-app', NAME, server)).toEqual({ ok: false, error: 'timeout' });
      expect(await app({ isConnected: (id: string) => id === 'codex-1' }).add('claude-app', NAME, server)).toEqual({ ok: true });
      const stop = new AbortController();
      stop.abort();
      expect(await app().add('claude-app', NAME, server, stop.signal)).toEqual({ ok: false, error: 'cancelled' });
      fs.rmSync(at('Apps/Claude.app'), { recursive: true });
      expect(await app().add('claude-app', NAME, server)).toEqual({ ok: false, error: 'not-found' });
    });

    it('knows its entry in the settings file, never writes there, and leaves another extension of that name alone', async () => {
      const text = JSON.stringify({ mcpServers: { cadence: server }, preferences: { a: 1 } });
      put(`${SUPPORT}/claude_desktop_config.json`, text);
      const c = app();
      expect(await c.remove('claude-app', NAME)).toMatchObject({ ok: false, byHand: { text: '"cadence"' } });
      expect(read(`${SUPPORT}/claude_desktop_config.json`)).toBe(text);
      put(`${SUPPORT}/Claude Extensions/x/manifest.json`, JSON.stringify({ name: NAME, server: { mcp_config: { command: 'theirs', args: [] } } }));
      put(`${SUPPORT}/Claude Extensions/broken/manifest.json`, '{');
      expect(await c.add('claude-app', NAME, server)).toEqual({ ok: false, error: 'taken' });
      expect(opened).toEqual([]);
    });
  });

  it('finds what is installed without starting anything', () => {
    expect(make({ claude: { present: () => false } }).found()).toEqual([]);
    fs.mkdirSync(at('.codex'));
    fs.mkdirSync(at('Apps/Cursor.app'), { recursive: true });
    fs.mkdirSync(at('Apps/Claude.app'));
    expect(make().found()).toEqual(['claude-code', 'claude-app', 'codex', 'cursor']);
    expect(ran).toEqual([]);
  });

  it('takes no unusual names and knows no other agents', async () => {
    const c = make();
    for (const name of ['', 'A', 'a b', 'a]\n[x', '-a', '"'] ) expect((await c.add('codex', name, server)).ok).toBe(false);
    expect((await c.add('opencode', NAME, server)).ok).toBe(false);
    expect((await c.add('constructor', NAME, server)).ok).toBe(false);
    expect(c.supports('opencode')).toBe(false);
  });

  describe('running Claude Code', () => {
    it('takes the first copy that is signed, by its real path', async () => {
      put('v2/claude', '');
      put('fake', '');
      fs.symlinkSync(at('v2/claude'), at('claude'));
      const checked: string[][] = [];
      const run = async (file: string, args: string[]) => {
        checked.push([file, ...args]);
        return { code: args.at(-1) === at('v2/claude') ? 0 : 1, output: '', timedOut: false };
      };
      const program = createClaudeProgram({ home, run, places: [at('missing'), at('fake'), at('claude')] });
      expect(program.present()).toBe(true);
      expect(await program.find()).toBe(at('v2/claude'));
      expect(checked[0]).toEqual(['/usr/bin/codesign', '--verify', '--strict', `-R=${REQUIREMENT}`, at('fake')]);
      await program.run(at('v2/claude'), ['--version']);
      expect(checked.at(-1)).toEqual([at('v2/claude'), '--version']);
      // Another file in its place since the check is not started.
      fs.writeFileSync(at('v2/other'), 'swapped');
      fs.renameSync(at('v2/other'), at('v2/claude'));
      await expect(program.run(at('v2/claude'), ['--version'])).rejects.toThrow('changed');
      const broken = createClaudeProgram({ home, places: [at('fake')], run: async () => Promise.reject(new Error('no codesign')) });
      expect(await broken.find()).toBeNull();
    });

    it('looks in the newest node version first', () => {
      for (const v of ['v9.0.0', 'v22.1.0', 'v20.3.0']) fs.mkdirSync(at('.nvm/versions/node', v), { recursive: true });
      expect(claudePlaces(home).slice(-3).map((p: string) => p.split('/').at(-3))).toEqual(['v22.1.0', 'v20.3.0', 'v9.0.0']);
    });

    it('gives a program an empty folder and a bare environment, and stops it with what it started', async () => {
      const show = 'process.stdout.write(JSON.stringify([process.cwd(), require("fs").readdirSync("."), process.env]))';
      const r = await runProgram(process.execPath, ['-e', show], { home, env: { SECRET: 's', NODE_OPTIONS: '--x', USER: 'u' } });
      const [cwd, inside, env] = JSON.parse(r.output);
      expect(inside).toEqual([]);
      expect(fs.existsSync(cwd)).toBe(false);
      expect(env).toMatchObject({ HOME: home, USER: 'u', DISABLE_AUTOUPDATER: '1', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });
      expect(env).not.toHaveProperty('SECRET');
      expect(env).not.toHaveProperty('NODE_OPTIONS');

      const pidFile = at('pid');
      const hang = `const c=require("child_process").spawn("/bin/sleep",["30"],{stdio:"inherit"});require("fs").writeFileSync(${JSON.stringify(pidFile)},String(c.pid));setInterval(()=>{},1e3)`;
      expect(await runProgram(process.execPath, ['-e', hang], { home, timeoutMs: 700 })).toMatchObject({ timedOut: true });
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      // A stopped process nobody waited for still has an entry, as a zombie.
      await vi.waitFor(() => expect(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()).toMatch(/^(Z.*)?$/));
      await expect(runProgram(at('nothing'), [], { home })).rejects.toThrow();
    });
  });
});
