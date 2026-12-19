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
/** The account is encrypted (has an encSalt): main answers this from accounts.json. */
let encrypted: boolean;
const ACCOUNT = 'acct-1';
const FILE = '/Users/me/Documents/notes.md';

function store(fsImpl: typeof fs = fs) {
  return createBackupStore({
    fs: fsImpl,
    rootDir: () => root,
    getKey: () => key,
    getPreviousKeys: () => previous,
    requiresSeal: () => encrypted,
    now: () => clock,
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-xbak-'));
  clock = 1_766_000_000_000;
  key = crypto.randomBytes(32);
  previous = [];
  encrypted = true;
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

  it('an account that is not encrypted (no key exists): plain bytes, file 0600 and folders 0700', () => {
    key = null;
    encrypted = false;
    const s = store();
    const r = s.writeBackup(ACCOUNT, FILE, Buffer.from('plain'), 'original');
    expect(r).toMatchObject({ ok: true, sealed: false });
    const dir = s.dirFor(ACCOUNT, FILE)!;
    expect(fs.statSync(path.join(dir, r.backupId!)).mode & 0o777).toBe(0o600);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(s.readBackup(ACCOUNT, FILE, r.backupId).bytes!.toString()).toBe('plain');
  });

  it('an encrypted account with no key in memory: no backup is written (B1 then stops the save)', () => {
    key = null;
    const s = store();
    expect(s.writeBackup(ACCOUNT, FILE, Buffer.from('secret text'), 'original')).toEqual({ ok: false, error: 'no-key' });
    expect(s.writeBackup(ACCOUNT, FILE, Buffer.from('secret text'), 'recovered')).toEqual({ ok: false, error: 'no-key' });
    expect(fs.existsSync(path.join(root, ACCOUNT))).toBe(false);
    expect(s.listBackups(ACCOUNT, FILE)).toEqual([]);
  });

  it('fails closed: no answer, or a throwing one, about encryption means no plain backup', () => {
    key = null;
    const bare = createBackupStore({ fs, rootDir: () => root, getKey: () => null, getPreviousKeys: () => [], now: () => clock });
    expect(bare.writeBackup(ACCOUNT, FILE, Buffer.from('x'), 'original')).toEqual({ ok: false, error: 'no-key' });
    const throwing = createBackupStore({
      fs,
      rootDir: () => root,
      getKey: () => null,
      getPreviousKeys: () => [],
      requiresSeal: () => {
        throw new Error('accounts.json unreadable');
      },
      now: () => clock,
    });
    expect(throwing.writeBackup(ACCOUNT, FILE, Buffer.from('x'), 'original')).toEqual({ ok: false, error: 'no-key' });
    expect(fs.existsSync(path.join(root, ACCOUNT))).toBe(false);
  });

  it('keeps the first original plus the newest 5, nothing else older than 30 days, never the newest', () => {
    const s = store();
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      clock += 1000;
      ids.push(s.writeBackup(ACCOUNT, FILE, Buffer.from(`v${i}`), 'original').backupId!);
    }
    // The 6th and 7th saves pushed out v1, never v0 (the file before Cadence first changed it).
    expect(s.listBackups(ACCOUNT, FILE).map((b) => b.backupId)).toEqual([...ids.slice(2).reverse(), ids[0]]);
    expect(s.readBackup(ACCOUNT, FILE, ids[0]).bytes!.toString()).toBe('v0');
    // 31 days later one more: the others are past 30 days; the newest and the first original stay.
    clock += BACKUP_MAX_AGE_MS + 24 * 3600 * 1000;
    const last = s.writeBackup(ACCOUNT, FILE, Buffer.from('new'), 'original').backupId!;
    expect(s.listBackups(ACCOUNT, FILE).map((b) => b.backupId)).toEqual([last, ids[0]]);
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
    // Only 'original' keeps its oldest: the oldest recovered copy is pruned like any other.
    expect(list.filter((b) => b.kind === 'recovered').map((b) => b.backupId)).toEqual(recovered.slice(2).reverse());
    // Past 30 days, the originals keep their newest and their oldest, even when the recovered ones are newer.
    clock += BACKUP_MAX_AGE_MS + 1000;
    s.writeBackup(ACCOUNT, FILE, Buffer.from('r-late'), 'recovered');
    expect(s.listBackups(ACCOUNT, FILE).filter((b) => b.kind === 'original').map((b) => b.backupId)).toEqual([originals[4], originals[0]]);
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
