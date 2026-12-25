'use strict';

/**
 * The Claude desktop app's chats. Cadence makes a desktop extension (.mcpb: a zip with a manifest and an icon) and opens
 * it with the Claude app, which shows its own install screen and asks the user. The extension holds no key and no
 * program: its manifest names the helper link and the client file, like the entries of the other agents.
 *
 * Its folder is only read. Cadence cannot uninstall an extension, so the user does that after a disconnect.
 */

const path = require('path');
const { createZipWriter } = require('../../persistence/zipWriter.cjs');

const MAX_EXTENSIONS = 500;
const MAX_MANIFEST = 1024 * 1024;

/**
 * @param {{
 *   home: string;
 *   workDir: string;
 *   appDirs: string[];
 *   icon: () => Buffer | null;
 *   tools: () => { name: string; description: string }[];
 *   openWith: (app: string, file: string) => Promise<void>;
 *   fs: typeof import('fs');
 * }} deps workDir: where the extension file is made, a folder only the user can enter
 */
function createClaudeApp({ home, workDir, appDirs, icon, tools, openWith, fs }) {
  const dir = path.join(home, 'Library', 'Application Support', 'Claude');
  const extensions = path.join(dir, 'Claude Extensions');
  const configFile = path.join(dir, 'claude_desktop_config.json');
  const app = () => appDirs.map((d) => path.join(d, 'Claude.app')).find((p) => fs.existsSync(p)) ?? null;

  const readJson = (file) => {
    try {
      if (fs.statSync(file).size > MAX_MANIFEST) return null;
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  };

  /** The command and arguments of what is installed under this name, by extension or in the settings file. */
  function installed(name) {
    let folders = [];
    try {
      folders = fs.readdirSync(extensions).slice(0, MAX_EXTENSIONS);
    } catch {
      /* no extension yet */
    }
    for (const folder of folders) {
      const manifest = readJson(path.join(extensions, folder, 'manifest.json'));
      if (manifest?.name === name) return { by: 'extension', server: manifest.server?.mcp_config ?? {} };
    }
    const servers = readJson(configFile)?.mcpServers;
    return servers && typeof servers === 'object' && Object.hasOwn(servers, name) ? { by: 'file', server: servers[name] ?? {} } : null;
  }

  function manifest(name, server) {
    return {
      manifest_version: '0.3',
      name,
      display_name: name === 'cadence' ? 'Cadence' : `Cadence (${name.replace(/^cadence-/, '')})`,
      // A new one each time, so that the Claude app takes it for an update of the one before.
      version: `1.0.${Math.floor(Date.now() / 1000)}`,
      description: 'Reads the notes and tasks you opened for agents in Cadence on this Mac. Cadence asks you first.',
      author: { name: 'Cadence' },
      ...(icon() ? { icon: 'icon.png' } : {}),
      server: { type: 'binary', entry_point: 'README.txt', mcp_config: { command: server.command, args: server.args, env: {} } },
      tools: tools().map((t) => ({ name: t.name, description: t.description })),
      compatibility: { platforms: ['darwin'] },
    };
  }

  /** Makes the extension and hands it to the Claude app. */
  async function offer(name, server) {
    const target = app();
    if (!target) return { ok: false, error: 'not-found' };
    // The Claude app would replace these in the manifest.
    if ([server.command, ...server.args].some((s) => s.includes('${'))) return { ok: false, error: 'settings' };
    const file = path.join(workDir, `${name}.mcpb`);
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
    const zip = await createZipWriter(file);
    try {
      await zip.add('manifest.json', Buffer.from(`${JSON.stringify(manifest(name, server), null, 2)}\n`, 'utf8'));
      await zip.add('README.txt', Buffer.from('Made by Cadence on this Mac. It starts Cadence’s own helper program and holds no key and none of your notes.\n', 'utf8'));
      if (icon()) await zip.add('icon.png', icon());
      await zip.finish();
    } catch (err) {
      await zip.abort();
      throw err;
    }
    await openWith(target, file);
    return { ok: true };
  }

  return { found: () => app() !== null, installed, offer };
}

module.exports = { createClaudeApp };
