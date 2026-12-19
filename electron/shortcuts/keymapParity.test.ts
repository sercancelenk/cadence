import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { KEYMAP, RESERVED_ACCELERATORS_BY_PLATFORM } from '../../src/lib/keymap';

/** Main's copy (electron/shortcuts/keymapDefaults.cjs) must equal the renderer's table (src/lib/keymap.ts). */

const require = createRequire(import.meta.url);
type Entry = { id: string; scope: string; defaultAccelerator: string; defaultEnabled: boolean };
const km = require('./keymapDefaults.cjs') as {
  CUSTOMIZABLE_SHORTCUTS: Entry[];
  BUILT_IN_ACCELERATORS: Record<string, string>;
  RESERVED_ACCELERATORS_BY_PLATFORM: Record<string, string[]>;
};

const pick = (e: Entry) => ({ id: e.id, scope: e.scope, defaultAccelerator: e.defaultAccelerator, defaultEnabled: e.defaultEnabled });

describe('main keymap defaults equal the renderer table', () => {
  it('global entries: same ids, order, accelerators and on/off', () => {
    const renderer = KEYMAP.filter((e) => e.scope === 'global').map(pick as (e: unknown) => ReturnType<typeof pick>);
    const main = km.CUSTOMIZABLE_SHORTCUTS.filter((e) => e.scope === 'global').map(pick);
    expect(main).toEqual(renderer);
  });

  it('customizable app entries: same ids, order and accelerators', () => {
    const renderer = KEYMAP.filter((e) => e.scope === 'app' && e.customizable).map(pick as (e: unknown) => ReturnType<typeof pick>);
    const main = km.CUSTOMIZABLE_SHORTCUTS.filter((e) => e.scope === 'app').map(pick);
    expect(main).toEqual(renderer);
  });

  it('every renderer entry main can change is customizable there, and every other one is built-in in main', () => {
    const mainIds = new Set(km.CUSTOMIZABLE_SHORTCUTS.map((e) => e.id));
    for (const e of KEYMAP) {
      if (mainIds.has(e.id)) expect(e.customizable, e.id).toBe(true);
      else if (e.defaultAccelerator) expect(km.BUILT_IN_ACCELERATORS[e.id], e.id).toBe(e.defaultAccelerator);
    }
    expect(Object.keys(km.BUILT_IN_ACCELERATORS).sort()).toEqual(
      KEYMAP.filter((e) => !e.customizable && e.defaultAccelerator).map((e) => e.id).sort(),
    );
  });

  it('reserved keys per platform are the same lists', () => {
    expect(Object.keys(km.RESERVED_ACCELERATORS_BY_PLATFORM).sort()).toEqual(Object.keys(RESERVED_ACCELERATORS_BY_PLATFORM).sort());
    for (const [platform, list] of Object.entries(RESERVED_ACCELERATORS_BY_PLATFORM)) {
      expect([...km.RESERVED_ACCELERATORS_BY_PLATFORM[platform]!], platform).toEqual([...list]);
    }
  });
});
