#!/usr/bin/env node
/**
 * Records what a released version saves and sends for a custom AI gateway, for src/lib/ai/gatewayRequests.test.ts:
 *   node scripts/compat/gateway-requests.mjs v2026.12.96
 * The release is unpacked into a temporary folder and runs its own code; only the recorder is ours.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ref = process.argv[2];
if (!/^v[\d.]+(-beta\.\d+)?$/.test(ref ?? '')) throw new Error('Usage: gateway-requests.mjs v<version>');
const old = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-gateway-'));
try {
  const tar = path.join(old, 'src.tar');
  execFileSync('git', ['archive', '--format=tar', '-o', tar, ref], { cwd: root });
  execFileSync('tar', ['-xf', tar, '-C', old]);
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(old, 'node_modules'));
  for (const file of ['src/lib/ai/testing/gatewayRequests.ts', 'electron/testing/mainHarness.cjs']) {
    fs.mkdirSync(path.dirname(path.join(old, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(old, file));
  }
  const out = path.join(old, 'recorded.json');
  fs.writeFileSync(
    path.join(old, 'src/record.test.ts'),
    `import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { it } from 'vitest';
import { connectWindow, recordCases } from './lib/ai/testing/gatewayRequests';
it('records', async () => {
  const { loadMain } = createRequire(import.meta.url)('../electron/testing/mainHarness.cjs');
  const h = connectWindow(loadMain, path.resolve('electron/main.cjs'));
  fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify(await recordCases(), null, 1));
  h.dispose();
}, 60_000);
`,
  );
  execFileSync(process.execPath, [path.join(root, 'node_modules/vitest/vitest.mjs'), 'run', 'src/record.test.ts'], { cwd: old, stdio: 'inherit' });
  const target = path.join(root, 'src/lib/ai/__fixtures__', `gateway-requests-${ref}.json`);
  fs.writeFileSync(target, `${JSON.stringify({ release: ref, cases: JSON.parse(fs.readFileSync(out, 'utf8')) }, null, 1)}\n`);
  console.log('recorded', target);
} finally {
  fs.rmSync(old, { recursive: true, force: true });
}
