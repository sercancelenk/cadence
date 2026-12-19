import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
type Entry = { x: number; y: number; w: number; h: number; displayId: number | null; color: string; onTop: boolean; accountId: string };
type Prefs = { visible: boolean; entries: Record<string, Entry> };
const p = require('./prefs.cjs') as {
  STICKIES_FILENAME: string;
  emptyEntries: () => Record<string, Entry>;
  normalizeStickyPrefs: (raw: unknown) => Prefs;
  loadStickyPrefs: (fsImpl: typeof fs, file: string) => { prefs: Prefs; raw: Record<string, unknown> };
  saveStickyPrefs: (fsImpl: typeof fs, file: string, raw: Record<string, unknown>, prefs: Prefs) => { ok: boolean; raw?: Record<string, unknown>; error?: string };
};

const good = { x: 10, y: 20, w: 300, h: 200, displayId: 1, color: 'blue', onTop: true, accountId: 'u1' };

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-sticky-prefs-'));
  file = path.join(dir, p.STICKIES_FILENAME);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('sticky prefs read', () => {
  it('a missing, unreadable or wrong-shaped file gives the defaults', () => {
    expect(p.loadStickyPrefs(fs, file).prefs).toEqual({ visible: true, entries: {} });
    for (const content of ['{not json', '[]', 'null', '"x"', '{"stickies": []}']) {
      fs.writeFileSync(file, content);
      const { prefs } = p.loadStickyPrefs(fs, file);
      expect(prefs.visible).toBe(true);
      expect(Object.keys(prefs.entries)).toEqual([]);
    }
  });

  it('reads valid entries and skips invalid ones', () => {
    const { entries, visible } = p.normalizeStickyPrefs({
      visible: false,
      stickies: {
        n1: good,
        n2: { ...good, x: Number.NaN },
        n3: { ...good, accountId: '' },
        n4: { ...good, w: 0 },
        ['bad\nid']: good,
        n5: 'nope',
      },
    });
    expect(visible).toBe(false);
    expect(Object.keys(entries)).toEqual(['n1']);
    expect(entries.n1).toEqual(good);
  });

  it('fills defaults: unknown colour → yellow, too small → minimum size, onTop only when true, displayId null', () => {
    const { entries } = p.normalizeStickyPrefs({
      stickies: { n1: { x: 1.4, y: 2.6, w: 50, h: 20, color: 'neon', onTop: 'yes', accountId: 'u1' } },
    });
    expect(entries.n1).toEqual({ x: 1, y: 3, w: 180, h: 140, displayId: null, color: 'yellow', onTop: false, accountId: 'u1' });
  });

  it('the entries map has no prototype, and __proto__ / constructor are never taken as note ids', () => {
    const raw = JSON.parse(`{"stickies": {"__proto__": ${JSON.stringify(good)}, "constructor": ${JSON.stringify(good)}}}`);
    const { entries } = p.normalizeStickyPrefs(raw);
    expect(Object.getPrototypeOf(entries)).toBeNull();
    expect(Object.keys(entries)).toEqual([]);
    expect(({} as Record<string, unknown>).color).toBeUndefined();
  });
});

describe('sticky prefs write', () => {
  it('writes version 1 and keeps unknown keys at the top and inside entries', () => {
    fs.writeFileSync(file, JSON.stringify({ later: true, stickies: { n1: { ...good, extra: 'x' }, junk: { x: 'bad' } } }));
    const loaded = p.loadStickyPrefs(fs, file);
    loaded.prefs.entries.n1 = { ...loaded.prefs.entries.n1!, color: 'pink' };
    const saved = p.saveStickyPrefs(fs, file, loaded.raw, loaded.prefs);
    expect(saved.ok).toBe(true);
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(disk).toMatchObject({ version: 1, later: true, visible: true });
    expect(disk.stickies.n1).toEqual({ ...good, color: 'pink', extra: 'x' });
    expect(disk.stickies.junk).toEqual({ x: 'bad' });
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('an entry this build removed goes; a newer version number is kept', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 3, stickies: { n1: good, n2: good } }));
    const loaded = p.loadStickyPrefs(fs, file);
    const entries = p.emptyEntries();
    entries.n2 = loaded.prefs.entries.n2!;
    p.saveStickyPrefs(fs, file, loaded.raw, { visible: false, entries });
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(Object.keys(disk.stickies)).toEqual(['n2']);
    expect(disk.version).toBe(3);
    expect(disk.visible).toBe(false);
  });

  it('a failed write reports it and leaves the old file whole', () => {
    fs.writeFileSync(file, JSON.stringify({ stickies: { n1: good } }));
    const before = fs.readFileSync(file, 'utf8');
    const broken = { ...fs, renameSync: () => { throw new Error('disk full'); } } as unknown as typeof fs;
    const r = p.saveStickyPrefs(broken, file, {}, { visible: true, entries: p.emptyEntries() });
    expect(r).toMatchObject({ ok: false });
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });
});

describe('sticky prefs and object keys', () => {
  it('never takes __proto__, constructor or prototype as a note id, and keeps the file intact', () => {
    fs.writeFileSync(
      file,
      `{"version":1,"visible":true,"stickies":{"__proto__":${JSON.stringify(good)},"constructor":${JSON.stringify(good)},"n1":${JSON.stringify(good)}}}`,
    );
    const { prefs, raw } = p.loadStickyPrefs(fs, file);
    expect(Object.keys(prefs.entries)).toEqual(['n1']);
    expect(Object.getPrototypeOf(prefs.entries)).toBeNull();
    const saved = p.saveStickyPrefs(fs, file, raw, prefs);
    expect(saved.ok).toBe(true);
    // Nothing reached Object.prototype, and the unknown keys are written back as they were.
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(Object.keys(onDisk.stickies).sort()).toEqual(['__proto__', 'constructor', 'n1']);
    expect(Object.getOwnPropertyDescriptor(onDisk.stickies, '__proto__')?.value).toEqual(good);
  });
});
