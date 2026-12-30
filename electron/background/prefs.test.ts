import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

type Prefs = {
  launchAtLogin: boolean;
  hideToTrayOnClose: boolean;
  keepRunningOnClose: boolean;
  dockMode: 'dockAndMenuBar' | 'menuBarOnly' | 'dockOnly';
  showFocusInMenu: boolean;
};
const prefsModule = require('./prefs.cjs') as {
  PREFS_FILENAME: string;
  DEFAULT_PREFS: Prefs;
  normalizePrefs: (raw: unknown) => Prefs;
  loadPrefs: (fsImpl: typeof fs, filePath: string) => { prefs: Prefs; raw: Record<string, unknown> };
  applyPrefsPatch: (prefs: Prefs, partial: unknown) => Prefs;
  savePrefs: (
    fsImpl: typeof fs,
    filePath: string,
    raw: Record<string, unknown>,
    prefs: Prefs,
  ) => { ok: true; raw: Record<string, unknown> } | { ok: false; error: string };
};
const { PREFS_FILENAME, DEFAULT_PREFS, normalizePrefs, loadPrefs, applyPrefsPatch, savePrefs } = prefsModule;

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-bg-prefs-'));
  file = path.join(dir, PREFS_FILENAME);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('background prefs', () => {
  it('keeps the file name the Linux tray has always used', () => {
    expect(PREFS_FILENAME).toBe('reminder-background.json');
  });

  it('gives defaults for a missing file', () => {
    expect(loadPrefs(fs, file)).toEqual({ prefs: DEFAULT_PREFS, raw: {} });
    expect(DEFAULT_PREFS).toEqual({
      launchAtLogin: false,
      hideToTrayOnClose: true,
      keepRunningOnClose: true,
      dockMode: 'dockAndMenuBar',
      showFocusInMenu: true,
      openForAgents: true,
    });
  });

  it('gives defaults for an unreadable or non-object file', () => {
    fs.writeFileSync(file, '{not json');
    expect(loadPrefs(fs, file).prefs).toEqual(DEFAULT_PREFS);
    fs.writeFileSync(file, '[1,2]');
    expect(loadPrefs(fs, file)).toEqual({ prefs: DEFAULT_PREFS, raw: {} });
  });

  it('reads a file written by the Linux-only module with its old rules', () => {
    fs.writeFileSync(file, JSON.stringify({ launchAtLogin: true, hideToTrayOnClose: false }));
    expect(loadPrefs(fs, file).prefs).toEqual({ ...DEFAULT_PREFS, launchAtLogin: true, hideToTrayOnClose: false });
  });

  it('keeps the old truthiness rules for the Linux keys', () => {
    // launchAtLogin only when exactly true; hideToTrayOnClose unless exactly false.
    expect(normalizePrefs({ launchAtLogin: 'yes', hideToTrayOnClose: 0 })).toMatchObject({
      launchAtLogin: false,
      hideToTrayOnClose: true,
    });
  });

  it('falls back to defaults for new keys with a wrong type or value', () => {
    expect(normalizePrefs({ keepRunningOnClose: 'no', dockMode: 'floating', showFocusInMenu: 1 })).toEqual(
      DEFAULT_PREFS,
    );
  });

  it('applies only known keys with the right type', () => {
    const next = applyPrefsPatch(DEFAULT_PREFS, {
      dockMode: 'menuBarOnly',
      showFocusInMenu: false,
      keepRunningOnClose: 'x',
      launchAtLogin: true,
      other: 1,
    });
    expect(next).toEqual({ ...DEFAULT_PREFS, dockMode: 'menuBarOnly', showFocusInMenu: false, launchAtLogin: true });
    expect(applyPrefsPatch(DEFAULT_PREFS, { dockMode: 'nowhere' }).dockMode).toBe('dockAndMenuBar');
    expect(applyPrefsPatch(DEFAULT_PREFS, null)).toEqual(DEFAULT_PREFS);
  });

  it('preserves unknown keys across load and save', () => {
    fs.writeFileSync(file, JSON.stringify({ launchAtLogin: true, futureKey: { a: 1 }, hideToTrayOnClose: true }));
    const { prefs, raw } = loadPrefs(fs, file);
    const result = savePrefs(fs, file, raw, applyPrefsPatch(prefs, { dockMode: 'dockOnly' }));
    expect(result.ok).toBe(true);
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(onDisk).toEqual({
      launchAtLogin: true,
      futureKey: { a: 1 },
      hideToTrayOnClose: true,
      keepRunningOnClose: true,
      dockMode: 'dockOnly',
      showFocusInMenu: true,
      openForAgents: true,
    });
    expect(loadPrefs(fs, file).prefs.dockMode).toBe('dockOnly');
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('reports a failed write and leaves the old file and no tmp behind', () => {
    fs.writeFileSync(file, JSON.stringify({ launchAtLogin: true }));
    const failingFs = { ...fs, renameSync: () => { throw new Error('EXDEV'); } } as unknown as typeof fs;
    const result = savePrefs(failingFs, file, {}, DEFAULT_PREFS);
    expect(result.ok).toBe(false);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ launchAtLogin: true });
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });
});
