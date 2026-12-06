import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Build-time pieces that only the web (GitHub Pages) bundle needs, plus the
 * Excalidraw font copy both runtimes need. Everything web-only is switched on
 * by the caller with the `isPwa` flag from vite.config.ts; with the flag off
 * these plugins leave the Electron bundle untouched.
 */

/* ------------------------------------------------------------------ */
/* Content-Security-Policy (web build only)                            */
/* ------------------------------------------------------------------ */

/**
 * Origins the web build calls with fetch, from the code:
 *  - Google Drive sync: token exchange and revoke (`src/lib/syncBackends/gdriveAuth.ts`),
 *    Drive REST and upload API (`src/lib/syncBackends/gdrive.ts`).
 *  - Hosted AI presets (`src/lib/aiPresets.ts`).
 * Listed for the record: `https:` below already covers them, because a custom
 * AI gateway can live on any host (see `buildWebCsp`).
 */
export const WEB_CONNECT_ORIGINS = [
  'https://oauth2.googleapis.com',
  'https://www.googleapis.com',
  'https://api.anthropic.com',
  'https://api.openai.com',
  'https://generativelanguage.googleapis.com',
] as const;

/** sha256 source expressions for every inline `<script>` (no `src`) in the HTML. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (/\bsrc\s*=/i.test(m[1])) continue;
    const digest = createHash('sha256').update(m[2], 'utf8').digest('base64');
    hashes.push(`'sha256-${digest}'`);
  }
  return hashes;
}

export function buildWebCsp(scriptHashes: readonly string[]): string {
  return [
    "default-src 'self'",
    // Bundled modules plus the inline pre-paint scripts in index.html, by hash.
    ['script-src', "'self'", ...scriptHashes].join(' '),
    // Tiptap/ProseMirror, Mermaid (SVG <style>) and Excalidraw write inline styles.
    "style-src 'self' 'unsafe-inline'",
    // Self-hosted UI and Excalidraw fonts; Excalidraw inlines fonts as data: on export.
    "font-src 'self' data:",
    // Pasted/attached images are data: or blob: URLs; no remote images.
    "img-src 'self' data: blob:",
    // `https:` because a custom AI gateway (Settings) can be any host;
    // localhost/127.0.0.1 for a local gateway (the only http hosts a https page may call).
    ['connect-src', "'self'", 'data:', 'blob:', ...WEB_CONNECT_ORIGINS, 'https:', 'http://localhost:*', 'http://127.0.0.1:*'].join(' '),
    // Excalidraw's font-subsetting worker and any blob worker.
    "worker-src 'self' blob:",
    // The AI HTML preview is a sandboxed srcdoc frame (no fetch); nothing else is framed.
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/** Adds the CSP meta right after `<meta charset>`, before any script it governs. */
export function injectWebCsp(html: string): string {
  const csp = buildWebCsp(inlineScriptHashes(html));
  const tag = `<meta http-equiv="Content-Security-Policy" content="${csp}" />`;
  const charset = /<meta\s+charset=[^>]*>/i.exec(html);
  if (charset) {
    const at = charset.index + charset[0].length;
    return `${html.slice(0, at)}\n    ${tag}${html.slice(at)}`;
  }
  const head = /<head[^>]*>/i.exec(html);
  if (!head) throw new Error('webCspPlugin: index.html has no <head>.');
  const at = head.index + head[0].length;
  return `${html.slice(0, at)}\n    ${tag}${html.slice(at)}`;
}

/**
 * Web build only: GitHub Pages cannot send headers, so the policy is a meta
 * tag. Electron sets its own header in electron/main.cjs; two policies would
 * intersect, so the Electron bundle must not get this tag.
 */
export function webCspPlugin(enabled: boolean): Plugin {
  return {
    name: 'cadence:web-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return enabled ? injectWebCsp(html) : html;
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* Web release version                                                 */
/* ------------------------------------------------------------------ */

const STABLE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/** Newest `v<x>.<y>.<z>` tag without a pre-release suffix, without the `v`; '' if none. */
export function newestStableTag(tags: readonly string[]): string {
  let best: number[] | null = null;
  for (const raw of tags) {
    const m = STABLE_TAG.exec(raw.trim());
    if (!m) continue;
    const parts = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (!best || parts[0] > best[0] || (parts[0] === best[0] && (parts[1] > best[1] || (parts[1] === best[1] && parts[2] > best[2])))) {
      best = parts;
    }
  }
  return best ? best.join('.') : '';
}

/** `v*` tags reachable from HEAD; empty when git or the tags are unavailable. */
export function gitReachableTags(cwd: string): string[] {
  try {
    const out = execFileSync('git', ['tag', '--list', 'v*', '--merged', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    });
    return out.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** Short SHA of HEAD and the `v*` tags that point exactly at it; empty when git is unavailable. */
export function gitHead(cwd: string): { shortSha: string; tagsAtHead: string[] } {
  const run = (args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim();
  try {
    const shortSha = run(['rev-parse', '--short', 'HEAD']);
    const tagsAtHead = run(['tag', '--list', 'v*', '--points-at', 'HEAD']).split('\n').filter(Boolean);
    return { shortSha, tagsAtHead };
  } catch {
    return { shortSha: '', tagsAtHead: [] };
  }
}

/**
 * Value of `import.meta.env.CADENCE_WEB_VERSION`: '' for the Electron bundle;
 * for the web bundle CADENCE_APP_VERSION when set, else the newest stable
 * release tag reachable from git, else ''. When HEAD is not exactly on that
 * tag, `+<short sha>` is appended so a deploy ahead of the tag is distinguishable.
 */
export function resolveWebVersion(opts: {
  isPwa: boolean;
  envVersion: string | undefined;
  listTags: () => readonly string[];
  head?: () => { shortSha: string; tagsAtHead: readonly string[] };
}): string {
  if (!opts.isPwa) return '';
  const fromEnv = (opts.envVersion ?? '').trim();
  if (fromEnv) return fromEnv;
  const tag = newestStableTag(opts.listTags());
  if (!tag || !opts.head) return tag;
  const { shortSha, tagsAtHead } = opts.head();
  if (!shortSha || tagsAtHead.map((t) => t.trim()).includes(`v${tag}`)) return tag;
  return `${tag}+${shortSha}`;
}

/* ------------------------------------------------------------------ */
/* Excalidraw fonts (both runtimes)                                    */
/* ------------------------------------------------------------------ */

/** Output folder; `src/features/sketch/excalidrawAssets.ts` points Excalidraw here. */
export const EXCALIDRAW_ASSET_DIR = 'excalidraw-assets';

/**
 * Xiaolai is the CJK fallback: 209 files, 12.5 MB. Left out to keep the
 * desktop installer and the Pages artifact small; CJK text in Sketch falls
 * back to a system font (its request for the missing file answers 404).
 */
/** Licence notice for the copied families (checked upstream), emitted next to the fonts. */
export const EXCALIDRAW_FONT_LICENCES = 'excalidraw-fonts-LICENSES.txt';

export const UI_FONT_LICENCE_OUTPUT = 'licenses/PlusJakartaSans-OFL.txt';

export const EXCALIDRAW_SKIPPED_FONT_DIRS = ['Xiaolai'] as const;

export function excalidrawFontFiles(fontsRoot: string): string[] {
  if (!existsSync(fontsRoot)) {
    throw new Error(`excalidrawFontsPlugin: ${fontsRoot} not found (is @excalidraw/excalidraw installed?)`);
  }
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (dir === fontsRoot && (EXCALIDRAW_SKIPPED_FONT_DIRS as readonly string[]).includes(name)) continue;
        walk(full);
      } else if (name.endsWith('.woff2')) {
        out.push(relative(fontsRoot, full).split(sep).join('/'));
      }
    }
  };
  walk(fontsRoot);
  return out.sort();
}

const ESM_FALLBACK_START = '`https://esm.sh/';
const ESM_FALLBACK_END = '/dist/prod/`';

/**
 * Excalidraw appends `https://esm.sh/<pkg>@<version>/dist/prod/` to the src
 * list of every font face it builds, after `EXCALIDRAW_ASSET_PATH`. Chromium
 * checks every src URL against the CSP when a FontFace is constructed, so even
 * with the bundled fonts loading fine, each face logs a font-src violation
 * (web and desktop). Point the fallback at the same bundled folder instead
 * (or, if the asset path was never set, at the page itself: never off-site).
 * Returns null when the code has no such fallback.
 */
export function replaceExcalidrawCdnFallback(code: string): string | null {
  const start = code.indexOf(ESM_FALLBACK_START);
  if (start === -1) return null;
  const end = code.indexOf(ESM_FALLBACK_END, start);
  if (end === -1 || end - start > 300) return null;
  const replacement =
    '(typeof window!=="undefined"&&typeof window.EXCALIDRAW_ASSET_PATH==="string"' +
    '?window.EXCALIDRAW_ASSET_PATH:String(globalThis.location&&globalThis.location.href))';
  return code.slice(0, start) + replacement + code.slice(end + ESM_FALLBACK_END.length);
}

/**
 * Copies the Excalidraw fonts from the installed package into
 * `<outDir>/excalidraw-assets/fonts/`, serves them in dev, and replaces the
 * library's esm.sh font fallback (see `replaceExcalidrawCdnFallback`). Copying
 * from node_modules (not a vendored copy) keeps the hashed file names in step
 * with the installed Excalidraw version. The build fails if any output chunk
 * still names esm.sh, so an Excalidraw upgrade that moves the fallback is caught.
 */
export function excalidrawFontsPlugin(): Plugin {
  let fontsRoot = '';
  let licenceFile = '';
  let uiFontDir = '';
  let base = '/';
  return {
    name: 'cadence:excalidraw-fonts',
    transform(code, id) {
      if (!/[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/]/.test(id)) return null;
      const out = replaceExcalidrawCdnFallback(code);
      return out === null ? null : { code: out, map: null };
    },
    renderChunk(code, chunk) {
      if (code.includes('https://esm.sh/')) {
        this.error(`${chunk.fileName} still loads Excalidraw assets from esm.sh; update replaceExcalidrawCdnFallback.`);
      }
      return null;
    },
    configResolved(config) {
      fontsRoot = join(config.root, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts');
      licenceFile = join(config.root, 'scripts', 'vite', EXCALIDRAW_FONT_LICENCES);
      uiFontDir = join(config.root, 'src', 'assets', 'fonts', 'plus-jakarta-sans');
      base = config.base;
    },
    configureServer(server) {
      const prefix = `${base.endsWith('/') ? base : `${base}/`}${EXCALIDRAW_ASSET_DIR}/fonts/`;
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (!path.startsWith(prefix)) return next();
        const rel = decodeURIComponent(path.slice(prefix.length));
        if (rel.includes('..') || !rel.endsWith('.woff2')) return next();
        const file = join(fontsRoot, rel);
        if (!existsSync(file)) return next();
        res.setHeader('Content-Type', 'font/woff2');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: `${EXCALIDRAW_ASSET_DIR}/fonts/LICENSES.txt`,
        source: readFileSync(licenceFile, 'utf8'),
      });
      // The self-hosted UI font (src/styles/fonts.css) ships its licence too.
      this.emitFile({
        type: 'asset',
        fileName: UI_FONT_LICENCE_OUTPUT,
        source: readFileSync(join(uiFontDir, 'OFL.txt'), 'utf8'),
      });
      for (const rel of excalidrawFontFiles(fontsRoot)) {
        this.emitFile({
          type: 'asset',
          fileName: `${EXCALIDRAW_ASSET_DIR}/fonts/${rel}`,
          source: readFileSync(join(fontsRoot, rel)),
        });
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Route asset list for the service worker (web build only)            */
/* ------------------------------------------------------------------ */

export const ASSET_MANIFEST_FILE = 'asset-manifest.json';

export type AssetManifest = { assets: string[] };

export function buildAssetManifest(fileNames: readonly string[]): AssetManifest {
  return { assets: fileNames.filter((f) => /^assets\/[^/]+\.(?:js|css)$/.test(f)).sort() };
}

/**
 * Web build only: emits `asset-manifest.json` with every built JS/CSS file, so
 * public/sw.js can cache the route chunks in the background after activation
 * and pages never opened online still open offline.
 */
export function assetManifestPlugin(enabled: boolean): Plugin {
  return {
    name: 'cadence:asset-manifest',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      if (!enabled) return;
      this.emitFile({
        type: 'asset',
        fileName: ASSET_MANIFEST_FILE,
        source: JSON.stringify(buildAssetManifest(Object.keys(bundle))),
      });
    },
  };
}
