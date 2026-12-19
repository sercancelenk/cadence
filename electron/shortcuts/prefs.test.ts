import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
type Overrides = Record<string, { accelerator?: string; enabled?: boolean }>;
const prefs = require('./prefs.cjs') as {
  SHORTCUTS_FILENAME: string;
  loadShortcutPrefs: (f: typeof fs, p: string) => { overrides: Overrides; raw: Record<string, unknown> };
  saveShortcutPrefs: (
    f: typeof fs,
    p: string,
    raw: Record<string, unknown>,
    o: Overrides,
    known: string[],
  ) => { ok: true; raw: Record<string, unknown> } | { ok: false; error: string };
};

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-shortcuts-'));
  file = path.join(dir, prefs.SHORTCUTS_FILENAME);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const KNOWN = ['quickNote', 'newTask'];

describe('loadShortcutPrefs', () => {
  it('missing file → no overrides', () => {
    expect(prefs.loadShortcutPrefs(fs, file)).toEqual({ overrides: {}, raw: {} });
  });

  it.each(['{not json', '[1,2]', 'null', '"x"'])('bad file %j → defaults, never throws, file untouched', (content) => {
    fs.writeFileSync(file, content);
    expect(prefs.loadShortcutPrefs(fs, file).overrides).toEqual({});
    expect(fs.readFileSync(file, 'utf8')).toBe(content);
  });

  it('keeps only well-typed fields in the parsed view', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        overrides: {
          quickNote: { accelerator: 'Control+Alt+Command+J', enabled: 'yes', note: 'x' },
          newTask: { enabled: false },
          broken: 'nope',
          empty: { accelerator: '' },
        },
      }),
    );
    expect(prefs.loadShortcutPrefs(fs, file).overrides).toEqual({
      quickNote: { accelerator: 'Control+Alt+Command+J' },
      newTask: { enabled: false },
    });
  });
});

describe('saveShortcutPrefs', () => {
  it('keeps unknown top-level keys, unknown ids and unknown fields inside an entry', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        fromNewerBuild: { a: 1 },
        overrides: { quickNote: { accelerator: 'Control+Alt+Command+J', extra: 7 }, futureId: { accelerator: 'Command+9' } },
      }),
    );
    const { raw } = prefs.loadShortcutPrefs(fs, file);
    const saved = prefs.saveShortcutPrefs(fs, file, raw, { newTask: { enabled: false } }, KNOWN);
    expect(saved.ok).toBe(true);
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(onDisk).toEqual({
      version: 1,
      fromNewerBuild: { a: 1 },
      overrides: { futureId: { accelerator: 'Command+9' }, quickNote: { extra: 7 }, newTask: { enabled: false } },
    });
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('keeps a newer version number', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 3, overrides: {} }));
    const { raw } = prefs.loadShortcutPrefs(fs, file);
    prefs.saveShortcutPrefs(fs, file, raw, {}, KNOWN);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).version).toBe(3);
  });

  it('writes through a tmp file and reports a failed write without touching the old file', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, overrides: { quickNote: { enabled: false } } }));
    const failing = {
      ...fs,
      renameSync: () => {
        throw new Error('disk full');
      },
    } as unknown as typeof fs;
    const result = prefs.saveShortcutPrefs(failing, file, {}, { quickNote: { enabled: true } }, KNOWN);
    expect(result.ok).toBe(false);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).overrides.quickNote).toEqual({ enabled: false });
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('round-trips', () => {
    const o = { quickNote: { accelerator: 'Control+Alt+Command+J', enabled: false } };
    prefs.saveShortcutPrefs(fs, file, {}, o, KNOWN);
    expect(prefs.loadShortcutPrefs(fs, file).overrides).toEqual(o);
  });
});

describe('unsafe override ids', () => {
  const POLLUTING = '{"version":1,"overrides":{"__proto__":{"accelerator":"Command+P","polluted":true},"constructor":{"accelerator":"Command+J"},"prototype":{"enabled":false},"quickNote":{"accelerator":"Control+Alt+Command+J"},"futureId":{"accelerator":"Command+9"}}}';

  it('load skips __proto__, constructor and prototype and never touches a prototype', () => {
    fs.writeFileSync(file, POLLUTING);
    const { overrides } = prefs.loadShortcutPrefs(fs, file);
    expect(Object.getPrototypeOf(overrides)).toBeNull();
    expect(Object.keys(overrides).sort()).toEqual(['futureId', 'quickNote']);
    expect(Object.prototype.hasOwnProperty.call(overrides, '__proto__')).toBe(false);
    expect((overrides as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).accelerator).toBeUndefined();
  });

  it('save drops the unsafe ids, keeps the rest, and sets no prototype', () => {
    fs.writeFileSync(file, POLLUTING);
    const { raw, overrides } = prefs.loadShortcutPrefs(fs, file);
    const r = prefs.saveShortcutPrefs(fs, file, raw, { ...overrides, newTask: { enabled: false } }, [...KNOWN, '__proto__']);
    expect(r.ok).toBe(true);
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(Object.keys(disk.overrides).sort()).toEqual(['futureId', 'newTask', 'quickNote']);
    expect(disk.overrides.futureId).toEqual({ accelerator: 'Command+9' });
    expect(disk.overrides.quickNote).toEqual({ accelerator: 'Control+Alt+Command+J' });
    if (r.ok) expect(Object.getPrototypeOf(r.raw.overrides)).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
