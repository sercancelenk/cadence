import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { START_FLAG, AFTER_QUIT_S, AFTER_UPDATE_S, AFTER_DECLINED_S, createStartPermit, bundleOf, isOpenElsewhere, mayOpenForAgent } = require('./openForAgent.cjs');
const helper = fs.readFileSync(path.join(__dirname, 'native', 'main.swift'), 'utf8');

let dir: string;
beforeEach(() => (dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cad-open-')))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('who may open Cadence', () => {
  const APP = '/Applications/Cadence.app';
  const file = () => path.join(dir, 'agent-access', 'start.json');
  const read = () => JSON.parse(fs.readFileSync(file(), 'utf8'));
  let bundle: string | null;
  const make = (now = 1_000_000) => createStartPermit({ file, appBundle: () => bundle, version: () => '2026.12.110', now: () => now });
  beforeEach(() => (bundle = APP));

  it('is written for this user alone, with the app and the version it is for', () => {
    make().set(['b', 'a']);
    expect(read()).toEqual({ v: 1, app: APP, version: '2026.12.110', clients: ['a', 'b'] });
    expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file())).mode & 0o777).toBe(0o700);
  });

  it('stays while Cadence is locked after a start, and goes with the last client, a dev build or a disk image', () => {
    make().set(['a']);
    const before = fs.readFileSync(file(), 'utf8');
    make().set(null);
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
    bundle = null;
    make().set(null);
    expect(fs.existsSync(file())).toBe(false);
    bundle = APP;
    make().set(['a']);
    make().set([]);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('says until when to leave a Cadence alone that was quit, longer when an update goes in, and forgets it with the next start', () => {
    for (const [why, seconds] of [['quit', AFTER_QUIT_S], ['update', AFTER_UPDATE_S], ['declined', AFTER_DECLINED_S]] as const) {
      const permit = make();
      permit.set(['a']);
      permit.closing(why);
      expect(read()).toMatchObject({ clients: ['a'], closing: why, notBefore: 1000 + seconds });
      // Whatever still happens on the way out does not undo it.
      permit.set(['a', 'b']);
      expect(read()).toMatchObject({ clients: ['a'], closing: why });
      make().set(['a']);
      expect(read()).not.toHaveProperty('notBefore');
    }
  });

  it('a quit does not make a list where there was none', () => {
    make().closing('quit');
    expect(fs.existsSync(file())).toBe(false);
  });

  it('speaks the helper’s language: the same flag and the same reasons', () => {
    expect(helper).toContain(`static let flag = "${START_FLAG}"`);
    for (const why of ['update', 'declined']) expect(helper).toContain(`case "${why}":`);
    // A longer pause than that reads as a clock that was set back.
    const longest = Number(/static let longestPause = ([\d.]+)/.exec(helper)?.[1]);
    expect(longest).toBeGreaterThan(Math.max(AFTER_QUIT_S, AFTER_UPDATE_S, AFTER_DECLINED_S));
    expect(helper).toContain('static let program = "/usr/bin/open"');
  });
});

describe('a start by an assistant', () => {
  const lock = () => path.join(dir, 'SingletonLock');
  const node = path.basename(process.execPath);

  it('ends at once when a Cadence has this data folder open, and not for what a crash left behind', async () => {
    expect(isOpenElsewhere(dir, { own: node })).toBe(false);
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    try {
      await new Promise((resolve) => other.once('spawn', resolve));
      fs.symlinkSync(`some-mac.local-${other.pid}`, lock());
      expect(isOpenElsewhere(dir, { program: (pid: number) => (pid === other.pid ? 'Cadence' : ''), own: 'Cadence' })).toBe(true);
      // The number belongs to another program by now.
      expect(isOpenElsewhere(dir, { program: () => 'Finder', own: 'Cadence' })).toBe(false);
      expect(isOpenElsewhere(dir, { program: () => '', own: 'Cadence' })).toBe(false);
      // Nobody can tell: then it may be one with unsaved text.
      expect(isOpenElsewhere(dir, { program: () => null, own: 'Cadence' })).toBe(true);
      fs.rmSync(lock());
      fs.symlinkSync('some-mac', lock());
      expect(isOpenElsewhere(dir, { program: () => 'Cadence', own: 'Cadence' })).toBe(false);
    } finally {
      other.kill();
    }
  });

  it('needs an account: a first start or a move from an old folder is for the user to see', () => {
    const start = { dataDir: dir, accountsFile: 'cadence-accounts.json' };
    expect(mayOpenForAgent(start)).toBe(false);
    fs.writeFileSync(path.join(dir, 'cadence-accounts.json'), '{}');
    expect(mayOpenForAgent(start)).toBe(true);
  });

  it('finds the app around its executable, also through a link', () => {
    const macos = path.join(dir, 'Cadence.app', 'Contents', 'MacOS');
    fs.mkdirSync(macos, { recursive: true });
    fs.writeFileSync(path.join(macos, 'Cadence'), '');
    fs.symlinkSync(path.join(macos, 'Cadence'), path.join(dir, 'link'));
    expect(bundleOf(path.join(macos, 'Cadence'))).toBe(path.join(dir, 'Cadence.app'));
    expect(bundleOf(path.join(dir, 'link'))).toBe(path.join(dir, 'Cadence.app'));
    expect(bundleOf(process.execPath)).toBeNull();
    expect(bundleOf(path.join(dir, 'missing'))).toBeNull();
  });
});
