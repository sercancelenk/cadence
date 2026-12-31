#!/usr/bin/env node
/**
 * Release check: will every published beta find, accept and download the NEXT STABLE release by itself? And does the
 * "stable only / betas too" choice in Settings (electron/updates/betaChoice.cjs) offer the right versions, never an older one?
 *
 *   node scripts/compat/update-check.mjs                     # every beta tagged after the latest stable, or else the last eight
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
import { LOWEST_KERNEL, LOWEST_MACOS } from '../ci/release.mjs';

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
      // What scripts/ci/release.mjs adds since Electron 44; no release before it says which macOS it needs.
      ...(published.has(version) ? [] : [`minimumSystemVersion: ${LOWEST_KERNEL}`]),
      '',
    ].join('\n');
  files[`${channel}-mac.yml`] = Buffer.from(yml([zip, dmg]));
  files[`${channel}.yml`] = Buffer.from(yml([exe]));
  for (const f of lacks) delete files[f];
  return { version, tag: `v${version}`, files, pre: marked || !!semver.prerelease(version) };
}

let feed = []; // releases in the order GitHub's feed lists them
let asked = [];
let stallZipMs = 0; // holds back the bytes of a zip, so a download can be caught under way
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
  if (stallZipMs && name.endsWith('.zip')) {
    res.writeHead(200, { 'content-length': file.length });
    res.write(file.subarray(0, 1));
    return void setTimeout(() => res.end(file.subarray(1)), stallZipMs);
  }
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

// The version of the system's kernel, as electron-updater asks for it. 22 is macOS 13, 21 is macOS 12.
let kernel = LOWEST_KERNEL;
require('node:os').release = () => kernel;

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
// The app sets the updater up through this before every check (electron/main.cjs, runUpdateCheck).
const { createBetaChoice, FILENAME: CHOICE_FILE } = require(path.join(root, 'electron', 'updates', 'betaChoice.cjs'));

// checkForUpdatesAndNotify leaves a refused download's promise unhandled as well as emitting it; the app logs that one.
// So does a download stopped on purpose (CancellationError, message "cancelled").
process.on('unhandledRejection', (err) => {
  if (!String(err?.code).startsWith('ERR_UPDATER_') && err?.message !== 'cancelled') throw err;
});

let runs = 0;
/**
 * An installed app of `version`, set up as electron/main.cjs does. `choiceFile`: the text of the beta choice file in
 * its userData (none: the file was never written).
 */
function installed(version, os_, { choiceFile } = {}) {
  const dir = path.join(scratch, `app-${(runs += 1)}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'app-update.yml'), appUpdateYml(version, os_));
  if (choiceFile != null) fs.writeFileSync(path.join(dir, CHOICE_FILE), choiceFile);
  const choice = createBetaChoice({ fs, userDataDir: dir, appVersion: version, isChecking: () => false, recheck: async () => {}, log: { warn() {} } });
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
    /** `during`: runs once the check found something and its download started. */
    async check({ during } = {}) {
      asked = [];
      let error;
      let handedOver;
      const onError = (e) => (error ??= e);
      const onDone = (i) => (handedOver = i.version);
      u.on('error', onError).on('update-downloaded', onDone);
      try {
        const { allowPrerelease } = await choice.applyTo(u);
        if (u.allowDowngrade !== false) throw new Error('allowDowngrade is on');
        const r = await u.checkForUpdatesAndNotify();
        choice.noteCheckResult(r, allowPrerelease);
        during?.();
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
    /** The user picks in Settings: true = betas too, false = stable only. */
    choose: (wantsBetas) => choice.choose(wantsBetas),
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
async function once(version, os_, releases, opts) {
  feed = releases;
  const app = installed(version, os_, opts);
  const r = await app.check();
  app.close();
  return r;
}
const gets = (r, version) => r.offered === version && r.intact === true && !r.error;

const tags = git('tag', '-l', 'v2*').split('\n').map((t) => t.slice(1)).filter((v) => semver.valid(v)).sort(semver.rcompare);
const lastStable = tags.find((v) => !semver.prerelease(v));
const systems = process.argv.includes('--windows') ? ['mac', 'win'] : ['mac'];
const wanted = process.argv.slice(2).filter((a) => a !== '--windows').map((t) => t.replace(/^v/, ''));
const allBetas = tags.filter((v) => semver.prerelease(v));
const newBetas = allBetas.filter((v) => semver.gt(v, lastStable));
const betas = (wanted.length ? wanted : newBetas.length ? newBetas : allBetas.slice(0, 8)).sort(semver.compare);

// --- The beta choice in Settings ------------------------------------------------------------------------------------
// Versions above every published one: B1 < S1 < B2 < T2 (a stable-trial: a stable build still marked pre-release).
{
  const n = Math.max(...tags.map((v) => semver.patch(v))) + 1;
  const [yy, mm] = [semver.major(tags[0]), semver.minor(tags[0])];
  const S0 = lastStable;
  const [B1, S1, B2, T2] = [`${yy}.${mm}.${n}-beta.1`, `${yy}.${mm}.${n + 1}`, `${yy}.${mm}.${n + 2}-beta.1`, `${yy}.${mm}.${n + 3}`];
  const old = tags.slice(0, 15).map((v) => release(v));
  const rB1 = release(B1);
  const rS1 = release(S1);
  const rB2 = release(B2);
  const trial = (v) => release(v, { marked: true });
  const BETAS = { choiceFile: '{"wantsBetas":true}' };
  const STABLE = { choiceFile: '{"wantsBetas":false}' };
  const BROKEN = { choiceFile: '{"wantsBetas": tru' };
  const none = (r) => r.offered === null && !r.error;
  const noBetaFile = (r) => !r.asked.some((a) => a.endsWith('/beta-mac.yml'));
  const before = failed;

  // (1) A stable install, nothing chosen or "stable only": no beta, no trial.
  for (const opts of [undefined, STABLE]) {
    const what = `${S0}, ${opts ? 'stable only' : 'nothing chosen'}`;
    expect(`${what}: offered a beta`, none(await once(S0, 'mac', [rB1, ...old], opts)), '');
    expect(`${what}: offered a trial`, none(await once(S0, 'mac', [trial(S1), rB1, ...old], opts)), '');
    const r = await once(S0, 'mac', [rB2, rS1, rB1, ...old], opts);
    expect(`${what}: gets the opened ${S1}`, gets(r, S1), r);
  }

  // (2) A stable install with betas: the beta, then the newer stable; a trial too.
  const b = await once(S0, 'mac', [rB1, ...old], BETAS);
  expect(`${S0} with betas: gets ${B1}`, gets(b, B1), b);
  const then = await once(B1, 'mac', [rS1, rB1, ...old], BETAS);
  expect(`${B1} with betas: gets ${S1}`, gets(then, S1), then);
  const tr = await once(S0, 'mac', [trial(S1), rB1, ...old], BETAS);
  expect(`${S0} with betas: gets the trial ${S1}`, gets(tr, S1), tr);

  // (3) A beta install, nothing chosen or "betas too": next beta, next stable, a trial, as before.
  for (const opts of [undefined, BETAS]) {
    const what = `${B1}, ${opts ? 'betas too' : 'nothing chosen'}`;
    const nb = await once(B1, 'mac', [rB2, rS1, rB1, ...old], opts);
    expect(`${what}: gets ${B2}`, gets(nb, B2), nb);
    const ns = await once(B1, 'mac', [rS1, rB1, ...old], opts);
    expect(`${what}: gets ${S1}`, gets(ns, S1), ns);
    const nt = await once(B1, 'mac', [trial(S1), rB1, ...old], opts);
    expect(`${what}: gets the trial ${S1}`, gets(nt, S1), nt);
  }

  // (4) A beta install that gave betas up: only an opened, newer stable. Never a beta, a trial, or its older stable.
  const stay = await once(B1, 'mac', [rB2, rB1, ...old], STABLE);
  expect(`${B1}, stable only: offered ${B2} or ${S0}`, none(stay) && noBetaFile(stay), stay);
  const noTrial = await once(B1, 'mac', [trial(S1), rB1, ...old], STABLE);
  expect(`${B1}, stable only: offered the trial`, none(noTrial) && noBetaFile(noTrial), noTrial);
  for (const above of [[], [rB2], [trial(T2), rB2]]) {
    const r = await once(B1, 'mac', [...above, rS1, rB1, ...old], STABLE);
    expect(`${B1}, stable only: gets the opened ${S1}`, gets(r, S1) && r.asked.some((a) => a.endsWith(`/v${S1}/latest-mac.yml`)) && noBetaFile(r), r);
  }

  // (5) Nothing older, in any combination, and not when the choice flips between checks of one running app.
  for (const [v, older] of [[S1, [rB1, ...old]], [B2, [rS1, rB1, ...old]], [B1, old]]) {
    for (const opts of [undefined, BETAS, STABLE, BROKEN]) {
      const r = await once(v, 'mac', older, opts);
      expect(`${v}, ${opts?.choiceFile ?? 'no file'}: offered an older version`, none(r), r);
    }
  }
  {
    const app = installed(B1, 'mac');
    const steps = [
      [false, [rB2, rB1, ...old], null],
      [true, [rB2, rB1, ...old], B2],
      [false, [rB2, rB1, ...old], null],
      [false, [rB2, rS1, rB1, ...old], S1],
      [true, [rB1, ...old], null],
      [false, [rB1, ...old], null],
      [true, [rB2, rS1, rB1, ...old], B2],
      [false, old, null],
    ];
    for (const [i, [want, releases, expected]] of steps.entries()) {
      expect(`flip ${i + 1}: saving the choice`, app.choose(want).ok, want);
      feed = releases;
      const r = await app.check();
      expect(`flip ${i + 1} (${want ? 'betas too' : 'stable only'}) on ${B1}: wanted ${expected}`, expected ? gets(r, expected) : none(r), r);
    }
    app.close();
  }

  // A beta still downloading when betas are given up is stopped: nothing reaches macOS, and the next check offers nothing.
  {
    feed = [rB1, ...old];
    const app = installed(S0, 'mac', BETAS);
    stallZipMs = 400;
    const r = await app.check({ during: () => app.choose(false) });
    stallZipMs = 0;
    expect(`${S0}: a beta download stopped when betas are given up`, r.offered === null && r.error === 'cancelled', r);
    const next = await app.check();
    expect(`${S0}: after that, offered ${B1}`, none(next), next);
    app.close();
  }

  // (6) A choice file that cannot be read: exactly as before the setting existed.
  expect(`${S0}, broken file: offered a beta`, none(await once(S0, 'mac', [rB1, ...old], BROKEN)), '');
  const bb = await once(B1, 'mac', [rB2, rB1, ...old], BROKEN);
  expect(`${B1}, broken file: gets ${B2}`, gets(bb, B2), bb);
  const bs = await once(B1, 'mac', [rS1, rB1, ...old], BROKEN);
  expect(`${B1}, broken file: gets ${S1}`, gets(bs, S1), bs);

  // (7) A Mac too old for the next version is offered nothing, without an error: the app it has goes on working. An app it
  // cannot open would take its notes out of reach.
  const checks = failed;
  for (const [version, releases, opts] of [[S0, [rS1, ...old]], [S0, [rB1, ...old], BETAS], ...betas.map((v) => [v, [rB1, ...old]]), ...betas.map((v) => [v, [rS1, ...old]])]) {
    for (const old12 of ['21.0.0', '21.6.0']) {
      kernel = old12;
      const r = await once(version, 'mac', releases, opts);
      expect(`${version} on macOS ${LOWEST_MACOS - 1}: offered ${releases[0].version}`, none(r) && !r.asked.some((a) => a.endsWith('.zip')), r);
    }
    for (const newer of [LOWEST_KERNEL, '25.1.0', '26.0.0']) {
      kernel = newer;
      const r = await once(version, 'mac', releases, opts);
      expect(`${version} on kernel ${newer}: gets ${releases[0].version}`, gets(r, releases[0].version), r);
    }
  }
  kernel = LOWEST_KERNEL;
  if (failed === checks) console.log(`✓ macOS ${LOWEST_MACOS - 1} is offered nothing that needs macOS ${LOWEST_MACOS}, and keeps what it has`);

  if (failed === before) console.log(`✓ beta choice: stable only, betas too, given up, flipped and broken all offer the right version and never an older one (${S0}, ${B1}, ${S1}, ${B2})\n`);
}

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
