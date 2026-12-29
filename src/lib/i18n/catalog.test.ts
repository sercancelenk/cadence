import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS script without types
import { allowList, isAllowed, unwrappedTexts, wrappedTexts } from '../../../scripts/i18n/scan.mjs';
import { CATALOG_FILES, TURKISH } from './tr';

type Wrapped = { key: string; source: string; file: string; line: number };
type Lead = { file: string; line: number; text: string };

const MAIN_TURKISH = createRequire(import.meta.url)('../../../electron/i18n/tr.cjs') as Record<string, string>;
const { keys, bad } = wrappedTexts() as { keys: Wrapped[]; bad: string[] };
const inWindow = keys.filter((k) => k.file.startsWith('src/'));
const inMain = keys.filter((k) => k.file.startsWith('electron/'));

const missing = (used: Wrapped[], catalog: Record<string, string>) => [
  ...new Set(used.filter((k) => !catalog[k.key]?.trim()).map((k) => `${k.file}:${k.line} ${k.key}`)),
];
const unused = (used: Wrapped[], catalog: Record<string, string>) => {
  const seen = new Set(used.map((k) => k.key));
  return Object.keys(catalog).filter((key) => !seen.has(key));
};
/** `{names}` and `<tags>` of a text, sorted; a translation may reorder them but not lose or invent one. */
const slots = (text: string) => [...new Set(text.match(/\{\w+\}|<\/?\w+>/g) ?? [])].sort().join(' ');

/** `<key>` is part of the sample here, and the menu names the app so that no suffix touches `{app}`. */
const OTHER_SLOTS = new Set(['Bearer <key>', 'About {app}', 'Hide {app}', 'Quit {app}']);

describe('interface text catalogs', () => {
  it('reads the source', () => {
    expect(inWindow.length).toBeGreaterThan(3000);
    expect(inMain.length).toBeGreaterThan(300);
    expect(bad).toEqual([]);
  });

  it('has a Turkish text for every wrapped text, and none that no code uses', () => {
    expect(missing(inWindow, TURKISH)).toEqual([]);
    expect(missing(inMain, MAIN_TURKISH)).toEqual([]);
    expect(unused(inWindow, TURKISH)).toEqual([]);
    expect(unused(inMain, MAIN_TURKISH)).toEqual([]);
  });

  it('holds each key in one file only', () => {
    const count = Object.values(CATALOG_FILES).reduce((n, file) => n + Object.keys(file).length, 0);
    expect(count).toBe(Object.keys(TURKISH).length);
  });

  it('keeps every value and element of the English text', () => {
    const wrong = [...Object.entries(TURKISH), ...Object.entries(MAIN_TURKISH)].filter(
      ([key, text]) => !OTHER_SLOTS.has(key) && slots(key.replace(/^[\w -]+::/, '')) !== slots(text),
    );
    expect(wrong).toEqual([]);
  });

  it('never glues a Turkish suffix to a value', () => {
    const glued = [...Object.values(TURKISH), ...Object.values(MAIN_TURKISH)].filter((text) =>
      /\{\w+\}[”"]?['’][a-zçğıöşü]/.test(text),
    );
    expect(glued).toEqual([]);
  });

  it('leaves no new text on screen unwrapped (texts English on purpose are in scripts/i18n/allow.json)', () => {
    const allow = allowList();
    const leads = (unwrappedTexts() as Lead[]).filter((lead) => !isAllowed(allow, lead));
    expect(leads.map((l) => `${l.file}:${l.line} ${l.text}`)).toEqual([]);
  });
});
