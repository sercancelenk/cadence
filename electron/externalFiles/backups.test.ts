import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/** Backups of files edited in file mode: sealed with the account key, readable with earlier keys, retention. */

const require = createRequire(import.meta.url);
type Store = {
  writeBackup: (a: string, p: string, b: Buffer, k: 'original' | 'recovered') => { ok: boolean; backupId?: string; sealed?: boolean; error?: string };
  listBackups: (a: string, p: string) => { backupId: string; createdAt: number; kind: string; sealed: boolean }[];
  readBackup: (a: string, p: string, id: unknown) => { ok: boolean; bytes?: Buffer; error?: string };
  dirFor: (a: string, p: string) => string | null;
};
const { createBackupStore, BACKUP_MAX_AGE_MS } = require('./backups.cjs') as {
  createBackupStore: (d: Record<string, unknown>) => Store;
  BACKUP_MAX_AGE_MS: number;
};

let root: string;
let clock: number;
let key: Buffer | null;
let previous: Buffer[];
const ACCOUNT = 'acct-1';
const FILE = '/Users/me/Documents/notes.md';

function store(fsImpl: typeof fs = fs) {
  return createBackupStore({
    fs: fsImpl,
    rootDir: () => root,
    getKey: () => key,
    getPreviousKeys: () => previous,
    now: () => clock,
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-xbak-'));
  clock = 1_766_000_000_000;
  key = crypto.randomBytes(32);
  previous = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('external file backups', () => {
  it('seals the bytes with the account key; the folder does not spell the path', () => {
    const s = store();
    const bytes = Buffer.from('gizli içerik\n', 'utf8');
    const r = s.writeBackup(ACCOUNT, FILE, bytes, 'original');
    expect(r).toMatchObject({ ok: true, sealed: true });
    const dir = s.dirFor(ACCOUNT, FILE)!;
    expect(dir.startsWith(path.join(root, ACCOUNT))).toBe(true);
    expect(dir).not.toContain('notes');
    const raw = fs.readFileSync(path.join(dir, r.backupId!));
    expect(raw.includes(Buffer.from('gizli'))).toBe(false);
    expect(s.readBackup(ACCOUNT, FILE, r.backupId)).toMatchObject({ ok: true });
    expect(s.readBackup(ACCOUNT, FILE, r.backupId).bytes!.equals(bytes)).toBe(true);
  });

  it('B2: still opens after the key changed, with the earlier key', () => {
    const s = store();
    const old = key!;
    const r = s.writeBackup(ACCOUNT, FILE, Buffer.from('v1'), 'original');
    key = crypto.randomBytes(32);
    expect(s.readBackup(ACCOUNT, FILE, r.backupId)).toMatchObject({ ok: false, error: 'sealed-under-another-key' });
    previous = [old];
    expect(s.readBackup(ACCOUNT, FILE, r.backupId).bytes!.toString()).toBe('v1');
  });

  it('no key in hand: plain bytes, file 0600 and folders 0700', () => {
    key = null;
    const s = store();
    const r = s.writeBackup(ACCOUNT, FILE, Buffer.from('plain'), 'original');
    expect(r).toMatchObject({ ok: true, sealed: false });
    const dir = s.dirFor(ACCOUNT, FILE)!;
    expect(fs.statSync(path.join(dir, r.backupId!)).mode & 0o777).toBe(0o600);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(s.readBackup(ACCOUNT, FILE, r.backupId).bytes!.toString()).toBe('plain');
  });

  it('keeps the newest 5 and nothing older than 30 days, never the newest', () => {
    const s = store();
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      clock += 1000;
      ids.push(s.writeBackup(ACCOUNT, FILE, Buffer.from(`v${i}`), 'original').backupId!);
    }
    expect(s.listBackups(ACCOUNT, FILE).map((b) => b.backupId)).toEqual(ids.slice(2).reverse());
    // 31 days later one more: the older ones are past 30 days, but the newest is always kept.
    clock += BACKUP_MAX_AGE_MS + 24 * 3600 * 1000;
    const last = s.writeBackup(ACCOUNT, FILE, Buffer.from('new'), 'original').backupId!;
    expect(s.listBackups(ACCOUNT, FILE).map((b) => b.backupId)).toEqual([last]);
  });

  it('original and recovered backups each keep their own newest 5 (one kind never pushes out the other)', () => {
    const s = store();
    const originals: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      clock += 1000;
      originals.push(s.writeBackup(ACCOUNT, FILE, Buffer.from(`o${i}`), 'original').backupId!);
    }
    const recovered: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      clock += 1000;
      recovered.push(s.writeBackup(ACCOUNT, FILE, Buffer.from(`r${i}`), 'recovered').backupId!);
    }
    const list = s.listBackups(ACCOUNT, FILE);
    expect(list.filter((b) => b.kind === 'original').map((b) => b.backupId)).toEqual([...originals].reverse());
    expect(list.filter((b) => b.kind === 'recovered').map((b) => b.backupId)).toEqual(recovered.slice(2).reverse());
    // An old original stays as its kind's newest even when the recovered ones are newer and past it.
    clock += BACKUP_MAX_AGE_MS + 1000;
    s.writeBackup(ACCOUNT, FILE, Buffer.from('r-late'), 'recovered');
    expect(s.listBackups(ACCOUNT, FILE).filter((b) => b.kind === 'original').map((b) => b.backupId)).toEqual([originals[4]]);
  });

  it('never prunes when the new backup could not be written (B4 spirit), and says so', () => {
    const s = store();
    for (let i = 0; i < 5; i += 1) {
      clock += 1000;
      s.writeBackup(ACCOUNT, FILE, Buffer.from(`v${i}`), 'original');
    }
    const failing = { ...fs, openSync: () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } } as unknown as typeof fs;
    clock += BACKUP_MAX_AGE_MS * 2;
    const r = store(failing).writeBackup(ACCOUNT, FILE, Buffer.from('x'), 'original');
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toContain('ENOSPC');
    expect(s.listBackups(ACCOUNT, FILE)).toHaveLength(5);
  });

  it('ignores files it did not write and refuses ids that are not its names', () => {
    const s = store();
    s.writeBackup(ACCOUNT, FILE, Buffer.from('a'), 'original');
    const dir = s.dirFor(ACCOUNT, FILE)!;
    fs.writeFileSync(path.join(dir, 'README.txt'), 'x');
    expect(s.listBackups(ACCOUNT, FILE)).toHaveLength(1);
    expect(s.readBackup(ACCOUNT, FILE, '../../etc/passwd')).toMatchObject({ ok: false, error: 'invalid' });
    expect(s.readBackup(ACCOUNT, FILE, 'README.txt')).toMatchObject({ ok: false, error: 'invalid' });
    expect(s.writeBackup('../evil', FILE, Buffer.from('a'), 'original')).toMatchObject({ ok: false });
  });
});
