'use strict';

/**
 * Finds Claude Code and runs its own `mcp` command.
 *
 * It is the only program Cadence starts here, and only a copy signed by Anthropic: macOS lets a program use the
 * folder and privacy permissions of the app that started it. No shell, no PATH search: an app opened from the Finder
 * has neither the user's PATH nor their shell settings.
 */

const { spawn } = require('child_process');
const nodeFs = require('fs');
const os = require('os');
const path = require('path');

/** From Anthropic's setup guide: every kind of install (own installer, Homebrew, npm) places the same signed file. */
const REQUIREMENT =
  'identifier "com.anthropic.claude-code" and anchor apple generic and certificate leaf[subject.OU] = "Q6L2SF6YDW"';
const TIMEOUT_MS = 15_000;
const MAX_OUTPUT = 64 * 1024;

/** @returns {string[]} where installers put `claude`, most usual first */
function claudePlaces(home, fs = nodeFs) {
  let nvm = [];
  try {
    const dir = path.join(home, '.nvm', 'versions', 'node');
    nvm = fs
      .readdirSync(dir)
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .slice(0, 20)
      .map((v) => path.join(dir, v, 'bin', 'claude'));
  } catch {
    /* no nvm */
  }
  return [
    path.join(home, '.local', 'bin', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    path.join(home, '.npm-global', 'bin', 'claude'),
    ...nvm,
  ];
}

/**
 * Runs a program with nothing of Cadence's environment but the basics, in an empty folder of its own.
 * @returns {Promise<{ code: number | null; output: string; timedOut: boolean }>} rejects when it cannot start
 */
function runProgram(file, args, { home, timeoutMs = TIMEOUT_MS, env = process.env, fs = nodeFs } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-connect-'));
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      // Its own process group, so that whatever it starts stops with it.
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        HOME: home,
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        TMPDIR: os.tmpdir(),
        DISABLE_AUTOUPDATER: '1',
        ...(env.USER ? { USER: env.USER } : {}),
        ...(env.LANG ? { LANG: env.LANG } : {}),
      },
    });
    let output = '';
    let timedOut = false;
    const keep = (chunk) => {
      if (output.length < MAX_OUTPUT) output += chunk;
    };
    const stop = () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', reject);
    child.on('exit', () => setTimeout(stop, 200).unref());
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output: output.slice(0, MAX_OUTPUT), timedOut });
    });
  }).finally(() => fs.rmSync(cwd, { recursive: true, force: true }));
}

/**
 * @param {{ home: string; fs?: typeof nodeFs; run?: typeof runProgram; places?: string[] }} deps
 */
function createClaudeProgram({ home, fs = nodeFs, run = runProgram, places }) {
  const candidates = () => places ?? claudePlaces(home, fs);

  async function signed(file) {
    try {
      const r = await run('/usr/bin/codesign', ['--verify', '--strict', `-R=${REQUIREMENT}`, file], { home });
      return r.code === 0 && !r.timedOut;
    } catch {
      return false;
    }
  }

  /** What the file was when its signature was checked, so another one put in its place since is not started. */
  const checked = new Map();
  const identity = (file) => {
    const s = fs.statSync(file);
    return [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(' ');
  };

  /** The real file behind the first `claude` that Anthropic signed; the check is made anew before each use. */
  async function find() {
    for (const place of candidates()) {
      let real;
      let was;
      try {
        real = fs.realpathSync(place);
        was = identity(real);
      } catch {
        continue;
      }
      if (await signed(real)) {
        checked.set(real, was);
        return real;
      }
    }
    return null;
  }

  return {
    /** Whether one is there at all; nothing is started. */
    present: () => candidates().some((p) => fs.existsSync(p)),
    find,
    run: async (file, args) => {
      if (checked.get(file) !== identity(file)) throw new Error('the program changed after its signature was checked');
      return run(file, args, { home });
    },
  };
}

module.exports = { createClaudeProgram, claudePlaces, runProgram, REQUIREMENT };
