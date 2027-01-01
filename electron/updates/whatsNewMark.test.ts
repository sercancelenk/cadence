import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareVersions as compareInWindow } from '../../src/features/whatsNew/releaseNotes';

/**
 * "What's new" after an update: which version this device has seen. Device state in userData, never workspace data;
 * a fresh install is told from an update by what the device held before this start.
 */
const require = createRequire(import.meta.url);
type Described = { ok: true; version: string; seen: string | null } | { ok: false; version: string };
type Mark = {
  start: () => unknown;
  describe: () => Described;
  markSeen: () => { ok: true; seen: string } | { ok: false };
};
const mod = require('./whatsNewMark.cjs') as {
  FILENAME: string;
  compareVersions: (a: string, b: string) => number;
  createWhatsNewMark: (deps: { fs: typeof fs; userDataDir: string; appVersion: string; hadAccounts: () => boolean }) => Mark;
};

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-whats-new-'));
  file = path.join(dir, mod.FILENAME);
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const make = (appVersion: string, hadAccounts: boolean | (() => boolean), fsImpl: typeof fs = fs) =>
  mod.createWhatsNewMark({
    fs: fsImpl,
    userDataDir: dir,
    appVersion,
    hadAccounts: typeof hadAccounts === 'function' ? hadAccounts : () => hadAccounts,
  });
const onDisk = () => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;

describe("what's new mark", () => {
  it('a fresh install records its own version at start, so its first start shows nothing', () => {
    const mark = make('2027.1.110', false);
    mark.start();
    expect(onDisk()).toEqual({ seen: '2027.1.110' });
    expect(mark.describe()).toEqual({ ok: true, version: '2027.1.110', seen: '2027.1.110' });
  });

  it('an update from a version that kept no mark (an account is there) has none: the window shows this version only', () => {
    const mark = make('2027.1.110', true);
    mark.start();
    expect(fs.existsSync(file)).toBe(false);
    expect(mark.describe()).toEqual({ ok: true, version: '2027.1.110', seen: null });
  });

  it('decides once, at start: an account made later in this run does not turn a fresh install into an update', () => {
    let accounts = false;
    const hadAccounts = vi.fn(() => accounts);
    const mark = make('2027.1.110', hadAccounts);
    mark.start();
    accounts = true;
    expect(mark.describe()).toMatchObject({ seen: '2027.1.110' });
    expect(hadAccounts).toHaveBeenCalledTimes(1);
  });

  it('an accounts check that throws counts as "the device had accounts" (show once, never "fresh" by mistake)', () => {
    const mark = make('2027.1.110', () => {
      throw new Error('EIO');
    });
    expect(mark.describe()).toEqual({ ok: true, version: '2027.1.110', seen: null });
  });

  it('marks the running version as seen, keeping keys it does not know', () => {
    fs.writeFileSync(file, JSON.stringify({ seen: '2026.12.109-beta.1', later: { x: 1 } }));
    const mark = make('2027.1.110', true);
    expect(mark.describe()).toMatchObject({ seen: '2026.12.109-beta.1' });
    expect(mark.markSeen()).toEqual({ ok: true, seen: '2027.1.110' });
    expect(onDisk()).toEqual({ seen: '2027.1.110', later: { x: 1 } });
    expect(mark.describe()).toMatchObject({ seen: '2027.1.110' });
    expect(fs.readdirSync(dir)).toEqual([mod.FILENAME]);
  });

  it('never lowers the mark: after a downgrade and back, the same notes do not come again', () => {
    fs.writeFileSync(file, JSON.stringify({ seen: '2027.1.112' }));
    const older = make('2027.1.111', true);
    expect(older.markSeen()).toEqual({ ok: true, seen: '2027.1.112' });
    expect(onDisk()).toEqual({ seen: '2027.1.112' });
  });

  it('a mark that cannot be read is never written over, and nothing opens by itself', () => {
    fs.writeFileSync(file, JSON.stringify({ seen: '2026.12.106' }));
    const denied = Object.assign(Object.create(fs) as typeof fs, {
      readFileSync: ((p: fs.PathOrFileDescriptor, o?: unknown) => {
        if (p === file) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        return fs.readFileSync(p, o as BufferEncoding);
      }) as typeof fs.readFileSync,
    });
    const mark = make('2027.1.110', false, denied);
    expect(mark.describe()).toEqual({ ok: false, version: '2027.1.110' });
    expect(mark.markSeen()).toEqual({ ok: false });
    expect(onDisk()).toEqual({ seen: '2026.12.106' });
  });

  it('a damaged file opens nothing by itself; marking again keeps a copy of it', () => {
    fs.writeFileSync(file, '{ not json');
    const mark = make('2027.1.110', true);
    expect(mark.describe()).toEqual({ ok: false, version: '2027.1.110' });
    expect(mark.markSeen()).toEqual({ ok: true, seen: '2027.1.110' });
    expect(fs.readFileSync(`${file}.unreadable`, 'utf8')).toBe('{ not json');
    expect(onDisk()).toEqual({ seen: '2027.1.110' });
  });

  it('a mark that cannot be written says so (the window then opens nothing)', () => {
    const readOnly = Object.assign(Object.create(fs) as typeof fs, {
      writeFileSync: (() => {
        throw Object.assign(new Error('EROFS'), { code: 'EROFS' });
      }) as typeof fs.writeFileSync,
    });
    const mark = make('2027.1.110', true, readOnly);
    expect(mark.markSeen()).toEqual({ ok: false });
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('a fresh install whose first write fails shows nothing now (and this version once, at a later start)', () => {
    const readOnly = Object.assign(Object.create(fs) as typeof fs, {
      writeFileSync: (() => {
        throw Object.assign(new Error('EROFS'), { code: 'EROFS' });
      }) as typeof fs.writeFileSync,
    });
    expect(make('2027.1.110', false, readOnly).describe()).toEqual({ ok: true, version: '2027.1.110', seen: '2027.1.110' });
  });

  it('orders versions as the updater does, across a new month and year, and the window agrees', () => {
    const pairs: [string, string, number][] = [
      ['2026.12.109', '2027.1.110', -1],
      ['2026.12.109-beta.1', '2026.12.109', -1],
      ['2027.1.110-beta.1', '2026.12.109', 1],
      ['2027.1.110-beta.2', '2027.1.110-beta.10', -1],
      ['2026.12.106', '2026.12.106', 0],
      ['2026.12.106+abc', '2026.12.106', 0],
      ['0.2.0', '2026.12.96', -1],
    ];
    for (const [a, b, want] of pairs) {
      expect(mod.compareVersions(a, b)).toBe(want);
      expect(mod.compareVersions(b, a)).toBe(-want || 0);
      expect(compareInWindow(a, b)).toBe(want);
    }
  });
});
