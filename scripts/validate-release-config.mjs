#!/usr/bin/env node
/**
 * Preflight checks for desktop release builds.
 * Run on macOS after build:reminder-helper; run on any OS before packaging.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { minimatch } from 'minimatch';
import { FUSES } from './ci/release.mjs';
import { compareReleaseCores, isReleaseVersion } from './release-version.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkHelper = process.argv.includes('--check-helper');
const checkVersion = process.argv.includes('--check-version');
/** Off: Windows is not released (docs/RELEASING.md, "Windows is switched off"). */
const checkWindows = process.argv.includes('--windows');

/** How many times to retry the "latest release" lookup on a transient error. */
const RELEASE_LOOKUP_RETRIES = 3;

let failed = false;
const fail = (msg) => {
  console.error('✗', msg);
  failed = true;
};
const ok = (msg) => console.log('✓', msg);

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(root, relPath), 'utf8'));
}

const MAC_HELPERS = [
  { name: 'cadence-notify-schedule', from: 'electron/reminder/native/cadence-notify-schedule', script: 'build:reminder-helper' },
  { name: 'cadence-agent', from: 'electron/agentAccess/native/cadence-agent', script: 'build:agent-helper' },
  { name: 'cadence-keysafe', from: 'electron/codeSafe/native/cadence-keysafe', script: 'build:agent-helper' },
];

function validateMacBlock(label, mac) {
  if (!mac) {
    fail(`${label}: missing mac config`);
    return;
  }
  if (mac.bin) {
    fail(`${label}: mac.bin is invalid in electron-builder 25 — use extraFiles + binaries`);
  }
  const pattern = mac.x64ArchFiles;
  if (!pattern) fail(`${label}: mac.x64ArchFiles is required for universal packaging`);
  for (const { name, from } of MAC_HELPERS) {
    const extraTo = `MacOS/helpers/${name}`;
    const binary = `Contents/${extraTo}`;
    const problems = [
      mac.extraFiles?.some((f) => f.from === from && f.to === extraTo) || `mac.extraFiles must copy ${name} into ${extraTo} (signing order)`,
      mac.binaries?.includes(binary) || `mac.binaries must list ${name} for signing/notarization`,
      !pattern || minimatch(binary, pattern, { matchBase: true }) || `x64ArchFiles "${pattern}" does not match ${binary}`,
    ].filter((p) => p !== true);
    for (const problem of problems) fail(`${label}: ${problem}`);
    if (problems.length === 0) ok(`${label}: ${name} packaging`);
  }
  // Written into the signature itself, `library` also holds on a Mac whose owner switched System Integrity Protection off.
  // There the hardened runtime alone lets DYLD_INSERT_LIBRARIES through (seen on GitHub's Macs, which run without it).
  if (mac.hardenedRuntime !== true || JSON.stringify(mac.additionalArguments) !== JSON.stringify(['--options', 'runtime,library'])) {
    fail(`${label}: the signature must say hardenedRuntime and additionalArguments ["--options", "runtime,library"]`);
  } else ok(`${label}: signature takes our own libraries only`);
}

function validateWinBlock(label, win) {
  if (!win?.extraFiles?.some((f) => f.from?.includes('cadence-notify-schedule.exe'))) {
    fail(`${label}: win.extraFiles must bundle cadence-notify-schedule.exe`);
  } else {
    ok(`${label}: win helper extraFiles`);
  }
}

/**
 * The GitHub publish target is baked into `app-update.yml` and drives the
 * runtime auto-updater feed. A placeholder / mismatched owner ships a build
 * whose update checks 404 forever — validate it against the repository URL.
 */
function repoOwnerFromPackage(pkg) {
  const url = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const m = /github\.com[/:]([^/]+)\/([^/.]+)/.exec(url ?? '');
  return m ? { owner: m[1], repo: m[2] } : null;
}

function validatePublishBlock(label, publish, expected) {
  const targets = Array.isArray(publish) ? publish : publish ? [publish] : [];
  const github = targets.filter((t) => t?.provider === 'github');
  if (github.length === 0) {
    fail(`${label}: no github publish target (auto-updater has no feed)`);
    return;
  }
  for (const t of github) {
    if (!t.owner || /YOUR_GITHUB_USERNAME/i.test(t.owner)) {
      fail(`${label}: publish.owner is a placeholder ("${t.owner}") — auto-updater will 404`);
    } else if (expected && t.owner !== expected.owner) {
      fail(`${label}: publish.owner "${t.owner}" != repository owner "${expected.owner}"`);
    } else if (expected && t.repo && t.repo !== expected.repo) {
      fail(`${label}: publish.repo "${t.repo}" != repository "${expected.repo}"`);
    } else {
      ok(`${label}: github publish target (${t.owner}/${t.repo}${t.channel ? `#${t.channel}` : ''})`);
    }
  }
}

/** The ways in that electron/closedDoors.cjs cannot close itself. The built app is checked again by scripts/ci/release.mjs. */
function validateFuses(label, fuses) {
  const wrong = FUSES.filter(({ key, on }) => fuses?.[key] !== on).map(({ key, on }) => `${key} must be ${on}`);
  if (wrong.length > 0) fail(`${label}: electronFuses: ${wrong.join(', ')}`);
  else ok(`${label}: fuses`);
}

/** With either of these any program of the user can load its own code into the signed app, and act as it. */
const OPEN_ENTITLEMENTS = ['com.apple.security.cs.allow-dyld-environment-variables', 'com.apple.security.cs.disable-library-validation', 'com.apple.security.get-task-allow'];

const pkg = readJson('package.json');
const enterprise = readJson('electron-builder.enterprise.json');
const expectedRepo = repoOwnerFromPackage(pkg);

validateMacBlock('package.json', pkg.build?.mac);
validateFuses('package.json', pkg.build?.electronFuses);
validateFuses('electron-builder.enterprise.json', enterprise.electronFuses);
if (checkWindows) validateWinBlock('package.json', pkg.build?.win);
validatePublishBlock('package.json', pkg.build?.publish, expectedRepo);
validateMacBlock('electron-builder.enterprise.json', enterprise.mac);
if (checkWindows) validateWinBlock('electron-builder.enterprise.json', enterprise.win);
validatePublishBlock('electron-builder.enterprise.json', enterprise.publish, expectedRepo);

if (checkWindows) {
  const programCs = fs.readFileSync(
    path.join(root, 'electron/reminder/native-windows/Program.cs'),
    'utf8',
  );
  if (programCs.includes('GetFutureScheduledToastNotificationsCollection')) {
    fail('Program.cs uses unsupported GetFutureScheduledToastNotificationsCollection');
  } else if (!programCs.includes('GetScheduledToastNotifications()')) {
    fail('Program.cs must list pending toasts via ToastNotifier.GetScheduledToastNotifications()');
  } else {
    ok('Windows Program.cs toast APIs');
  }
}

const scheduler = fs.readFileSync(
  path.join(root, 'electron/reminder/inProcessScheduler.cjs'),
  'utf8',
);
if (/^const \{ Notification \} = require\('electron'\)/m.test(scheduler)) {
  fail('inProcessScheduler.cjs eagerly requires electron — CI unit tests will fail');
} else {
  ok('inProcessScheduler lazy electron load');
}

if (!fs.existsSync(path.join(root, 'build/entitlements.mac.plist'))) {
  fail('build/entitlements.mac.plist missing');
} else {
  const entitlements = fs.readFileSync(path.join(root, 'build/entitlements.mac.plist'), 'utf8');
  const open = OPEN_ENTITLEMENTS.filter((name) => entitlements.includes(name));
  if (open.length > 0) fail(`build/entitlements.mac.plist lets other programs into the app: ${open.join(', ')}`);
  else if (entitlements.includes('<!--')) fail('build/entitlements.mac.plist: codesign does not take comments');
  else ok('mac entitlements plist');
}

if (checkHelper && process.platform === 'darwin') {
  for (const { name, from, script } of MAC_HELPERS) {
    const helper = path.join(root, from);
    if (!fs.existsSync(helper)) {
      fail(`${name} missing — run npm run ${script} with CI=true`);
      continue;
    }
    try {
      const info = execFileSync('lipo', ['-info', helper], { encoding: 'utf8' }).trim();
      if (!info.includes('x86_64') || !info.includes('arm64')) {
        fail(`${name} must be a universal fat binary for release: ${info}`);
      } else {
        ok(`${name}: ${info}`);
      }
    } catch {
      fail(`could not inspect ${name} with lipo`);
    }
  }
}

if (checkWindows && checkHelper && process.platform === 'win32') {
  const exe = path.join(root, 'electron/reminder/native-windows/out/cadence-notify-schedule.exe');
  if (!fs.existsSync(exe)) {
    fail('Windows helper missing — run npm run build:reminder-helper-win');
  } else {
    ok('Windows helper exe present');
  }
}

const compareVersions = compareReleaseCores;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Look up the latest *published* (non-draft, non-prerelease) release tag.
 * @returns {Promise<{ outcome: 'found'; tag: string } | { outcome: 'none' } | { outcome: 'inconclusive'; reason: string }>}
 *   - 'found'        the newest release tag was retrieved
 *   - 'none'         the repo has no releases yet (first release) — 404
 *   - 'inconclusive' we could not determine it (network/rate-limit) — fail-open
 */
async function fetchLatestReleaseTag(owner, repo, token) {
  const url = `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'cadence-release-guard',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let lastReason = 'unknown';
  for (let attempt = 1; attempt <= RELEASE_LOOKUP_RETRIES; attempt += 1) {
    try {
      const res = await fetch(url, { headers });
      if (res.status === 404) return { outcome: 'none' };
      if (res.ok) {
        const body = await res.json();
        const tag = typeof body?.tag_name === 'string' ? body.tag_name : null;
        if (tag) return { outcome: 'found', tag };
        lastReason = 'response had no tag_name';
      } else if (res.status >= 500 || res.status === 403 || res.status === 429) {
        // Transient (server error) or rate-limited — worth retrying.
        lastReason = `HTTP ${res.status}`;
      } else {
        // Definite client error (401/422/…): retrying won't help.
        return { outcome: 'inconclusive', reason: `HTTP ${res.status}` };
      }
    } catch (err) {
      lastReason = err instanceof Error ? err.message : String(err);
    }
    if (attempt < RELEASE_LOOKUP_RETRIES) {
      const backoff = 1000 * attempt;
      console.log(`  … retrying release lookup (${attempt}/${RELEASE_LOOKUP_RETRIES - 1}) after ${lastReason}`);
      await sleep(backoff);
    }
  }
  return { outcome: 'inconclusive', reason: lastReason };
}

if (checkVersion) {
  const newVersion = pkg.version;
  if (!expectedRepo) {
    // Can't determine the feed repo → can't compare. Fail-open with a warning.
    console.warn('⚠ version guard: could not resolve repository owner/repo — skipping (fail-open)');
  } else if (!isReleaseVersion(newVersion)) {
    // A malformed version WOULD break the updater — this is a hard failure.
    fail(`version guard: package.json version "${newVersion}" is not a numeric semver triple (optionally with a -beta.N tag)`);
  } else {
    const result = await fetchLatestReleaseTag(expectedRepo.owner, expectedRepo.repo, process.env.GH_TOKEN);
    if (result.outcome === 'none') {
      ok(`version guard: no previous release found — ${newVersion} is the first (nothing to compare)`);
    } else if (result.outcome === 'inconclusive') {
      // Never block a legitimate release because we couldn't reach GitHub.
      console.warn(
        `⚠ version guard: could not verify against the latest release (${result.reason}) — proceeding (fail-open)`,
      );
    } else {
      const cmp = compareVersions(newVersion, result.tag);
      if (Number.isNaN(cmp)) {
        console.warn(
          `⚠ version guard: could not compare "${newVersion}" with "${result.tag}" — proceeding (fail-open)`,
        );
      } else if (cmp > 0) {
        ok(`version guard: ${newVersion} > ${result.tag} (latest release) — updater-safe`);
      } else {
        // Definite regression: shipping this would freeze auto-updates for
        // everyone already on the newer/equal version. Block hard.
        fail(
          `version guard: new version "${newVersion}" is not greater than the latest release "${result.tag}" — ` +
            'this would break auto-updates for current users. Release aborted.',
        );
      }
    }
  }
}

if (failed) {
  console.error('\nRelease preflight failed.');
  process.exit(1);
}

console.log('\nRelease preflight passed.');
