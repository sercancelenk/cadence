#!/usr/bin/env node
/**
 * Lets the smoke scripts drive a packaged Cadence: switches Node's debugger back on in it, which is off in what users get
 * (`build.electronFuses`; electron/closedDoors.cjs then leaves Chromium's port alone too). It changes the app where it
 * lies, and on macOS signs it again with no identity, so it is no longer the app that was built: check that one first
 * (scripts/smoke/closed-doors.mjs). Nothing in the app itself can do this, and macOS would not take it for a release.
 *
 *   node scripts/smoke/open-for-checks.mjs <path to the packaged executable>
 *
 * Only for a throwaway copy or machine, never for a Cadence you use.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';

const executable = path.resolve(process.argv[2] ?? '');
if (!process.argv[2] || !fs.existsSync(executable)) {
  console.error('Usage: node scripts/smoke/open-for-checks.mjs <path to the packaged executable>');
  process.exit(1);
}
const bundle = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(executable)?.[1];
await flipFuses(bundle ?? executable, { version: FuseVersion.V1, [FuseV1Options.EnableNodeCliInspectArguments]: true });
if (bundle) {
  // Without the hardened runtime: it lets an app load only parts signed by its own team, and no identity has no team.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' });
  if (process.env.CI) {
    // The keychain remembers which app made an entry and would ask about another one.
    try {
      execFileSync('security', ['delete-generic-password', '-s', 'Cadence Safe Storage'], { stdio: 'ignore' });
    } catch {
      /* there was none */
    }
  }
}
console.log(`Opened for the checks: ${bundle ?? executable}`);
