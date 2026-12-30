import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

type Described = { wantsBetas: boolean; stagedBeta: string | null };
type Choice = {
  applyTo: (u: FakeUpdater) => Promise<{ allowPrerelease: boolean }>;
  noteCheckResult: (r: unknown, allowPrerelease: boolean) => void;
  noteDownloaded: (v?: string) => void;
  checkEnded: () => void;
  describe: () => Described;
  choose: (v: unknown) => { ok: boolean; error?: string } & Described;
  wantsBetas: () => boolean;
  stagedVersion: () => string | null;
  file: string;
};
const mod = require('./betaChoice.cjs') as {
  FILENAME: string;
  isPrereleaseVersion: (v: unknown) => boolean;
  readChoice: (f: typeof fs, file: string) => { stored: boolean | null; raw: Record<string, unknown>; readable: boolean; broken: boolean };
  saveChoice: (f: typeof fs, file: string, v: boolean) => { ok: boolean; error?: string };
  effectiveWantsBetas: (stored: boolean | null, version: string) => boolean;
  createBetaChoice: (deps: Record<string, unknown>) => Choice;
};

type FakeUpdater = {
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  configOnDisk?: { value: Promise<Record<string, unknown>> };
  setFeedURL?: (o: Record<string, unknown>) => void;
  feeds: Record<string, unknown>[];
};
const BETA_CONFIG = { owner: 'o', repo: 'r', provider: 'github', releaseType: 'prerelease', channel: 'beta', updaterCacheDirName: 'cadence-updater' };
const STABLE_CONFIG = { owner: 'o', repo: 'r', provider: 'github', releaseType: 'release', updaterCacheDirName: 'cadence-updater' };
function fakeUpdater(config: Record<string, unknown> | null, { allowPrerelease = false } = {}): FakeUpdater {
  const u: FakeUpdater = { allowPrerelease, allowDowngrade: true, feeds: [] };
  if (config) u.configOnDisk = { value: Promise.resolve(config) };
  u.setFeedURL = (o) => u.feeds.push(o);
  return u;
}

let dir: string;
let file: string;
const silent = { warn: () => undefined, info: () => undefined };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-beta-choice-'));
  file = path.join(dir, mod.FILENAME);
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function make(appVersion: string, extra: Record<string, unknown> = {}) {
  const recheck = vi.fn(async () => undefined);
  let checking = false;
  const choice = mod.createBetaChoice({
    fs,
    userDataDir: dir,
    appVersion,
    isChecking: () => checking,
    recheck,
    log: silent,
    ...extra,
  });
  return { choice, recheck, setChecking: (v: boolean) => (checking = v) };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('the stored choice', () => {
  it('a prerelease part is a beta; build metadata alone is not', () => {
    expect(mod.isPrereleaseVersion('2026.12.110-beta.1')).toBe(true);
    expect(mod.isPrereleaseVersion('2026.12.110')).toBe(false);
    expect(mod.isPrereleaseVersion('2026.12.110+abc')).toBe(false);
    expect(mod.isPrereleaseVersion(undefined)).toBe(false);
  });

  it('with nothing stored, each install keeps what it did before the setting existed', () => {
    expect(mod.effectiveWantsBetas(null, '2026.12.105')).toBe(false);
    expect(mod.effectiveWantsBetas(null, '2026.12.106-beta.1')).toBe(true);
    expect(mod.effectiveWantsBetas(true, '2026.12.105')).toBe(true);
    expect(mod.effectiveWantsBetas(false, '2026.12.106-beta.1')).toBe(false);
  });

  it.each([
    ['missing', null],
    ['not JSON', '{oops'],
    ['an array', '[true]'],
    ['a string value', '{"wantsBetas":"yes"}'],
    ['a number value', '{"wantsBetas":1}'],
  ])('a file that is %s gives today’s behaviour', (_what, text) => {
    if (text != null) fs.writeFileSync(file, text);
    expect(make('2026.12.105').choice.describe().wantsBetas).toBe(false);
    expect(make('2026.12.106-beta.1').choice.describe().wantsBetas).toBe(true);
  });

  it('a file that cannot be read is never written over, and start goes on', () => {
    fs.mkdirSync(file); // reading a folder fails with EISDIR, not ENOENT
    const { choice } = make('2026.12.105');
    expect(choice.describe().wantsBetas).toBe(false);
    expect(choice.choose(true)).toMatchObject({ ok: false, wantsBetas: false });
    expect(fs.statSync(file).isDirectory()).toBe(true);
  });

  it('keeps keys it does not know, writes through a temporary file, and reads back', () => {
    fs.writeFileSync(file, JSON.stringify({ fromNewerBuild: { a: 1 }, wantsBetas: false }));
    const renames: string[] = [];
    const spyFs = { ...fs, renameSync: (a: string, b: string) => (renames.push(`${path.basename(a)}>${path.basename(b)}`), fs.renameSync(a, b)) };
    expect(mod.saveChoice(spyFs as typeof fs, file, true)).toEqual({ ok: true });
    expect(renames).toEqual([`${mod.FILENAME}.tmp>${mod.FILENAME}`]);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ fromNewerBuild: { a: 1 }, wantsBetas: true });
    expect(make('2026.12.105').choice.describe().wantsBetas).toBe(true);
  });

  it('a file that is not JSON is kept beside the new one', () => {
    fs.writeFileSync(file, '{half');
    expect(mod.saveChoice(fs, file, true)).toEqual({ ok: true });
    expect(fs.readFileSync(`${file}.unreadable`, 'utf8')).toBe('{half');
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ wantsBetas: true });
  });

  it('a failed write leaves the old file whole and no temporary file', () => {
    fs.writeFileSync(file, JSON.stringify({ wantsBetas: true, other: 1 }));
    const failing = { ...fs, renameSync: () => { throw new Error('disk full'); } };
    expect(mod.saveChoice(failing as typeof fs, file, false)).toMatchObject({ ok: false });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ wantsBetas: true, other: 1 });
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('refuses anything but a boolean', () => {
    const { choice } = make('2026.12.105');
    expect(choice.choose('true')).toMatchObject({ ok: false, error: 'invalid' });
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('handing the choice to electron-updater', () => {
  it('never allows a downgrade, whatever the choice', async () => {
    for (const [version, config] of [['2026.12.105', STABLE_CONFIG], ['2026.12.106-beta.1', BETA_CONFIG]] as const) {
      for (const want of [true, false]) {
        const { choice } = make(version);
        choice.choose(want);
        const u = fakeUpdater(config);
        await choice.applyTo(u);
        expect(u.allowDowngrade).toBe(false);
        expect(u.allowPrerelease).toBe(want);
        expect(Object.prototype.hasOwnProperty.call(u, 'channel')).toBe(false);
      }
    }
  });

  it('a stable install needs no other feed either way', async () => {
    const { choice } = make('2026.12.105');
    const u = fakeUpdater(STABLE_CONFIG);
    await choice.applyTo(u);
    choice.choose(true);
    await choice.applyTo(u);
    choice.choose(false);
    await choice.applyTo(u);
    expect(u.feeds).toEqual([]);
  });

  it('a beta install that gives betas up reads the stable update file, and gets its own back', async () => {
    const { choice } = make('2026.12.106-beta.1');
    const u = fakeUpdater(BETA_CONFIG, { allowPrerelease: true });
    await choice.applyTo(u);
    expect(u.feeds).toEqual([]);
    choice.choose(false);
    await choice.applyTo(u);
    await choice.applyTo(u);
    expect(u.feeds).toEqual([{ ...BETA_CONFIG, channel: 'latest' }]);
    choice.choose(true);
    await choice.applyTo(u);
    expect(u.feeds).toEqual([{ ...BETA_CONFIG, channel: 'latest' }, BETA_CONFIG]);
    expect(u.allowPrerelease).toBe(true);
  });

  it('another build’s own feed stays, whatever the choice', async () => {
    const { choice } = make('2026.12.105');
    const u = fakeUpdater({ ...STABLE_CONFIG, channel: 'enterprise' });
    await choice.applyTo(u);
    expect(u.feeds).toEqual([]);
    expect(u.allowPrerelease).toBe(false);
  });

  it('where the feed cannot be changed, a beta install keeps updating as before rather than not at all', async () => {
    const { choice } = make('2026.12.106-beta.1');
    choice.choose(false);
    const u = fakeUpdater(BETA_CONFIG);
    delete u.setFeedURL;
    expect(await choice.applyTo(u)).toEqual({ allowPrerelease: true });
    expect(u.allowDowngrade).toBe(false);
  });

  it('an update config that cannot be read changes nothing but the two flags', async () => {
    const { choice } = make('2026.12.105');
    choice.choose(true);
    const u = fakeUpdater(null);
    u.configOnDisk = { value: Promise.reject(new Error('no app-update.yml')) };
    expect(await choice.applyTo(u)).toEqual({ allowPrerelease: true });
    expect(u.feeds).toEqual([]);
  });
});

/** What `checkForUpdatesAndNotify` returns when it found something and started the download. */
function found(version: string) {
  const token = Object.assign(new EventEmitter(), { cancel: vi.fn() });
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const downloadPromise = new Promise<void>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  token.cancel.mockImplementation(() => reject(new Error('cancelled')));
  return { result: { isUpdateAvailable: true, updateInfo: { version }, cancellationToken: token, downloadPromise }, token, resolve, reject };
}

describe('a change while something is under way', () => {
  it('checks again at once when nothing runs', async () => {
    const { choice, recheck } = make('2026.12.105');
    choice.choose(true);
    await flush();
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it('a change during a check waits for it, then checks once', async () => {
    const { choice, recheck, setChecking } = make('2026.12.105');
    setChecking(true);
    choice.choose(true);
    choice.choose(false);
    await flush();
    expect(recheck).not.toHaveBeenCalled();
    setChecking(false);
    choice.checkEnded();
    await flush();
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it('giving betas up stops a download found while they were allowed, then checks again', async () => {
    const { choice, recheck } = make('2026.12.105');
    choice.choose(true);
    await flush();
    const d = found('2026.12.107-beta.1');
    choice.noteCheckResult(d.result, true);
    choice.choose(false);
    expect(d.token.cancel).toHaveBeenCalledTimes(1);
    await flush();
    expect(recheck).toHaveBeenCalledTimes(2);
    expect(choice.describe()).toEqual({ wantsBetas: false, stagedBeta: null });
  });

  it('giving betas up lets a stable version come in that was found while they were allowed', async () => {
    const { choice } = make('2026.12.105');
    choice.choose(true);
    const d = found('2026.12.108');
    choice.noteCheckResult(d.result, true);
    choice.choose(false);
    expect(d.token.cancel).not.toHaveBeenCalled();
  });

  it('betas given up while the check ran: the download that check starts is stopped too', async () => {
    const { choice, recheck, setChecking } = make('2026.12.105');
    choice.choose(true);
    await flush();
    setChecking(true);
    choice.choose(false);
    const d = found('2026.12.107-beta.1');
    choice.noteCheckResult(d.result, true);
    expect(d.token.cancel).toHaveBeenCalledTimes(1);
    setChecking(false);
    choice.checkEnded();
    await flush();
    expect(recheck).toHaveBeenCalledTimes(2);
  });

  it('a download found without betas is left alone, and the check waits for it', async () => {
    const { choice, recheck } = make('2026.12.105');
    const d = found('2026.12.107');
    choice.noteCheckResult(d.result, false);
    choice.choose(true);
    choice.choose(false);
    expect(d.token.cancel).not.toHaveBeenCalled();
    await flush();
    expect(recheck).not.toHaveBeenCalled();
    d.resolve();
    await flush();
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it('a second result for the same download does not replace its token', async () => {
    const { choice } = make('2026.12.105');
    choice.choose(true);
    const first = found('2026.12.107-beta.1');
    const second = found('2026.12.107-beta.1');
    choice.noteCheckResult(first.result, true);
    choice.noteCheckResult(second.result, true);
    choice.choose(false);
    expect(first.token.cancel).toHaveBeenCalledTimes(1);
    expect(second.token.cancel).not.toHaveBeenCalled();
  });
});

describe('an update macOS already holds', () => {
  it('says so when betas are given up, and only for a beta', async () => {
    const { choice } = make('2026.12.105');
    choice.choose(true);
    const d = found('2026.12.107-beta.1');
    choice.noteCheckResult(d.result, true);
    choice.noteDownloaded('2026.12.107-beta.1');
    d.resolve();
    await flush();
    expect(choice.describe()).toEqual({ wantsBetas: true, stagedBeta: null });
    const r = choice.choose(false);
    expect(d.token.cancel).not.toHaveBeenCalled();
    expect(r).toEqual({ ok: true, wantsBetas: false, stagedBeta: '2026.12.107-beta.1' });
    expect(choice.stagedVersion()).toBe('2026.12.107-beta.1');
  });

  it('a stable version on its way in needs no note', () => {
    const { choice } = make('2026.12.105');
    choice.noteDownloaded('2026.12.107');
    expect(choice.choose(false)).toEqual({ ok: true, wantsBetas: false, stagedBeta: null });
    expect(choice.stagedVersion()).toBe('2026.12.107');
  });

  it('a hand-over that failed leaves nothing to report', async () => {
    const { choice } = make('2026.12.105');
    choice.choose(true);
    const d = found('2026.12.107-beta.1');
    choice.noteCheckResult(d.result, true);
    choice.noteDownloaded('2026.12.107-beta.1');
    d.reject(new Error('Squirrel.Mac said no'));
    await flush();
    expect(choice.stagedVersion()).toBe(null);
    expect(choice.choose(false).stagedBeta).toBe(null);
  });

  it('cancelled just as the download finished: the hand-over that still happens is reported', async () => {
    const { choice } = make('2026.12.105');
    choice.choose(true);
    const d = found('2026.12.107-beta.1');
    d.token.cancel.mockImplementation(() => undefined); // too late to stop
    choice.noteCheckResult(d.result, true);
    choice.choose(false);
    choice.noteDownloaded('2026.12.107-beta.1');
    d.resolve();
    await flush();
    expect(choice.describe()).toEqual({ wantsBetas: false, stagedBeta: '2026.12.107-beta.1' });
  });
});
