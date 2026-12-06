/**
 * QA N3: a desktop backup with note history, opened in the browser, says that it has version history
 * and that the browser does not import it (the file keeps it). The desktop wording is unchanged.
 */
import { describe, expect, it } from 'vitest';
import { describeBackupContents, type BackupPreview } from './backupPreview';
import { parseBundleEntries } from './backupBundle/parse';

const base: BackupPreview = {
  fileName: 'b.zip',
  kind: 'zip',
  counts: { notes: 2, todoItems: 0 },
  images: 0,
  imagesSkippedAtExport: 0,
  historyNotes: 1,
  historyVersions: 3,
};

const enc = (s: string) => new TextEncoder().encode(s);

describe('version history line', () => {
  it('desktop: unchanged wording', () => {
    expect(describeBackupContents(base)).toContain('Version history for 1 note (3 versions)');
  });

  it('browser: says the backup has history and that it stays in the file', () => {
    const lines = describeBackupContents({ ...base, historyImported: false });
    expect(lines).toContain('Version history for 1 note (3 versions): not imported in the browser, the backup file keeps it');
    expect(lines).not.toContain('No version history');
  });

  it('browser without history still says "No version history"', () => {
    expect(describeBackupContents({ ...base, historyNotes: 0, historyVersions: 0, historyImported: false })).toContain('No version history');
  });
});

describe('parseBundleEntries counts note history like the desktop preview', () => {
  it('one folder per note, every file but index.json is a version', () => {
    const bundle = parseBundleEntries({
      'data.json': enc(JSON.stringify({ notes: [] })),
      'note-history/n1/index.json': enc('{}'),
      'note-history/n1/r1.json': enc('{}'),
      'note-history/n1/r2.json': enc('{}'),
      'note-history/n2/index.json': enc('{}'),
      'note-history/n2/r1.json': enc('{}'),
      'note-history/stray.json': enc('{}'),
    });
    expect(bundle.history).toEqual({ notes: 2, revisions: 3 });
  });

  it('a bundle without history counts none', () => {
    expect(parseBundleEntries({ 'data.json': enc('{}') }).history).toEqual({ notes: 0, revisions: 0 });
  });
});
