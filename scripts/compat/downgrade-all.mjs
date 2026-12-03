#!/usr/bin/env node
/** Runs scripts/compat/downgrade-check.mjs against every release in electron/compat/releases.json. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { supported } = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'electron', 'compat', 'releases.json'), 'utf8'));
let failed = false;
for (const { label, ref } of supported) {
  console.log(`\n=== ${label} (${ref})`);
  const run = spawnSync(process.execPath, [path.join(here, 'downgrade-check.mjs'), ref], { stdio: 'inherit' });
  if (run.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
