import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { IndexHtmlTransformContext, Plugin } from 'vite';
import {
  ASSET_MANIFEST_FILE,
  EXCALIDRAW_ASSET_DIR,
  assetManifestPlugin,
  buildAssetManifest,
  buildWebCsp,
  excalidrawFontFiles,
  inlineScriptHashes,
  newestStableTag,
  replaceExcalidrawCdnFallback,
  EXCALIDRAW_FONT_LICENCES,
  EXCALIDRAW_SKIPPED_FONT_DIRS,
  resolveWebVersion,
  webCspPlugin,
} from '../scripts/vite/webBuild';
import { EXCALIDRAW_ASSET_DIR as APP_EXCALIDRAW_ASSET_DIR, excalidrawAssetPath } from './features/sketch/excalidrawAssets';

const ROOT = join(__dirname, '..');

type HtmlHook = { order?: string; handler: (html: string, ctx: IndexHtmlTransformContext) => string };

function runHtmlHook(plugin: Plugin, html: string): string {
  const hook = plugin.transformIndexHtml as HtmlHook;
  return hook.handler(html, {} as IndexHtmlTransformContext);
}

/** Fixed input, so the plugin tests do not depend on what index.html holds at the moment. */
const FIXTURE_HTML = [
  '<!doctype html>',
  '<html><head>',
  '<meta charset="UTF-8" />',
  '<script id="a">(function () { var x = 1; })();</script>',
  '<script>document.documentElement.dataset.t = "1";</script>',
  '<script type="module" crossorigin src="/cadence/app/assets/index-abc.js"></script>',
  '</head><body><div id="root"></div></body></html>',
].join('\n');

const CSP_META = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/;

describe('web CSP plugin', () => {
  function inlineBodies(html: string): string[] {
    return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  }

  function expectPolicyFor(source: string) {
    const out = runHtmlHook(webCspPlugin(true), source);
    expect(out.match(/http-equiv="Content-Security-Policy"/g) ?? []).toHaveLength(1);
    expect(out.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(out.indexOf('<script'));
    const csp = CSP_META.exec(out)?.[1] ?? '';
    const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src ')) ?? '';
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    const bodies = inlineBodies(source);
    for (const body of bodies) {
      expect(scriptSrc).toContain(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
    }
    return bodies;
  }

  it('leaves the Electron-style build (isPwa off) without any CSP meta', () => {
    const out = runHtmlHook(webCspPlugin(false), FIXTURE_HTML);
    expect(out).toBe(FIXTURE_HTML);
    expect(out).not.toMatch(/http-equiv=["']?Content-Security-Policy/i);
  });

  it('adds one CSP meta to the web build, before every script, with a hash per inline script', () => {
    expect(expectPolicyFor(FIXTURE_HTML)).toHaveLength(2);
  });

  it('covers the inline scripts of the real index.html', () => {
    // Read here, not at import: one read per run, compared with itself.
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    expect(expectPolicyFor(html).length).toBeGreaterThanOrEqual(2);
    expect(runHtmlHook(webCspPlugin(false), html)).toBe(html);
  });

  it('only runs in builds and after the other HTML transforms', () => {
    const plugin = webCspPlugin(true);
    expect(plugin.apply).toBe('build');
    expect((plugin.transformIndexHtml as HtmlHook).order).toBe('post');
  });

  it('hashes inline scripts only', () => {
    const html = '<script src="/a.js"></script><script type="module" src="x"></script><script>a()</script>';
    expect(inlineScriptHashes(html)).toEqual([`'sha256-${createHash('sha256').update('a()').digest('base64')}'`]);
  });

  it('locks down the directives that do not depend on the app', () => {
    const csp = buildWebCsp([]);
    const d = new Map(csp.split('; ').map((part) => [part.split(' ')[0], part.slice(part.indexOf(' ') + 1)]));
    expect(d.get('default-src')).toBe("'self'");
    expect(d.get('object-src')).toBe("'none'");
    expect(d.get('base-uri')).toBe("'self'");
    expect(d.get('form-action')).toBe("'self'");
    expect(d.get('img-src')).toBe("'self' data: blob:");
    expect(d.get('worker-src')).toBe("'self' blob:");
    // A meta CSP cannot carry frame-ancestors (browsers ignore it and warn).
    expect(d.has('frame-ancestors')).toBe(false);
    expect(d.get('connect-src')).toContain('https://oauth2.googleapis.com');
    expect(d.get('connect-src')).toContain('http://localhost:*');
  });
});

describe('web version resolver', () => {
  const tags = ['v2026.12.93', 'v2026.12.92-beta.1', 'v2026.12.91', 'v2026.9.100', 'v2026.12.100-beta.1', 'nightly'];

  it('is empty for the Electron bundle, whatever the environment says', () => {
    const listTags = vi.fn(() => tags);
    expect(resolveWebVersion({ isPwa: false, envVersion: '2026.12.93', listTags })).toBe('');
    expect(listTags).not.toHaveBeenCalled();
  });

  it('prefers CADENCE_APP_VERSION', () => {
    const listTags = vi.fn(() => tags);
    expect(resolveWebVersion({ isPwa: true, envVersion: ' 2026.12.94 ', listTags })).toBe('2026.12.94');
    expect(listTags).not.toHaveBeenCalled();
  });

  it('falls back to the newest stable tag, skipping betas and comparing numerically', () => {
    expect(resolveWebVersion({ isPwa: true, envVersion: undefined, listTags: () => tags })).toBe('2026.12.93');
    expect(resolveWebVersion({ isPwa: true, envVersion: '', listTags: () => tags })).toBe('2026.12.93');
    expect(newestStableTag(['v1.2.10', 'v1.2.9', 'v1.10.0-beta.1'])).toBe('1.2.10');
  });

  it('appends the short sha when HEAD is past the newest stable tag', () => {
    const base = { isPwa: true, envVersion: undefined, listTags: () => tags };
    expect(resolveWebVersion({ ...base, head: () => ({ shortSha: 'abc1234', tagsAtHead: [] }) })).toBe('2026.12.93+abc1234');
    expect(resolveWebVersion({ ...base, head: () => ({ shortSha: 'abc1234', tagsAtHead: ['v2026.12.93'] }) })).toBe(
      '2026.12.93',
    );
    // A beta tag on HEAD does not make it the stable release.
    expect(
      resolveWebVersion({ ...base, head: () => ({ shortSha: 'abc1234', tagsAtHead: ['v2026.12.94-beta.1'] }) }),
    ).toBe('2026.12.93+abc1234');
    expect(resolveWebVersion({ ...base, head: () => ({ shortSha: '', tagsAtHead: [] }) })).toBe('2026.12.93');
    expect(resolveWebVersion({ ...base, envVersion: '2026.12.94', head: () => ({ shortSha: 'x', tagsAtHead: [] }) })).toBe(
      '2026.12.94',
    );
  });

  it('is empty when there is no env value and no stable tag', () => {
    expect(resolveWebVersion({ isPwa: true, envVersion: undefined, listTags: () => [] })).toBe('');
    expect(resolveWebVersion({ isPwa: true, envVersion: undefined, listTags: () => ['v2026.12.92-beta.1'] })).toBe('');
  });
});

describe('route asset manifest', () => {
  it('lists built JS and CSS only', () => {
    expect(
      buildAssetManifest(['index.html', 'assets/b.js', 'assets/a.css', 'assets/x.woff2', 'excalidraw-assets/fonts/A/a.woff2', 'sw.js']),
    ).toEqual({ assets: ['assets/a.css', 'assets/b.js'] });
  });

  it('is emitted only for the web build', () => {
    const emit = (enabled: boolean) => {
      const emitFile = vi.fn();
      const hook = assetManifestPlugin(enabled).generateBundle as (this: unknown, o: unknown, b: Record<string, unknown>) => void;
      hook.call({ emitFile }, {}, { 'assets/a.js': {}, 'index.html': {} });
      return emitFile;
    };
    expect(emit(false)).not.toHaveBeenCalled();
    const emitted = emit(true);
    expect(emitted).toHaveBeenCalledWith({
      type: 'asset',
      fileName: ASSET_MANIFEST_FILE,
      source: JSON.stringify({ assets: ['assets/a.js'] }),
    });
  });
});

describe('Excalidraw CDN fallback', () => {
  it('points the esm.sh font fallback at the bundled asset path', () => {
    const code =
      'P(jn,"ASSETS_FALLBACK_URL",`https://esm.sh/${M.PKG_NAME?`${M.PKG_NAME}@${M.PKG_VERSION}`:"@excalidraw/excalidraw"}/dist/prod/`);var Xo=jn;';
    const out = replaceExcalidrawCdnFallback(code);
    expect(out).not.toBeNull();
    expect(out).not.toContain('esm.sh');
    expect(out).toContain('window.EXCALIDRAW_ASSET_PATH');
    expect(out?.endsWith(');var Xo=jn;')).toBe(true);
  });

  it('finds the fallback in the installed Excalidraw build', () => {
    const dir = join(ROOT, 'node_modules/@excalidraw/excalidraw/dist/prod');
    const hits = readdirSync(dir)
      .filter((f) => f.endsWith('.js'))
      .filter((f) => replaceExcalidrawCdnFallback(readFileSync(join(dir, f), 'utf8')) !== null);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('leaves code without the fallback alone', () => {
    expect(replaceExcalidrawCdnFallback('const a = 1;')).toBeNull();
  });
});

describe('Excalidraw fonts', () => {
  it('copies the installed Excalidraw fonts, including the hand-drawn Excalifont, without the CJK set', () => {
    const files = excalidrawFontFiles(join(ROOT, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts'));
    expect(files.some((f) => f.startsWith('Excalifont/'))).toBe(true);
    expect(files.some((f) => f.startsWith('Xiaolai/'))).toBe(false);
  });

  it('names every copied family in the licence notice', () => {
    const notice = readFileSync(join(ROOT, 'scripts/vite', EXCALIDRAW_FONT_LICENCES), 'utf8').replace(/\s+/g, '');
    const families = readdirSync(join(ROOT, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts')).filter(
      (d) => !(EXCALIDRAW_SKIPPED_FONT_DIRS as readonly string[]).includes(d),
    );
    expect(families.length).toBeGreaterThan(0);
    for (const family of families) expect(notice).toContain(family);
    expect(existsSync(join(ROOT, 'src/assets/fonts/plus-jakarta-sans/OFL.txt'))).toBe(true);
  });

  it('points Excalidraw at the copied folder for both runtimes', () => {
    expect(APP_EXCALIDRAW_ASSET_DIR).toBe(EXCALIDRAW_ASSET_DIR);
    expect(excalidrawAssetPath('/cadence/app/', 'https://host.test/cadence/app/utilities/tools/sketch')).toBe(
      'https://host.test/cadence/app/excalidraw-assets/',
    );
    expect(excalidrawAssetPath('./', 'file:///Apps/Cadence.app/dist/index.html#/utilities/tools/sketch')).toBe(
      'file:///Apps/Cadence.app/dist/excalidraw-assets/',
    );
  });
});
