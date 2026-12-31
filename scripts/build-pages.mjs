#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Assemble the GitHub Pages deploy folder.
 *
 * Layout we publish:
 *
 *   dist/
 *   ├── index.html              ← marketing landing (from landing/)
 *   ├── 404.html                ← deep-link bounce + "not found" (from landing/)
 *   ├── landing.css
 *   ├── whats-new/index.html    ← from docs/release-notes (scripts/release-notes.mjs)
 *   ├── icon.svg, favicon-32.png, …   (shared brand assets)
 *   ├── share.png               ← link preview picture (from landing/)
 *   ├── fonts/                  ← the app's own font (from src/assets/fonts)
 *   ├── screenshots/*.webp      ← from docs/screenshots
 *   └── app/                    ← the PWA bundle (built by Vite separately)
 *       ├── index.html
 *       ├── manifest.webmanifest
 *       ├── sw.js
 *       └── assets/…
 *
 * This script does NOT run Vite — call it AFTER `npm run build:pwa` so
 * `dist/app/` already exists. We only do the file shuffle for the landing,
 * the shared icons, the screenshots, and the site-root 404 page.
 *
 * Why a script (rather than shell)? Because the project supports Windows
 * + Linux contributors too and `cp -r` semantics differ across platforms.
 * Node's `fs.cp` is consistent everywhere.
 */
import { cp, mkdir, readdir, copyFile, access, rm, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildWhatsNew, readReleaseNotes } from './release-notes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const APP_BASE_PLACEHOLDER = '__CADENCE_APP_BASE__';

/** Same lookup as vite.config.ts for PWA builds. */
function pagesAppBase() {
  const base = process.env.CADENCE_BASE || process.env.LEEADMAN_BASE || '/cadence/app/';
  if (!/^\/([^/'"\\<>]+\/)+$/.test(base)) {
    throw new Error(`App base must look like /<site>/app/ (got ${base}).`);
  }
  return base;
}

async function ensureDir(p) {
  await mkdir(p, { recursive: true });
}

async function copyTree(from, to) {
  if (!existsSync(from)) {
    throw new Error(`Missing source: ${from}`);
  }
  await cp(from, to, { recursive: true });
}

async function safeCopyFile(from, to) {
  try {
    await access(from);
  } catch {
    return false;
  }
  await copyFile(from, to);
  return true;
}

/**
 * Wipe everything from `dist/` *except* `dist/app/`, which the PWA build
 * we just ran has populated. Past Electron / `vite build` invocations
 * leave their artifacts at `dist/` root, and those would pollute the
 * Pages upload (and override the landing's own index.html).
 */
async function cleanDistRoot() {
  if (!existsSync(dist)) return;
  for (const entry of await readdir(dist)) {
    if (entry === 'app') continue;
    await rm(join(dist, entry), { recursive: true, force: true });
  }
}

async function main() {
  if (!existsSync(join(dist, 'app'))) {
    console.error(
      '[cadence] dist/app/ not found. Run `npm run build:pwa` first ' +
        'so Vite emits the PWA bundle into that directory.',
    );
    process.exit(1);
  }
  await ensureDir(dist);
  await cleanDistRoot();

  // 1. Marketing landing → dist root.
  const landingSrc = join(root, 'landing');
  console.log(`✓ landing/  → dist/`);
  for (const entry of await readdir(landingSrc)) {
    await cp(join(landingSrc, entry), join(dist, entry), { recursive: true });
  }

  //    What's new: the page of landing/whats-new, filled from the release notes.
  const whatsNew = join(dist, 'whats-new', 'index.html');
  const notes = readReleaseNotes(join(root, 'docs', 'release-notes'));
  await writeFile(whatsNew, buildWhatsNew(await readFile(whatsNew, 'utf8'), notes));
  console.log(`✓ docs/release-notes/  → dist/whats-new/ (${notes.map((n) => n.version).join(', ')})`);

  // 2. Shared brand assets so the landing can reference them at the root.
  //    (The PWA already has its own copies under dist/app/.)
  const shared = [
    'icon.svg',
    'favicon-32.png',
    'apple-touch-icon.png',
    'icon-192.png',
    'icon-512.png',
    'icon-maskable-512.png',
  ];
  for (const f of shared) {
    if (await safeCopyFile(join(root, 'public', f), join(dist, f))) {
      console.log(`✓ public/${f}  → dist/${f}`);
    }
  }

  //    And the app's font, so the page asks no other site for one.
  await ensureDir(join(dist, 'fonts'));
  for (const f of ['PlusJakartaSans-latin.woff2', 'OFL.txt']) {
    await copyFile(join(root, 'src/assets/fonts/plus-jakarta-sans', f), join(dist, 'fonts', f));
  }
  console.log('✓ src/assets/fonts/  → dist/fonts/');

  // 3. Screenshots used by the landing's feature showcase.
  const shotsSrc = join(root, 'docs', 'screenshots');
  if (existsSync(shotsSrc)) {
    await copyTree(shotsSrc, join(dist, 'screenshots'));
    console.log(`✓ docs/screenshots/  → dist/screenshots/`);
  } else {
    console.warn(
      '[cadence] docs/screenshots/ not found — the landing will render with broken <img> tags.',
    );
  }

  // 4. Site-root 404.html. GitHub Pages serves only the SITE-ROOT 404.html
  //    for unknown URLs (an app/404.html is never used), so the app's deep
  //    links rely on this page: it saves the URL and bounces to the app root
  //    (see landing/404.html and the restore script in index.html). The app
  //    base must be the one Vite built with, so read it the same way
  //    vite.config.ts does and check it against the built index.html.
  const appBase = pagesAppBase();
  const appIndexHtml = await readFile(join(dist, 'app', 'index.html'), 'utf8');
  if (!appIndexHtml.includes(`"${appBase}assets/`)) {
    throw new Error(
      `dist/app/index.html was not built with base ${appBase}; set CADENCE_BASE to the Vite base.`,
    );
  }
  const notFoundPath = join(dist, '404.html');
  const notFoundHtml = await readFile(notFoundPath, 'utf8');
  if (!notFoundHtml.includes(APP_BASE_PLACEHOLDER)) {
    throw new Error(`landing/404.html lost its ${APP_BASE_PLACEHOLDER} placeholder.`);
  }
  await writeFile(notFoundPath, notFoundHtml.split(APP_BASE_PLACEHOLDER).join(appBase));
  console.log(`✓ landing/404.html  → dist/404.html (app base ${appBase})`);

  console.log('\nPages bundle assembled in dist/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
