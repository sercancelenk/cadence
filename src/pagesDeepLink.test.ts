import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * Runs the two inline scripts that carry a deep link across the static
 * host's 404 page, taken verbatim from the shipped HTML:
 *  - landing/404.html  (#cadence-404-redirect): save the URL, bounce to the app root;
 *  - index.html        (#cadence-deep-link-restore): put the URL back before the router starts.
 */

const ROOT = join(__dirname, '..');
const KEY = 'cadence.pages.deepLink.v1';
const APP_BASE = '/cadence/app/';

function inlineScript(file: string, id: string): string {
  const html = readFileSync(join(ROOT, file), 'utf8');
  const match = new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`).exec(html);
  if (!match) throw new Error(`script #${id} not found in ${file}`);
  return match[1];
}

const restoreSource = inlineScript('index.html', 'cadence-deep-link-restore');
const redirectSource = inlineScript('landing/404.html', 'cadence-404-redirect').replace(
  /__CADENCE_APP_BASE__/g,
  APP_BASE,
);

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => (data.has(k) ? (data.get(k) as string) : null),
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

/** The scripts end with `})(window);`, so `window` is the only free variable to provide. */
function run(source: string, fakeWindow: unknown) {
  new Function('window', source)(fakeWindow);
}

function restoreAt(pathname: string, stored: unknown, protocol = 'https:') {
  const storage = memoryStorage(
    stored === undefined ? {} : { [KEY]: typeof stored === 'string' ? stored : JSON.stringify(stored) },
  );
  const replaceState = vi.fn();
  run(restoreSource, {
    location: { protocol, pathname },
    sessionStorage: storage,
    history: { replaceState },
  });
  return { replaceState, storage };
}

describe('index.html deep-link restore', () => {
  const fresh = (u: string) => ({ url: u, at: Date.now() });

  it('restores a saved app URL with its query and hash, then forgets it', () => {
    const { replaceState, storage } = restoreAt(APP_BASE, fresh('/cadence/app/todos?focus=a#x'));
    expect(replaceState).toHaveBeenCalledWith(null, '', '/cadence/app/todos?focus=a#x');
    expect(storage.data.has(KEY)).toBe(false);
  });

  it('is a no-op under file:// (desktop), even with a saved URL', () => {
    const { replaceState, storage } = restoreAt('/Applications/Cadence/index.html', fresh('/x'), 'file:');
    expect(replaceState).not.toHaveBeenCalled();
    expect(storage.data.has(KEY)).toBe(true);
  });

  it('is a no-op when nothing was saved', () => {
    expect(restoreAt(APP_BASE, undefined).replaceState).not.toHaveBeenCalled();
  });

  it.each([
    ['outside the app base', fresh('/elsewhere/todos')],
    ['protocol-relative', fresh('//evil.example/cadence/app/x')],
    ['absolute URL', fresh('https://evil.example/cadence/app/x')],
    ['backslash', fresh('/cadence/app/\\evil')],
    ['the base itself', fresh('/cadence/app/')],
    ['stale', { url: '/cadence/app/todos', at: Date.now() - 120_000 }],
    ['from the future', { url: '/cadence/app/todos', at: Date.now() + 120_000 }],
    ['malformed JSON', '{not json'],
    ['wrong shape', { url: 42, at: Date.now() }],
  ])('ignores and drops a saved value that is %s', (_label, stored) => {
    const { replaceState, storage } = restoreAt(APP_BASE, stored);
    expect(replaceState).not.toHaveBeenCalled();
    expect(storage.data.has(KEY)).toBe(false);
  });

  it('does not restore when the page is not a directory root', () => {
    const { replaceState } = restoreAt('/cadence/app/index.html', fresh('/cadence/app/todos'));
    expect(replaceState).not.toHaveBeenCalled();
  });
});

function redirectAt(pathname: string, search = '', hash = '') {
  const storage = memoryStorage();
  const replace = vi.fn();
  const listeners: Array<() => void> = [];
  const documentElement = { className: '', setAttribute: vi.fn() };
  run(redirectSource, {
    location: { pathname, search, hash, replace },
    sessionStorage: storage,
    document: {
      documentElement,
      addEventListener: (_type: string, fn: () => void) => listeners.push(fn),
      getElementById: () => null,
    },
  });
  return { replace, storage, listeners, documentElement };
}

describe('landing/404.html redirect', () => {
  it('saves an in-app deep link and bounces to the app root', () => {
    const { replace, storage, documentElement } = redirectAt('/cadence/app/todos', '?focus=a', '#x');
    expect(replace).toHaveBeenCalledWith(APP_BASE);
    const saved = JSON.parse(storage.data.get(KEY) as string) as { url: string; at: number };
    expect(saved.url).toBe('/cadence/app/todos?focus=a#x');
    expect(Math.abs(Date.now() - saved.at)).toBeLessThan(5_000);
    expect(documentElement.className).toBe('is-redirecting');
  });

  it('shows the not-found page for a path outside the app', () => {
    const { replace, storage, listeners } = redirectAt('/cadence/no-such-page');
    expect(replace).not.toHaveBeenCalled();
    expect(storage.data.size).toBe(0);
    expect(listeners).toHaveLength(1);
  });

  it.each(['/cadence/app/', '/cadence/app/index.html'])(
    'never redirects the app root to itself (%s), so a stale 404 cannot loop',
    (path) => {
      const { replace, documentElement, listeners } = redirectAt(path);
      expect(replace).not.toHaveBeenCalled();
      listeners.forEach((fn) => fn());
      expect(documentElement.setAttribute).toHaveBeenCalledWith('data-mode', 'app-unavailable');
    },
  );

  it('round-trips: what 404.html saves, index.html restores', () => {
    const { storage } = redirectAt('/cadence/app/teams/t1/people', '?a=1');
    const { replaceState } = restoreAt(APP_BASE, storage.data.get(KEY));
    expect(replaceState).toHaveBeenCalledWith(null, '', '/cadence/app/teams/t1/people?a=1');
  });
});
