import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
type I18n = {
  LANGUAGE_FILENAME: string;
  getLanguage: () => string;
  setLanguage: (v: unknown) => boolean;
  loadLanguage: (dir: string) => string;
  saveLanguage: (dir: string) => boolean;
  t: (s: string, vars?: Record<string, unknown>) => string;
  tn: (n: number, one: string, other: string) => string;
  pageLanguageQuery: () => Record<string, string>;
};
const i18n = require('./index.cjs') as I18n;

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-i18n-'));
});
afterEach(() => {
  i18n.setLanguage('en');
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('main process language', () => {
  it('is English with no file, a broken file or an unknown language', () => {
    i18n.setLanguage('tr');
    expect(i18n.loadLanguage(dir)).toBe('en');
    for (const content of ['{"lang', 'null', '{"language":"xx"}', '[]']) {
      fs.writeFileSync(path.join(dir, i18n.LANGUAGE_FILENAME), content);
      expect(i18n.loadLanguage(dir)).toBe('en');
    }
    expect(i18n.pageLanguageQuery()).toEqual({});
  });

  it('remembers Turkish for the next start and writes nothing else', () => {
    expect(i18n.setLanguage('tr')).toBe(true);
    expect(i18n.setLanguage('tr')).toBe(false);
    expect(i18n.saveLanguage(dir)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([i18n.LANGUAGE_FILENAME]);
    i18n.setLanguage('en');
    expect(i18n.loadLanguage(dir)).toBe('tr');
    expect(i18n.pageLanguageQuery()).toEqual({ lang: 'tr' });
  });

  it('goes on in the chosen language when the file cannot be written', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    i18n.setLanguage('tr');
    expect(i18n.saveLanguage(path.join(dir, 'missing'))).toBe(false);
    expect(i18n.getLanguage()).toBe('tr');
    warn.mockRestore();
  });

  it('falls back to English and shows values as written', () => {
    i18n.setLanguage('tr');
    expect(i18n.t('No such text {name}', { name: '{name} $&' })).toBe('No such text {name} $&');
    expect(i18n.t('toString')).toBe('toString');
    expect(i18n.tn(1, '{n} x', '{n} xs')).toBe('1 x');
  });
});
