import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Release = {
  fuseWires: (program: Buffer) => string[];
  fuseProblems: (wires: string[], architectures: number) => string[];
  readNotes: (version: string, base?: string) => { file: string; text: string };
  releaseFiles: (version: string) => string[];
  completeUpdateFile: (dir: string, version: string) => Promise<string[]>;
  feedProblems: (feed: unknown, o: { version: string; owner: string; repo: string }) => string[];
  releaseArguments: (o: { version: string; channel: string; dir: string; notes: string; commit: string }) => string[];
};
const modulePath = '../../scripts/ci/release.mjs';
const load = async () => (await import(/* @vite-ignore */ modulePath)) as Release;

let dir = '';
beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), 'cad-release-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const VERSION = '2026.12.107-beta.1';
const [ZIP, DMG] = [`Cadence-${VERSION}-universal-mac.zip`, `Cadence-${VERSION}-universal.dmg`];
/** As electron-builder leaves them. */
function built() {
  const hash = (text: string) => createHash('sha512').update(text).digest('base64');
  for (const name of [ZIP, DMG]) {
    writeFileSync(path.join(dir, name), name);
    writeFileSync(path.join(dir, `${name}.blockmap`), 'map');
  }
  const file = (name: string) => `  - url: ${name}\n    sha512: ${hash(name)}\n    size: ${name.length}\n`;
  writeFileSync(path.join(dir, 'beta-mac.yml'), `version: ${VERSION}\nfiles:\n${file(ZIP)}${file(DMG)}path: ${ZIP}\nsha512: ${hash(ZIP)}\nreleaseDate: '2026-12-31T01:00:11.297Z'\n`);
}
const update = () => readFileSync(path.join(dir, 'beta-mac.yml'), 'utf8');

describe('the update file', () => {
  it('gets the lowest macOS and keeps all the rest, also when it is done twice', async () => {
    const { completeUpdateFile } = await load();
    built();
    const before = parse(update()) as Record<string, unknown>;
    expect(await completeUpdateFile(dir, VERSION)).toEqual([ZIP, `${ZIP}.blockmap`, DMG, `${DMG}.blockmap`, 'beta-mac.yml']);
    await completeUpdateFile(dir, VERSION);
    expect(parse(update())).toEqual({ ...before, minimumSystemVersion: '22.0.0' });
    expect(update().match(/minimumSystemVersion/g)).toHaveLength(1);
  });

  it.each([
    ['a file is missing', () => rmSync(path.join(dir, DMG)), /not built.*\.dmg/],
    ['a file is not the one that was measured', () => writeFileSync(path.join(dir, ZIP), 'x'.repeat(ZIP.length)), /is not the file/],
    ['it is for another version', () => writeFileSync(path.join(dir, 'beta-mac.yml'), update().replace(`version: ${VERSION}`, 'version: 2026.12.108')), /not 2026\.12\.107/],
    ['it names another macOS', () => writeFileSync(path.join(dir, 'beta-mac.yml'), `${update()}minimumSystemVersion: 21.0.0\n`), /minimumSystemVersion/],
  ])('stops the release when %s', async (_, spoil, message) => {
    const { completeUpdateFile } = await load();
    built();
    spoil();
    await expect(completeUpdateFile(dir, VERSION)).rejects.toThrow(message);
  });
});

describe('the address the app updates from', () => {
  it('is ours, on the channel of its version', async () => {
    const { feedProblems } = await load();
    const own = { owner: 'o', repo: 'r' };
    const feed = { provider: 'github', ...own, releaseType: 'prerelease' };
    expect(feedProblems({ ...feed, channel: 'beta' }, { ...own, version: VERSION })).toEqual([]);
    expect(feedProblems(feed, { ...own, version: '2026.12.108' })).toEqual([]);
    expect(feedProblems(feed, { ...own, version: VERSION })).toEqual(['channel is undefined, expected beta']);
    expect(feedProblems({ ...feed, channel: 'beta', owner: 'x' }, { ...own, version: '2026.12.108' })).toHaveLength(2);
    expect(feedProblems(null, { ...own, version: '2026.12.108' })).toHaveLength(3);
  });
});

describe('release notes', () => {
  const FILE = `docs/release-notes/v${VERSION}.md`;
  const write = (text: string) => writeFileSync(path.join(dir, FILE), text);
  beforeEach(() => void mkdirSync(path.join(dir, 'docs/release-notes'), { recursive: true }));

  it.each(['<!-- released: not yet -->', '<!-- released: 2026-12-31 -->'])('reach GitHub without their first line (%s), and the file stays as it is', async (first) => {
    const { readNotes } = await load();
    const source = `${first}\r\n\r\n**Doors** closed.\r\n\r\n<!-- kept -->\r\n- Electron 44\r\n`;
    write(source);
    expect(readNotes(VERSION, dir)).toEqual({ file: FILE, text: '**Doors** closed.\n\n<!-- kept -->\n- Electron 44\n' });
    expect(readFileSync(path.join(dir, FILE), 'utf8')).toBe(source);
  });

  it('are the file of exactly this version, with a first line and a text', async () => {
    const { readNotes } = await load();
    // This run's number is used up, so the message names the next one.
    expect(() => readNotes('2026.12.108', dir)).toThrow(/v2026\.12\.108\.md is missing.*add docs\/release-notes\/v2026\.12\.109\.md/);
    expect(() => readNotes('2026.12.108-beta.1', dir)).toThrow(/v2026\.12\.109-beta\.1\.md/);
    write('Electron 44, and doors closed.\n');
    expect(() => readNotes(VERSION, dir)).toThrow(/first line/);
    write('<!-- released: not yet -->\n \n');
    expect(() => readNotes(VERSION, dir)).toThrow(/empty/);
  });

  it('of every version in the repository can go to GitHub', async () => {
    const { readNotes } = await load();
    const versions = readdirSync('docs/release-notes').flatMap((name) => /^v(.+)\.md$/.exec(name)?.[1] ?? []);
    expect(versions).toContain('2026.12.106');
    for (const version of versions) expect(readNotes(version).text).not.toMatch(/^<!-- released/);
  });
});

describe('the GitHub release', () => {
  const common = { dir: '/r', notes: '/n.md', commit: 'abc' };
  it('is marked for its channel and carries the notes as a file', async () => {
    const { releaseArguments } = await load();
    const beta = releaseArguments({ ...common, version: VERSION, channel: 'beta' });
    expect(beta.slice(0, 3)).toEqual(['release', 'create', `v${VERSION}`]);
    expect(beta).toContain('/r/beta-mac.yml');
    expect(beta.join(' ')).toContain(`--title ${VERSION} --notes-file /n.md --target abc --prerelease --latest=false`);
    expect(releaseArguments({ ...common, version: '2026.12.108', channel: 'stable-trial' }).slice(-2)).toEqual(['--prerelease', '--latest=false']);
    const stable = releaseArguments({ ...common, version: '2026.12.108', channel: 'stable' });
    expect(stable).toContain('/r/latest-mac.yml');
    expect(stable.at(-1)).toBe('--latest');
    expect(stable).not.toContain('--prerelease');
  });

  it('refuses a version that does not fit the channel', async () => {
    const { releaseArguments } = await load();
    expect(() => releaseArguments({ ...common, version: '2026.12.108', channel: 'beta' })).toThrow(/no version for the channel/);
    expect(() => releaseArguments({ ...common, version: VERSION, channel: 'stable' })).toThrow(/no version for the channel/);
    expect(() => releaseArguments({ ...common, version: '2026.12.108', channel: 'nightly' })).toThrow(/unknown channel/);
  });
});

describe('the fuses of a built app', () => {
  const program = (...wires: string[]) => Buffer.concat(wires.flatMap((w) => [Buffer.from('code'), Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'), Buffer.from([1, w.length]), Buffer.from(w)]));

  it('are read for each architecture, and every open door is named', async () => {
    const { fuseWires, fuseProblems } = await load();
    expect(fuseProblems(fuseWires(program('000011011', '000011011')), 2)).toEqual([]);
    expect(fuseProblems(fuseWires(program('000011011')), 2)).toEqual([expect.stringMatching(/found 1/)]);
    // The second one is what Electron ships.
    expect(fuseProblems(fuseWires(program('000011011', '101100011')), 2)).toHaveLength(5);
  });

  it('are configured in both builds, and nothing lets foreign code into the signed app', () => {
    const said = execFileSync(process.execPath, ['scripts/validate-release-config.mjs'], { encoding: 'utf8' });
    expect(said).toContain('✓ package.json: fuses');
    expect(said).toContain('✓ electron-builder.enterprise.json: fuses');
    expect(said).toContain('✓ mac entitlements plist');
  });
});
