import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UI_LANGUAGE_STORAGE_KEY } from './language';

const TEXTS = {
  'New note': 'Yeni not',
  'Delete “{name}”?': '“{name}” silinsin mi?',
  '{n} task': '{n} görev',
  '{n} tasks': '{n} görev',
  'archive::Restore': 'Arşivden çıkar',
  Restore: 'Geri yükle',
  'Press <b>Undo</b> or {key}.': '{key} ya da <b>Geri al</b>.',
  Empty: '',
};

async function load(language: string | null) {
  vi.resetModules();
  if (language === null) localStorage.removeItem(UI_LANGUAGE_STORAGE_KEY);
  else localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, language);
  vi.doMock('./tr', () => ({ TURKISH: TEXTS }));
  return import('./index');
}

afterEach(() => {
  localStorage.clear();
  vi.doUnmock('./tr');
  vi.resetModules();
});

describe('interface texts', () => {
  it.each([null, 'en', 'de', '{"broken'])('stays English when the stored language is %s', async (stored) => {
    const i18n = await load(stored);
    expect(i18n.uiLanguage).toBe('en');
    expect(i18n.t('New note')).toBe('New note');
    expect(i18n.tn(1, '{n} task', '{n} tasks')).toBe('1 task');
    expect(i18n.tn(0, '{n} task', '{n} tasks')).toBe('0 tasks');
    expect(i18n.displayLocale()).toBeUndefined();
  });

  it('stays English when storage cannot be read', async () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.resetModules();
    const i18n = await import('./index');
    spy.mockRestore();
    expect(i18n.uiLanguage).toBe('en');
  });

  it('shows the Turkish text, its context variant and plurals', async () => {
    const i18n = await load('tr');
    expect(i18n.t('New note')).toBe('Yeni not');
    expect(i18n.tc('archive', 'Restore')).toBe('Arşivden çıkar');
    expect(i18n.tc('backup', 'Restore')).toBe('Geri yükle');
    expect(i18n.tn(3, '{n} task', '{n} tasks')).toBe('3 görev');
    expect(i18n.displayLocale()).toBe('tr-TR');
  });

  it('shows English for a missing or empty entry, never a key name', async () => {
    const i18n = await load('tr');
    expect(i18n.t('Not in the catalog')).toBe('Not in the catalog');
    expect(i18n.t('Empty')).toBe('Empty');
    expect(i18n.tc('menu', 'Only here')).toBe('Only here');
    expect(i18n.t('constructor')).toBe('constructor');
  });

  it('shows user text exactly as written', async () => {
    const i18n = await load('tr');
    expect(i18n.t('Delete “{name}”?', { name: '$& {name} <b>New note</b>' })).toBe(
      '“$& {name} <b>New note</b>” silinsin mi?',
    );
  });

  it('puts elements where the translation wants them and escapes values', async () => {
    const i18n = await load('tr');
    const html = renderToStaticMarkup(
      createElement(
        'p',
        null,
        i18n.tx('Press <b>Undo</b> or {key}.', { b: (c) => createElement('strong', null, c), key: '<i>x</i>' }),
      ),
    );
    expect(html).toBe('<p>&lt;i&gt;x&lt;/i&gt; ya da <strong>Geri al</strong>.</p>');
  });
});
