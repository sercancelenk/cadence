#!/usr/bin/env node
/**
 * The last part of a release (.github/workflows/release.yml), in three steps so that nothing half done is ever public:
 *
 *   node scripts/ci/release.mjs notes            there is a text for this version; the first thing the job does
 *   node scripts/ci/release.mjs check <release>  looks at the built files and completes the update file; uploads nothing
 *   node scripts/ci/release.mjs publish <release> <channel>   waits for the CI gate, then makes the GitHub release
 *
 * `gh` makes the release as a draft, uploads every file and only then shows it, with its notes. Nobody's updater
 * can meet a release whose files are still on their way.
 *
 * Notes are text for people. They go to GitHub as a file, never through a command line.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBetaVersion, isReleaseVersion } from '../release-version.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** What GitHub takes as the text of a release. */
const MAX_NOTES = 125_000;

/**
 * Electron 44 needs macOS 13. Installed copies compare this field with the version of macOS' kernel (`os.release()`) before
 * they offer an update: 22 is macOS 13. Without it a Mac with macOS 12 would replace its Cadence with one that cannot start.
 */
export const LOWEST_MACOS = 13;
export const LOWEST_KERNEL = '22.0.0';

/** Order and meaning: Electron's build/fuses/fuses.json5. */
export const FUSES = [
  { at: 0, name: 'runAsNode', key: 'runAsNode', on: false },
  { at: 2, name: 'NODE_OPTIONS', key: 'enableNodeOptionsEnvironmentVariable', on: false },
  { at: 3, name: '--inspect and its signal', key: 'enableNodeCliInspectArguments', on: false },
  { at: 4, name: 'integrity of app.asar', key: 'enableEmbeddedAsarIntegrityValidation', on: true },
  { at: 5, name: 'code from app.asar only', key: 'onlyLoadAppFromAsar', on: true },
];
const FUSE_MARK = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');

/** The fuses of every architecture in a program, as strings of 0 and 1. */
export function fuseWires(program) {
  const wires = [];
  for (let at = program.indexOf(FUSE_MARK); at >= 0; at = program.indexOf(FUSE_MARK, at + 1)) {
    const start = at + FUSE_MARK.length + 2;
    wires.push(program.subarray(start, start + program[start - 1]).toString('latin1'));
  }
  return wires;
}

export function fuseProblems(wires, architectures) {
  if (wires.length !== architectures) return [`expected the fuses of ${architectures} architecture(s), found ${wires.length}`];
  return wires.flatMap((wire) => FUSES.filter(({ at, on }) => wire[at] !== (on ? '1' : '0')).map(({ name, on }) => `${name} must be ${on ? 'on' : 'off'}`));
}

const notesFile = (version) => `docs/release-notes/v${version}.md`;

/** The first line of a notes file says when the version was opened to everyone (docs/release-notes/README.md). */
const FIRST_LINE = /^<!-- released: (\d{4}-\d{2}-\d{2}|not yet) -->$/;

/** @returns {{file: string, text: string}} the file of `version`, and what GitHub shows of it: all but the first line */
export function readNotes(version, base = root) {
  const file = notesFile(version);
  let source;
  try {
    source = fs.readFileSync(path.join(base, file), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    // This run has used up its number, also when it ends here.
    const next = version.replace(/^(\d+\.\d+\.)(\d+)/, (_, month, build) => month + (Number(build) + 1));
    throw new Error(`There are no release notes: ${file} is missing, so nothing was built. The next run is ${next}: add ${notesFile(next)} (another month if it is one by then) and start it again.`);
  }
  const [first, ...rest] = source.replaceAll('\r\n', '\n').split('\n');
  if (!FIRST_LINE.test(first.trim())) throw new Error(`${file}: the first line must be <!-- released: YYYY-MM-DD --> (or: not yet)`);
  const text = `${rest.join('\n').trim()}\n`;
  if (text.length < 20) throw new Error(`${file} is empty`);
  if (text.length > MAX_NOTES) throw new Error(`${file} is longer than GitHub takes (${text.length} of ${MAX_NOTES} characters)`);
  return { file, text };
}

/** The files of a release, update file last. */
export function releaseFiles(version) {
  const zip = `Cadence-${version}-universal-mac.zip`;
  const dmg = `Cadence-${version}-universal.dmg`;
  return [zip, `${zip}.blockmap`, dmg, `${dmg}.blockmap`, `${isBetaVersion(version) ? 'beta' : 'latest'}-mac.yml`];
}

/** Checks the update file against the files beside it and adds the lowest macOS. */
export async function completeUpdateFile(dir, version) {
  // Here, not above: `notes` runs before the packages are installed.
  const { default: YAML } = await import('yaml');
  const files = releaseFiles(version);
  const missing = files.filter((name) => !fs.existsSync(path.join(dir, name)));
  if (missing.length > 0) throw new Error(`not built: ${missing.join(', ')}`);
  const target = path.join(dir, files.at(-1));
  const text = fs.readFileSync(target, 'utf8');
  const info = YAML.parse(text);
  if (info.version !== version) throw new Error(`${files.at(-1)} is for ${info.version}, not ${version}`);
  const listed = info.files.map((f) => f.url).sort();
  if (JSON.stringify(listed) !== JSON.stringify([files[0], files[2]].sort()) || info.path !== files[0]) throw new Error(`${files.at(-1)} lists other files: ${listed.join(', ')}`);
  for (const { url, sha512, size } of info.files) {
    const hash = crypto.createHash('sha512');
    for await (const part of fs.createReadStream(path.join(dir, url))) hash.update(part);
    if (hash.digest('base64') !== sha512 || fs.statSync(path.join(dir, url)).size !== size) throw new Error(`${url} is not the file that ${files.at(-1)} describes`);
  }
  if (info.minimumSystemVersion === undefined) {
    fs.writeFileSync(target, `${text.trimEnd()}\nminimumSystemVersion: ${LOWEST_KERNEL}\n`);
  }
  const now = YAML.parse(fs.readFileSync(target, 'utf8'));
  if (now.minimumSystemVersion !== LOWEST_KERNEL) throw new Error(`${files.at(-1)} says minimumSystemVersion ${now.minimumSystemVersion}, expected ${LOWEST_KERNEL}`);
  return files;
}

/** `app-update.yml` inside the app: where it will look for its own updates. Wrong here, and it never updates again. */
export function feedProblems(feed, { version, owner, repo }) {
  const wanted = { provider: 'github', owner, repo, channel: isBetaVersion(version) ? 'beta' : undefined };
  return Object.entries(wanted).filter(([key, value]) => feed?.[key] !== value).map(([key, value]) => `${key} is ${feed?.[key]}, expected ${value}`);
}

/** The arguments for `gh`. A trial is a stable build that only installs with betas on are offered. */
export function releaseArguments({ version, channel, dir, notes, commit }) {
  if (!isReleaseVersion(version) || isBetaVersion(version) !== (channel === 'beta')) throw new Error(`${version} is no version for the channel ${channel}`);
  if (!['beta', 'stable-trial', 'stable'].includes(channel)) throw new Error(`unknown channel ${channel}`);
  return [
    'release', 'create', `v${version}`,
    ...releaseFiles(version).map((name) => path.join(dir, name)),
    '--title', version,
    '--notes-file', notes,
    '--target', commit,
    ...(channel === 'stable' ? ['--latest'] : ['--prerelease', '--latest=false']),
  ];
}

async function main([step, dir, channel]) {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (step === 'notes') return console.log(`✓ ${readNotes(version).file}`);
  const out = path.resolve(dir ?? '');
  if (step === 'check') {
    const app = path.join(out, 'mac-universal', 'Cadence.app', 'Contents');
    const framework = path.join(app, 'Frameworks/Electron Framework.framework/Versions/A/Electron Framework');
    const problems = fuseProblems(fuseWires(fs.readFileSync(framework)), 2);
    if (problems.length > 0) throw new Error(`the built app has open doors: ${problems.join('; ')}`);
    const lowest = execFileSync('plutil', ['-extract', 'LSMinimumSystemVersion', 'raw', path.join(app, 'Info.plist')], { encoding: 'utf8' }).trim();
    if (Number(lowest.split('.')[0]) !== LOWEST_MACOS) throw new Error(`the built app needs macOS ${lowest}: change LOWEST_MACOS and LOWEST_KERNEL in scripts/ci/release.mjs, and the documents that name it`);
    const { default: YAML } = await import('yaml');
    const wrong = feedProblems(YAML.parse(fs.readFileSync(path.join(app, 'Resources/app-update.yml'), 'utf8')), { version, owner: 'sercancelenk', repo: 'cadence' });
    if (wrong.length > 0) throw new Error(`the built app would look for updates in the wrong place: ${wrong.join('; ')}`);
    await completeUpdateFile(out, version);
    return console.log(`✓ ${version}: fuses, macOS ${lowest}, its own update address, files and update file`);
  }
  if (step === 'publish') {
    await completeUpdateFile(out, version);
    const notes = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-notes-')), 'notes.md');
    fs.writeFileSync(notes, readNotes(version).text);
    const args = releaseArguments({ version, channel, dir: out, notes, commit: process.env.GITHUB_SHA });
    await createRequire(import.meta.url)('./publish-gate.cjs').waitForGate();
    execFileSync('gh', args, { stdio: 'inherit' });
    return console.log(`✓ v${version} is out, with its notes`);
  }
  throw new Error('Usage: node scripts/ci/release.mjs notes | check <folder> | publish <folder> <beta|stable-trial|stable>');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`::error::${error.message.replaceAll('\n', ' ')}`);
    process.exit(1);
  });
}
