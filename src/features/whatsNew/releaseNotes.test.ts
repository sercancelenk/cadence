import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a build script without types
import { parseReleaseNote as parseForWebsite } from '../../../scripts/release-notes.mjs';
import { bundledVersions, loadCandidates, loadNotes, RELEASE_NOTE_FILES } from './notesSource';
import {
  candidateVersions,
  isReleaseVersion,
  notesForAbout,
  notesToShow,
  parseReleaseNote,
  readReleaseNote,
  type ReleaseNote,
} from './releaseNotes';

const note = (version: string, released: string | null = '2026-12-31'): ReleaseNote => ({
  version,
  beta: version.includes('-beta'),
  released: version.includes('-beta') ? null : released,
  body: `Notes of ${version}`,
});
const versions = (list: ReleaseNote[]) => list.map((n) => n.version);

const ALL = [
  note('2026.12.96', '2026-12-21'),
  note('2026.12.106', '2026-12-31'),
  note('2026.12.109-beta.1'),
  note('2027.1.110-beta.1'),
  note('2027.1.110', null),
  note('2027.1.112-beta.1'),
];

describe("what's new: which notes after an update", () => {
  it('a fresh install (the mark is the running version) shows nothing', () => {
    expect(notesToShow('2027.1.110', '2027.1.110', ALL)).toEqual([]);
  });

  it('an update from a version that kept no mark shows the running version only', () => {
    expect(versions(notesToShow('2027.1.110', null, ALL))).toEqual(['2027.1.110']);
    expect(versions(notesToShow('2027.1.110-beta.1', null, ALL))).toEqual(['2027.1.110-beta.1']);
    expect(notesToShow('2027.1.111', null, ALL)).toEqual([]);
  });

  it('skipped versions: every one newer than the mark, up to the running one, newest first (month and year roll over)', () => {
    expect(versions(notesToShow('2027.1.110', '2026.12.96', ALL))).toEqual(['2027.1.110', '2026.12.106']);
    expect(versions(notesToShow('2027.1.110', '2026.12.109', ALL))).toEqual(['2027.1.110']);
  });

  it('a stable install sees stable notes only; a beta install sees betas too', () => {
    expect(versions(notesToShow('2027.1.110', '2026.12.106', ALL))).toEqual(['2027.1.110']);
    expect(versions(notesToShow('2027.1.110-beta.1', '2026.12.106', ALL))).toEqual(['2027.1.110-beta.1', '2026.12.109-beta.1']);
    const opened = ALL.map((n) => (n.version === '2027.1.110' ? { ...n, released: '2027-01-05' } : n));
    expect(versions(notesToShow('2027.1.112-beta.1', '2026.12.109-beta.1', opened))).toEqual([
      '2027.1.112-beta.1',
      '2027.1.110',
      '2027.1.110-beta.1',
    ]);
  });

  it('a beta moving to its own stable shows the stable (the beta below it is already seen)', () => {
    expect(versions(notesToShow('2027.1.110', '2027.1.110-beta.1', ALL))).toEqual(['2027.1.110']);
  });

  it('an earlier stable that was never opened to everyone is left out; the running one shows while it says "not yet"', () => {
    const list = [note('2027.1.110', null), note('2027.1.111', null)];
    expect(versions(notesToShow('2027.1.111', '2026.12.106', list))).toEqual(['2027.1.111']);
  });

  it('after a downgrade (mark newer than the running version), and on the same version, nothing', () => {
    expect(notesToShow('2026.12.106', '2027.1.110', ALL)).toEqual([]);
    expect(notesToShow('2027.1.110', '2027.1.112-beta.1', ALL)).toEqual([]);
  });

  it('a dev build, a mark that is no version, or no running version: nothing', () => {
    expect(notesToShow('0.2.0', null, ALL)).toEqual([]);
    expect(notesToShow('2027.1.110', 'garbage', ALL)).toEqual([]);
    expect(notesToShow('', null, ALL)).toEqual([]);
    expect(notesToShow(undefined, null, ALL)).toEqual([]);
    expect(isReleaseVersion('0.2.0')).toBe(false);
    expect(isReleaseVersion('2026.12.106+abc1234')).toBe(true);
  });

  it('loads only the files that can be shown, from their names', () => {
    const names = versions(ALL);
    expect(candidateVersions('2027.1.110', '2026.12.106', names, 'update')).toEqual(['2027.1.110']);
    expect(candidateVersions('2027.1.110', '2027.1.110', names, 'update')).toEqual([]);
    expect(candidateVersions('2027.1.110', null, names, 'update')).toEqual(['2027.1.110']);
  });
});

describe("what's new: Settings > About", () => {
  it('the versions up to the running one, newest first, by the same stable/beta rule', () => {
    expect(versions(notesForAbout('2027.1.110', ALL))).toEqual(['2027.1.110', '2026.12.106', '2026.12.96']);
    expect(versions(notesForAbout('2027.1.110-beta.1', ALL))).toEqual([
      '2027.1.110-beta.1',
      '2026.12.109-beta.1',
      '2026.12.106',
      '2026.12.96',
    ]);
  });

  it('without notes of its own (a dev build, the web build between releases) the newest versions for everyone', () => {
    expect(versions(notesForAbout('0.2.0', ALL))).toEqual(['2026.12.106', '2026.12.96']);
    expect(versions(notesForAbout('2026.12.106+abc1234', ALL))).toEqual(['2026.12.106', '2026.12.96']);
  });

  it('stops at the limit', () => {
    const many = Array.from({ length: 20 }, (_, i) => note(`2026.11.${i + 1}`));
    expect(notesForAbout('2026.11.20', many, 3).map((n) => n.version)).toEqual(['2026.11.20', '2026.11.19', '2026.11.18']);
  });
});

describe('the notes the app carries', () => {
  const dir = join(__dirname, '../../../docs/release-notes');
  const onDisk = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md');

  it('are every file of docs/release-notes, and not its README (a release build has the notes of its own version)', () => {
    expect(Object.keys(RELEASE_NOTE_FILES).sort()).toEqual([...onDisk].sort());
    expect(onDisk.length).toBeGreaterThan(0);
  });

  it('each one has the format, and the app reads it as the website does (a wrong file fails here, not in the app)', async () => {
    for (const name of onDisk) {
      const text = readFileSync(join(dir, name), 'utf8');
      const mine = parseReleaseNote(name, text);
      const site = parseForWebsite(name, text) as { version: string; beta: boolean; released: string | null; body: string };
      expect({ ...mine }).toEqual({ version: site.version, beta: site.beta, released: site.released, body: site.body });
      expect(await RELEASE_NOTE_FILES[name]!()).toBe(text);
    }
    expect((await loadNotes(bundledVersions())).length).toBe(onDisk.length);
  });

  it('a file without the format is left out by the app instead of failing it', () => {
    expect(readReleaseNote('v2027.1.110.md', 'no first line')).toBeNull();
    expect(readReleaseNote('v2027.1.110.md', '<!-- released: not yet -->\n\n# Title\n\nx')).toBeNull();
    expect(readReleaseNote('notes.md', '<!-- released: not yet -->\n\nx')).toBeNull();
    expect(readReleaseNote('v2027.1.110.md', undefined)).toBeNull();
    expect(() => parseReleaseNote('v2027.1.110.md', '<!-- released: 2027-02-30 -->\n\nx')).toThrow(/not a day/);
  });

  it('a version this build has no file for loads nothing', async () => {
    expect(await loadNotes(['2099.1.1'])).toEqual([]);
    expect(await loadCandidates('2099.1.1', null, 'update')).toEqual([]);
  });
});
