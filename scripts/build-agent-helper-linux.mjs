#!/usr/bin/env node
/**
 * Builds the macOS helper's own source on Linux, with stand-ins for Apple's modules (scripts/agent-helper-linux/README.md),
 * so that `npm run check:agent-helper` can run where the other checks run. Needs Swift and OpenSSL's headers.
 *
 *   node scripts/build-agent-helper-linux.mjs <folder>     → <folder>/cadence-agent
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const parts = path.join(here, 'agent-helper-linux');
const source = path.join(here, '..', 'electron', 'agentAccess', 'native', 'main.swift');
const out = path.resolve(process.argv[2] ?? '');
if (process.platform !== 'linux' || !process.argv[2]) {
  console.error('On Linux: node scripts/build-agent-helper-linux.mjs <folder>');
  process.exit(1);
}

fs.mkdirSync(out, { recursive: true });
const swiftc = (...args) => execFileSync('swiftc', args, { cwd: out, stdio: 'inherit' });
for (const name of ['Darwin', 'CryptoKit']) {
  swiftc('-emit-library', '-emit-module', '-module-name', name, '-I', path.join(parts, 'COpenSSL'), path.join(parts, `${name}.swift`), '-o', `lib${name}.so`);
}
// The one line Linux has no field for. Everything else is what the app ships.
const text = fs.readFileSync(source, 'utf8');
const only = /^\s*address\.sun_len = .*\n/m;
if (!only.test(text)) throw new Error('main.swift changed: look at this script again');
fs.writeFileSync(path.join(out, 'main.swift'), text.replace(only, ''));
swiftc('-I', '.', '-I', path.join(parts, 'COpenSSL'), '-L', '.', '-lDarwin', '-lCryptoKit', '-Xlinker', '-rpath', '-Xlinker', '$ORIGIN', 'main.swift', '-o', 'cadence-agent');
execFileSync(path.join(out, 'cadence-agent'), ['selftest'], { stdio: 'inherit' });
