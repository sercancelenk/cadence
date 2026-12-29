import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/** The two small windows load this file before their own script; `?lang=tr` comes from the main process. */
const script = fs.readFileSync(path.join(__dirname, 'pageText.js'), 'utf8');
const pages = ['stickies/index.html', 'quickCapture/index.html'].map((file) => ({
  file,
  html: fs.readFileSync(path.join(__dirname, '..', file), 'utf8'),
}));
type PageWindow = Window & { cadencePageText?: (source: string) => string };

function open(html: string, query: string) {
  window.history.replaceState(null, '', `/${query}`);
  document.title = /<title>(.*)<\/title>/.exec(html)![1]!;
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '');
  new Function(script)();
  return (window as PageWindow).cadencePageText!;
}
const texts = () => [
  document.title,
  ...[...document.querySelectorAll('*')].flatMap((el) => [
    ...['aria-label', 'title', 'placeholder'].map((name) => el.getAttribute(name) ?? ''),
    ...[...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue!.trim()),
  ]),
].filter((text) => /[A-Za-z]{2}/.test(text));

afterEach(() => {
  delete (window as PageWindow).cadencePageText;
  document.documentElement.lang = '';
  window.history.replaceState(null, '', '/');
});

describe.each(pages)('texts of $file', ({ html }) => {
  it('stay as written in English', () => {
    open(html, '');
    const before = texts();
    document.body.innerHTML = '';
    const ui = open(html, '?lang=en');
    expect(texts()).toEqual(before);
    expect(ui('Untitled note')).toBe('Untitled note');
  });

  it('are all Turkish with ?lang=tr, without touching the page structure', () => {
    open(html, '');
    const english = texts();
    const elements = document.querySelectorAll('*').length;
    open(html, '?lang=tr');
    expect(texts().filter((text) => english.includes(text))).toEqual([]);
    expect(document.querySelectorAll('*').length).toBe(elements);
    expect(document.documentElement.lang).toBe('tr');
  });

  it('show English for a text without an entry', () => {
    const ui = open(html, '?lang=tr');
    expect(ui('No such text')).toBe('No such text');
    expect(ui('constructor')).toBe('constructor');
  });
});

it('every text the page scripts ask for has an entry', () => {
  const ui = open(pages[0]!.html, '?lang=tr');
  for (const file of ['stickies/sticky.js', 'quickCapture/quickCapture.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const errors = /const ERRORS = \{([\s\S]*?)\};/.exec(source)![1]!;
    const asked = [...errors.matchAll(/: '([^']+)'/g), ...source.matchAll(/ui\([^)]*?'([^']{4,})'\)/g)].map((m) => m[1]!);
    expect(asked.length).toBeGreaterThan(5);
    for (const text of asked) expect(ui(text), text).not.toBe(text);
  }
});
