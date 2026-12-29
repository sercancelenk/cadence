'use strict';

/**
 * What the user copies to connect an AI client by hand (connect/ does it on a click where it can), and the `cadence`
 * command file. A shell's start-up file is never edited.
 */

const nodeFs = require('fs');
const path = require('path');
const { t } = require('../i18n/index.cjs');

const quote = (value) => `'${value.replace(/'/g, `'\\''`)}'`;

/**
 * @param {{ kind: string; name: string; helperPath: string; clientFile: string; dataDir: string }} c
 * @returns {{ steps: { label: string; text: string }[] }}
 */
function connectSteps(c) {
  const run = `${quote(c.helperPath)} mcp ${quote(c.clientFile)}`;
  const json = (value) => JSON.stringify(value, null, 2);
  const mcpJson = json({ mcpServers: { [c.name]: { command: c.helperPath, args: ['mcp', c.clientFile] } } });
  switch (c.kind) {
    case 'claude-code':
      return {
        steps: [
          { label: t('Run in a terminal'), text: `claude mcp add --scope user ${c.name} -- ${run}` },
          {
            label: t('Recommended: keep Claude Code out of Cadence’s own files (~/.claude/settings.json)'),
            // A leading double slash is Claude Code's form for an absolute path.
            text: json({ permissions: { deny: [`Read(/${c.dataDir}/**)`, `Edit(/${c.dataDir}/**)`] } }),
          },
        ],
      };
    case 'codex':
      return {
        steps: [
          {
            label: t('Add to the end of ~/.codex/config.toml, then restart ChatGPT or Codex'),
            text: `[mcp_servers.${c.name}]\ncommand = ${JSON.stringify(c.helperPath)}\nargs = ${JSON.stringify(['mcp', c.clientFile])}`,
          },
          { label: t('Or, with the Codex command, run in a terminal'), text: `codex mcp add ${c.name} -- ${run}` },
        ],
      };
    case 'opencode':
      return { steps: [{ label: t('Run in a terminal'), text: `opencode mcp add ${c.name} --global -- ${run}` }] };
    case 'cursor':
      return { steps: [{ label: t('Add to ~/.cursor/mcp.json'), text: mcpJson }] };
    default:
      return { steps: [{ label: t('MCP server settings (stdio)'), text: mcpJson }] };
  }
}

const MARK = '# Installed by Cadence: Settings > Integrations > Agent access';

/**
 * @param {{ dir: string; name: string; fs?: typeof nodeFs }} deps dir: `~/.local/bin`
 */
function createCommandFile({ dir, name, fs = nodeFs }) {
  const file = path.join(dir, name);

  /** @returns {'none' | 'ours' | 'other'} */
  function whose() {
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch (err) {
      return err && err.code === 'ENOENT' ? 'none' : 'other';
    }
    if (!stat.isFile() || stat.size > 10_000) return 'other';
    try {
      return fs.readFileSync(file, 'utf8').includes(MARK) ? 'ours' : 'other';
    } catch {
      return 'other';
    }
  }

  /** @returns {{ ok: true; path: string } | { ok: false; error: string }} */
  function install(helperPath, clientFile) {
    if (whose() === 'other') return { ok: false, error: t('Another program is already at {path}. Nothing was changed.', { path: file }) };
    const tmp = `${file}.cadence-tmp`;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.rmSync(tmp, { force: true });
      fs.writeFileSync(tmp, `#!/bin/sh\n${MARK}\nexec ${quote(helperPath)} cli ${quote(clientFile)} "$@"\n`, {
        mode: 0o755,
        flag: 'wx',
      });
      fs.renameSync(tmp, file);
      return { ok: true, path: file };
    } catch {
      return { ok: false, error: t('Could not write {path}.', { path: file }) };
    }
  }

  /** Removes only a file Cadence wrote. */
  function remove() {
    if (whose() !== 'ours') return;
    try {
      fs.unlinkSync(file);
    } catch {
      /* it stays, and answers that agent access is off */
    }
  }

  return { install, remove, whose, path: file };
}

module.exports = { connectSteps, createCommandFile };
