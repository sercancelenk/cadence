#!/usr/bin/env node
/**
 * Compile `cadence-agent`, the native helper AI clients start to reach the running app
 * (electron/agentAccess/native/main.swift), then run its self test.
 * `--if-changed`: do nothing when the built helper is newer than its source.
 * Requires Xcode Command Line Tools (`swiftc`) on macOS.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'electron/agentAccess/native');
const src = path.join(dir, 'main.swift');
const out = path.join(dir, 'cadence-agent');

if (process.platform !== 'darwin') {
  console.log('[cadence] skip agent helper build (not macOS)');
  process.exit(0);
}

// `npm run dev` passes this: no need to compile again when the source has not changed.
if (process.argv.includes('--if-changed') && fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(src).mtimeMs) {
  process.exit(0);
}

const compile = (target, to) => execFileSync('swiftc', ['-O', src, '-target', target, '-o', to], { stdio: 'inherit' });

try {
  // A release ships one file for both architectures; a development build needs only this Mac's.
  if (process.env.CI === 'true' || process.env.CADENCE_UNIVERSAL_HELPER === '1') {
    const slices = ['x86_64', 'arm64'].map((arch) => ({ arch, file: `${out}-${arch}` }));
    for (const { arch, file } of slices) compile(`${arch}-apple-macos12.0`, file);
    execFileSync('lipo', ['-create', '-output', out, ...slices.map((s) => s.file)], { stdio: 'inherit' });
    for (const { file } of slices) fs.unlinkSync(file);
  } else {
    compile(`${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos12.0`, out);
  }
  fs.chmodSync(out, 0o755);
  execFileSync(out, ['selftest'], { stdio: 'inherit' });
  console.log('[cadence] built', out);
} catch (err) {
  console.error('[cadence] the agent helper could not be built:', err instanceof Error ? err.message : err);
  process.exit(1);
}
