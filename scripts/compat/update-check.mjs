#!/usr/bin/env node
/**
 * Release check: will every published beta find, accept and download the NEXT STABLE release by itself?
 *
 *   node scripts/compat/update-check.mjs                     # every beta tagged after the latest stable
 *   node scripts/compat/update-check.mjs v2026.12.97-beta.1  # only these
 *   ... --windows                                            # Windows too (switched off: docs/RELEASING.md)
 *
 * It runs the real `electron-updater` (MacUpdater and NsisUpdater, the same version the betas were built with)
 * against a fake GitHub on 127.0.0.1. Only the edges are stubbed: Electron's `net`, the native macOS updater (it
 * fetches the zip from electron-updater's local server, as Squirrel.Mac does) and PowerShell's signature answer.
 * Nothing leaves this machine and nothing is installed.
 *
 * Not covered, a real machine has to show it: Squirrel.Mac checking the signature and swapping the app, the Windows
 * installer, what Windows says about the signature, and the real order of GitHub's release feed.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const semver = require('semver');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const published = new Set(git('tag', '-l', 'v2*').split('\n').map((t) => t.slice(1)));
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-update-')));

// --- What the published apps carry in app-update.yml (read from the shipped .97 to .103 and .96 packages) ---------
const SIGNER = 'Developer ID Application: sercan celenk (D3227FEBYX)';
const REPO = { owner: 'sercancelenk', repo: 'cadence' };
/** Windows copies check an update's signer unless the build is told not to (package.json, build.win). Every one published so far does. */
const nextChecksSigner = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).build.win.verifyUpdateCodeSignature !== false;
const checksSigner = (version) => published.has(version) || nextChecksSigner;
const appUpdateYml = (version, os_) =>
  [
    `owner: ${REPO.owner}`,
    `repo: ${REPO.repo}`,
    'provider: github',
    // A trial round leaves `prerelease` in the stable app for good (scripts/patch-publish.mjs); it must not matter.
    ...(semver.prerelease(version) ? ['releaseType: prerelease', 'channel: beta'] : [`releaseType: ${published.has(version) ? 'release' : 'prerelease'}`]),
    'updaterCacheDirName: cadence-updater',
    ...(os_ === 'win' && checksSigner(version) ? ['publisherName:', `  - '${SIGNER}'`] : []),
    '',
  ].join('\n');

// --- Fake GitHub ---------------------------------------------------------------------------------------------------
const sha512 = (b) => crypto.createHash('sha512').update(b).digest('base64');
const payload = (version, kind) => Buffer.from(`${kind} of ${version} `.repeat(4000));
/** A release as electron-builder publishes it. `lacks`: files not uploaded (yet). `marked`: a stable build still ticked "pre-release" on GitHub. */
function release(version, { lacks = [], marked = false } = {}) {
  const channel = semver.prerelease(version) ? 'beta' : 'latest';
  const zip = `Cadence-${version}-universal-mac.zip`;
  const dmg = `Cadence-${version}-universal.dmg`;
  const exe = `Cadence-Setup-${version}.exe`;
  const files = { [zip]: payload(version, 'zip'), [dmg]: payload(version, 'dmg'), [exe]: payload(version, 'exe') };
  const yml = (names) =>
    [
      `version: ${version}`,
      'files:',
      ...names.flatMap((n) => [`  - url: ${n}`, `    sha512: ${sha512(files[n])}`, `    size: ${files[n].length}`]),
      `path: ${names[0]}`,
      `sha512: ${sha512(files[names[0]])}`,
      "releaseDate: '2026-12-31T00:00:00.000Z'",
      '',
    ].join('\n');
  files[`${channel}-mac.yml`] = Buffer.from(yml([zip, dmg]));
  files[`${channel}.yml`] = Buffer.from(yml([exe]));
  for (const f of lacks) delete files[f];
  return { version, tag: `v${version}`, files, pre: marked || !!semver.prerelease(version) };
}

let feed = []; // releases in the order GitHub's feed lists them
let asked = [];
const base = `/${REPO.owner}/${REPO.repo}/releases`;
const ASSETS = 'release-assets.githubusercontent.com';
const server = http.createServer((req, res) => {
  const host = req.headers['x-real-host'];
  const send = (status, body, headers = {}) => res.writeHead(status, headers).end(body);
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  asked.push(url);
  if (host === 'github.com' && url === `${base}.atom`) {
    const entries = feed.map((r) => `<entry><id>${r.tag}</id><link rel="alternate" type="text/html" href="https://github.com${base}/tag/${r.tag}"/><title>${r.version}</title><content type="html">No content.</content></entry>`);
    return send(200, `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Release notes</title>${entries.join('')}</feed>`);
  }
  if (host === 'github.com' && url === `${base}/latest`) {
    // GitHub's "latest" is never a pre-release.
    const stable = feed.filter((r) => !r.pre).map((r) => r.version).sort(semver.rcompare)[0];
    return stable ? send(200, JSON.stringify({ tag_name: `v${stable}` })) : send(404, '');
  }
  const [, tag, name] = /\/releases\/download\/([^/]+)\/([^/]+)$/.exec(url) ?? [];
  const file = feed.find((r) => r.tag === tag)?.files[name];
  if (!file) return send(404, 'Not Found');
  if (host === 'github.com') return send(302, '', { location: `https://${ASSETS}${req.url}` });
  return send(200, file, { 'content-length': file.length });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

// --- Electron's edges ----------------------------------------------------------------------------------------------
let native; // the macOS updater of the running "app"
const newNative = () =>
  Object.assign(new EventEmitter(), {
    setFeedURL(o) {
      this.feedOptions = o;
    },
    // What Squirrel.Mac does first: ask the feed for the zip's address, then fetch it.
    async checkForUpdates() {
      try {
        const get = async (url) => {
          const r = await fetch(url, { headers: this.feedOptions.headers });
          if (!r.ok) throw new Error(`local update server said ${r.status}`);
          return Buffer.from(await r.arrayBuffer());
        };
        const { url } = JSON.parse(await get(this.feedOptions.url));
        this.received = await get(url);
        this.emit('update-downloaded');
      } catch (err) {
        this.emit('error', err);
      }
    },
    quitAndInstall() {},
  });
const electron = {
  get autoUpdater() {
    return native;
  },
  session: { fromPartition: () => ({}) },
  Notification: class {
    show() {}
  },
  net: {
    request(o) {
      if (o.protocol !== 'https:' || !['github.com', ASSETS].includes(o.hostname)) throw new Error(`unexpected request to ${o.protocol}//${o.hostname}`);
      const { port } = server.address();
      const req = http.request({ host: '127.0.0.1', port, path: o.path, method: o.method, headers: { ...o.headers, 'x-real-host': o.hostname } });
      const emit = req.emit.bind(req);
      req.emit = (name, res, ...rest) =>
        name === 'response' && res.statusCode >= 300 && res.statusCode < 400
          ? emit('redirect', res.statusCode, o.method ?? 'GET', res.headers.location)
          : emit(name, res, ...rest);
      return req;
    },
  },
};
const load = Module._load;
Module._load = (id, ...rest) => (id === 'electron' ? electron : load(id, ...rest));

let windowsSays = 0; // Get-AuthenticodeSignature: 0 Valid, 1 UnknownError (the chain is not trusted)
const childProcess = require('node:child_process');
const { execFile, execFileSync: runNow } = childProcess;
childProcess.execFileSync = (file, ...rest) => {
  if (file === 'sysctl') throw new Error('not a Mac'); // electron-updater only looks for Rosetta here; the zip is universal
  return runNow(file, ...rest);
};
childProcess.execFile = (file, args, opts, done) => {
  if (!`${file} ${args}`.includes('Get-AuthenticodeSignature')) return execFile(file, args, opts, done);
  const [, Path] = /-LiteralPath '([^']+)'/.exec(args.join(' '));
  return done(null, JSON.stringify({ Status: windowsSays, Path, SignerCertificate: { Subject: `CN="${SIGNER}", OU=D3227FEBYX, O=sercan celenk, C=TR` } }), '');
};

const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor.js');
const { MacUpdater } = require('electron-updater/out/MacUpdater.js');
const { NsisUpdater } = require('electron-updater/out/NsisUpdater.js');

// checkForUpdatesAndNotify leaves a refused download's promise unhandled as well as emitting it; the app logs that one.
process.on('unhandledRejection', (err) => {
  if (!String(err?.code).startsWith('ERR_UPDATER_')) throw err;
});

let runs = 0;
/** An installed app of `version`, set up as electron/main.cjs does. */
function installed(version, os_) {
  const dir = path.join(scratch, `app-${(runs += 1)}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'app-update.yml'), appUpdateYml(version, os_));
  native = newNative();
  const mine = native;
  const app = { version, name: 'Cadence', isPackaged: true, appUpdateConfigPath: path.join(dir, 'app-update.yml'), userDataPath: dir, baseCachePath: dir, whenReady: async () => {}, onQuit() {}, quit() {}, relaunch() {} };
  const u = new (os_ === 'mac' ? MacUpdater : NsisUpdater)(null, app);
  u._testOnlyOptions = { platform: os_ === 'mac' ? 'darwin' : 'win32' }; // which update file is asked for
  u.httpExecutor = new ElectronHttpExecutor();
  u.logger = null;
  u.autoDownload = true;
  u.autoInstallOnAppQuit = true;
  return {
    /** One update check, through to the point where the system's own installer takes over. */
    async check() {
      asked = [];
      let error;
      let handedOver;
      const onError = (e) => (error ??= e);
      const onDone = (i) => (handedOver = i.version);
      u.on('error', onError).on('update-downloaded', onDone);
      try {
        const r = await u.checkForUpdatesAndNotify();
        await r?.downloadPromise;
        for (let i = 0; i < 100 && r?.isUpdateAvailable && !handedOver && !error; i += 1) await new Promise((ok) => setTimeout(ok, 10));
      } catch (e) {
        error ??= e;
      }
      u.off('error', onError).off('update-downloaded', onDone);
      const bytes = handedOver && (os_ === 'mac' ? mine.received : fs.readFileSync(u.installerPath));
      const intact = handedOver ? bytes.equals(payload(handedOver, os_ === 'mac' ? 'zip' : 'exe')) : undefined;
      return { offered: handedOver ?? null, intact, error: error ? (error.code ?? error.message) : null, asked };
    },
    close: () => u.server?.close?.(),
  };
}

// --- The checks ----------------------------------------------------------------------------------------------------
let failed = false;
const expect = (what, ok, got) => {
  if (ok) return;
  failed = true;
  console.log(`✗ ${what}: ${JSON.stringify(got)}`);
};
async function once(version, os_, releases) {
  feed = releases;
  const app = installed(version, os_);
  const r = await app.check();
  app.close();
  return r;
}
const gets = (r, version) => r.offered === version && r.intact === true && !r.error;

const tags = git('tag', '-l', 'v2*').split('\n').map((t) => t.slice(1)).filter((v) => semver.valid(v)).sort(semver.rcompare);
const lastStable = tags.find((v) => !semver.prerelease(v));
const systems = process.argv.includes('--windows') ? ['mac', 'win'] : ['mac'];
const wanted = process.argv.slice(2).filter((a) => a !== '--windows').map((t) => t.replace(/^v/, ''));
const betas = (wanted.length ? wanted : tags.filter((v) => semver.prerelease(v) && semver.gt(v, lastStable))).sort(semver.compare);
if (!betas.length) throw new Error('no beta tags found (git fetch --tags?)');

const ours = require('electron-updater/package.json').version;
for (const v of betas) {
  const lock = JSON.parse(git('show', `v${v}:package-lock.json`));
  const theirs = lock.packages['node_modules/electron-updater'].version;
  expect(`${v} was built with electron-updater ${theirs}, this check runs ${ours}`, theirs === ours, theirs);
}

const run = Math.max(...tags.map((v) => semver.patch(v))) + 1;
const newest = tags[0];
const [y, m] = [semver.major(newest), semver.minor(newest)];
const nexts = [`${y}.${m}.${run}`, m === 12 ? `${y + 1}.1.${run}` : `${y}.${m + 1}.${run}`];
const past = tags.slice(0, 15).map((v) => release(v));
console.log(`betas: ${betas.join(', ')}\nlatest stable: ${lastStable}; next stable tried as ${nexts.join(' and ')}\n`);

for (const next of nexts) {
  const stable = release(next);
  const later = `${semver.major(next)}.${semver.minor(next)}.${run + 2}`;
  const laterBeta = release(`${semver.major(next)}.${semver.minor(next)}.${run + 1}-beta.1`);
  for (const os_ of systems) {
    const yml = os_ === 'mac' ? 'latest-mac.yml' : 'latest.yml';
    for (const v of betas) {
      const who = `${v} on ${os_} -> ${next}`;
      const direct = await once(v, os_, [stable, ...past]);
      expect(who, gets(direct, next) && direct.asked.some((a) => a.endsWith(`/v${next}/${yml}`)), direct);

      // The next beta comes out right after the stable: whoever has not updated yet gets that one, never nothing.
      const passed = await once(v, os_, [laterBeta, stable, ...past]);
      expect(`${who}, a newer beta above it`, gets(passed, laterBeta.version), passed);

      // The release is public for some minutes before the update file is there: no harm, and the next check finds it.
      feed = [release(next, { lacks: [yml] }), ...past];
      const app = installed(v, os_);
      const early = await app.check();
      expect(`${who}, update file not uploaded yet`, early.offered === null && early.error === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND', early);
      feed = [stable, ...past];
      const again = await app.check();
      expect(`${who}, the check after that`, gets(again, next), again);
      app.close();
    }
    // Once on the stable they are ordinary stable users, and stable users never see a beta.
    const settled = await once(next, os_, [laterBeta, stable, ...past]);
    expect(`${next} on ${os_} is offered a beta`, settled.offered === null && !settled.error, settled);
    const old = await once(lastStable, os_, [laterBeta, stable, ...past]);
    expect(`${lastStable} on ${os_} -> ${next}`, gets(old, next), old);
    const noStable = await once(lastStable, os_, [laterBeta, ...past]);
    expect(`${lastStable} on ${os_} is offered a beta`, noStable.offered === null && !noStable.error, noStable);
    // A trial round: published as a pre-release first, the same files reach beta copies only, until the tick is taken away.
    const trial = [release(next, { marked: true }), ...past];
    const tried = await once(betas.at(-1), os_, trial);
    expect(`trial round: ${betas.at(-1)} on ${os_} -> ${next}`, gets(tried, next), tried);
    const spared = await once(lastStable, os_, trial);
    expect(`trial round: ${lastStable} on ${os_} is offered ${next}`, spared.offered === null && !spared.error, spared);
    // Opened: the mark is gone, the files are the very same ones. Also with a later beta or a later trial above it.
    trial[0].pre = false;
    const laterTrial = release(later, { marked: true });
    for (const above of [[], [laterBeta], [laterTrial]]) {
      const opened = await once(lastStable, os_, [...above, ...trial]);
      expect(`opened: ${lastStable} on ${os_} -> ${next}`, gets(opened, next), opened);
    }
    // Whoever took the trial is on stable now: no later beta or trial, but the next opened release.
    const waits = await once(next, os_, [laterTrial, laterBeta, ...trial]);
    expect(`${next} on ${os_} is offered a later trial`, waits.offered === null && !waits.error, waits);
    laterTrial.pre = false;
    const goesOn = await once(next, os_, [laterTrial, ...trial]);
    expect(`${next} on ${os_} -> ${later}`, gets(goesOn, later), goesOn);
    if (!failed) console.log(`✓ ${os_}: all ${betas.length} betas and ${lastStable} get ${next}, download it intact and hand it to the system; stable is never offered a beta`);
  }
}

if (!failed) console.log('✓ a stable build published with "pre-release" ticked reaches beta copies only; opened, the same files reach everyone');

// Two things the release has to get right, shown rather than assumed.
const stable = release(nexts[0]);
const last = betas.at(-1);
const below = await once(last, 'mac', [release(last), stable, ...past.filter((r) => r.version !== last)]);
expect('the feed order case behaves differently now', below.offered === null, below);
console.log(`! if GitHub's feed listed ${last} ABOVE the stable, ${last} would be told "you're on the latest version".`);
console.log('  The feed goes by the date of the tagged commit: tag the stable on a commit NEWER than the last beta\'s.');

if (systems.includes('win')) {
  windowsSays = 1;
  const untrusted = await once(last, 'win', [stable, ...past]);
  expect('Windows not trusting the signature', untrusted.offered === null && untrusted.error === 'ERR_UPDATER_INVALID_SIGNATURE', untrusted);
  const afterwards = `${y + 1}.2.${run + 9}`;
  const after = await once(nexts[0], 'win', [release(afterwards), stable, ...past]);
  expect(`${nexts[0]} on Windows -> ${afterwards}`, nextChecksSigner ? after.error === 'ERR_UPDATER_INVALID_SIGNATURE' : gets(after, afterwards), after);
  console.log('! Windows: the results above assume Windows answers "Valid" for the installer\'s signature. If it does not trust the');
  console.log(`  certificate ("${SIGNER}"), every copy installed so far refuses the download (${untrusted.error}).`);
  console.log(nextChecksSigner ? '  So would every copy of the next release.' : '✓ Windows copies of the next release update whatever Windows says about the signature.');
}

server.close();
fs.rmSync(scratch, { recursive: true, force: true });
console.log(failed ? '\nFAILED' : '\nOK');
process.exit(failed ? 1 : 0);
