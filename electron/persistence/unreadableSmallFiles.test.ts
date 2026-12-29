import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Small files that are read, changed and written back. One read that fails (a busy disk) must leave them as they are:
 * taken for "empty", the write that follows would drop what no other file holds.
 */

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
const { readTextIfPresent } = require('./readIfPresent.cjs') as any;
const history = require('../noteHistory.cjs') as any;
const keys = require('./keyHistory.cjs') as any;
const { finalizeStaged } = require('./sidecarRekey.cjs') as any;
const { encryptPayload, decryptPayload } = require('./dataEnvelope.cjs') as any;
const { createImportJournal } = require('../importJournal.cjs') as any;
const { createPlainImageCopies } = require('../plainImageCopies.cjs') as any;
const { createWayBack } = require('../wayBack.cjs') as any;
const mirror = require('../dailyBackupMirror.cjs') as any;

let dir: string;
const at = (name: string) => path.join(dir, name);

/** Reading `file` fails the first `times` times; `existsSync` says no, as it does after any stat error. */
function whileBusy<T>(file: string, work: () => T, times = Infinity): T {
  const real = { readFileSync: fs.readFileSync, existsSync: fs.existsSync };
  let left = times;
  try {
    Object.assign(fs, {
      readFileSync: (...a: Parameters<typeof fs.readFileSync>) => {
        if (a[0] === file && left > 0) {
          left -= 1;
          throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
        }
        return real.readFileSync(...a);
      },
      existsSync: (f: fs.PathLike) => (f === file && left > 0 ? false : real.existsSync(f)),
    });
    return work();
  } finally {
    Object.assign(fs, real);
  }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-small-files-'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it('only a file that is not there reads as none', () => {
  expect(readTextIfPresent(at('none'))).toBeNull();
  fs.writeFileSync(at('one'), 'text');
  expect(readTextIfPresent(at('one'))).toBe('text');
  expect(readTextIfPresent(at('one/below'))).toBeNull();
  expect(() => whileBusy(at('one'), () => readTextIfPresent(at('one')))).toThrow('EIO');
});

describe('the list of a note\'s versions', () => {
  const USER = 'user-1';
  const NOTE = 'note-abc123456789';
  const version = (title: string) => history.appendNoteRevision(USER, { noteId: NOTE, trigger: 'manual', title, summary: 's', locked: false, body: title });
  const listed = () => history.listNoteRevisions(USER, NOTE).revisions.map((r: { title: string }) => r.title);
  const find = (root: string): string =>
    (fs.readdirSync(root, { recursive: true }) as string[]).map((n) => path.join(root, n)).find((n) => n.endsWith('index.json'))!;

  it.each([1, 2, Infinity])('is not started again by a new version (%s failed reads)', (times) => {
    history.initNoteHistory(() => dir);
    version('first');
    version('second');
    const added = whileBusy(find(dir), () => version('third'), times);
    expect(added.ok).toBe(false);
    expect(listed()).toEqual(['second', 'first']);
    expect(version('third').ok).toBe(true);
    expect(listed()).toEqual(['third', 'second', 'first']);
  });

  it('is not replaced by the one in a backup', () => {
    history.initNoteHistory(() => at('backup'));
    version('from the backup');
    const source = path.dirname(path.dirname(find(at('backup'))));
    history.initNoteHistory(() => at('live'));
    version('mine');
    const r = whileBusy(find(at('live')), () => history.importNoteHistoryFromDir(USER, source));
    expect(r).toMatchObject({ merged: 0, skipped: 1 });
    expect(listed()).toEqual(['mine']);
  });

  it('stops the clean-up of images while a version cannot be read', () => {
    history.initNoteHistory(() => dir);
    version('uses an image');
    const revision = (fs.readdirSync(path.dirname(find(dir))) as string[]).find((n) => n !== 'index.json')!;
    const refs = whileBusy(path.join(path.dirname(find(dir)), revision), () => history.collectReferencedAttachmentsFromNoteHistory(USER));
    expect(refs.complete).toBe(false);
  });
});

describe('the list of earlier data keys', () => {
  const k = () => crypto.randomBytes(32);
  const has = (file: string, current: Buffer, wanted: Buffer) => keys.readPreviousKeys(file, current).some((x: Buffer) => x.equals(wanted));

  it.each([1, 2, Infinity])('stops a password change instead of losing them (%s failed reads)', (times) => {
    const [a, b, c] = [k(), k(), k()];
    const file = at('keys.json');
    expect(keys.stagePreviousKey(file, a, b).ok).toBe(true);
    keys.commitPreviousKey(file);
    expect(whileBusy(file, () => keys.stagePreviousKey(file, b, c), times).ok).toBe(false);
    expect(has(file, b, a)).toBe(true);
    expect(keys.stagePreviousKey(file, b, c).ok).toBe(true);
    keys.commitPreviousKey(file);
    expect(has(file, c, a) && has(file, c, b)).toBe(true);
  });

  it.each([1, 2, 3, 4, Infinity])('is not written over when an earlier password is given back (%s failed reads)', (times) => {
    const [a, b, found] = [k(), k(), k()];
    const file = at('keys.json');
    keys.stagePreviousKey(file, a, b);
    keys.commitPreviousKey(file);
    whileBusy(file, () => keys.adoptPreviousKey(file, found, b), times);
    expect(has(file, b, a)).toBe(true);
  });

  it('keeps a staged list that cannot be read while the swap is finished', () => {
    const [a, b, c] = [k(), k(), k()];
    const file = at('keys.json');
    keys.stagePreviousKey(file, a, b);
    keys.commitPreviousKey(file);
    keys.stagePreviousKey(file, b, c);
    const next = `${file}.next`;
    expect(() => whileBusy(next, () => keys.finalizePreviousKeys(file, c))).toThrow('EIO');
    keys.finalizePreviousKeys(file, c);
    expect(has(file, c, a) && has(file, c, b)).toBe(true);
  });
});

it('a copy left by a cut-off password change does not replace a newer file that cannot be read', () => {
  const key = crypto.randomBytes(32);
  const codec = {
    open: (t: string, by: Buffer) => { const p = decryptPayload(t, by); return p == null ? null : Buffer.from(p); },
    seal: (b: Buffer, by: Buffer) => encryptPayload(b.toString(), by),
    sealPlain: true,
  };
  const file = at('index.json');
  fs.writeFileSync(file, encryptPayload('newer', key));
  fs.writeFileSync(`${file}.rekey`, encryptPayload('older', key));
  expect(whileBusy(file, () => finalizeStaged([file], key, codec))).toEqual({ swapped: 0, dropped: 0 });
  expect(decryptPayload(fs.readFileSync(file, 'utf8'), key)).toBe('newer');
  expect(finalizeStaged([file], key, codec)).toEqual({ swapped: 0, dropped: 1 });
  expect(decryptPayload(fs.readFileSync(file, 'utf8'), key)).toBe('newer');
});

describe('the record of unfinished imports', () => {
  const file = () => at('imports.json');
  const journal = () => createImportJournal({ fs, fileFor: file, writeFile: (f: string, text: string) => { fs.writeFileSync(f, text); return { ok: true }; } });
  const source = (name: string) => ({ kind: 'snapshot', path: name, size: 1, mtimeMs: 1, fromGeneration: 1 });

  it('keeps an earlier entry, does not start an import it cannot note, and tells a clean-up to stop', () => {
    const j = journal();
    const first = j.begin('u', source('first'));
    j.replaced('u', first, true);
    whileBusy(file(), () => {
      expect(j.begin('u', source('second'))).toBeNull();
      j.replaced('u', first, true);
      j.end('u', first);
      j.settle('u', 9);
      expect(j.unfinished('u')).toEqual([]);
      expect(() => j.unfinishedOrThrow('u')).toThrow('EIO');
    });
    expect(j.unfinished('u').map((e: { path: string }) => e.path)).toEqual(['first']);
    expect(j.end('u', first)).toBe(true);
    expect(fs.existsSync(file())).toBe(false);
  });
});

it('repaired images are not taken for unused ones', () => {
  const copies = createPlainImageCopies({ fs, recordPathFor: (_uid: string, name: string) => at(name) });
  expect([...copies.repairedIds('u')]).toEqual([]);
  const seen: string[] = [];
  const real = fs.readFileSync;
  vi.spyOn(fs, 'readFileSync').mockImplementation(((...a: Parameters<typeof fs.readFileSync>) => (seen.push(String(a[0])), real(...a))) as typeof fs.readFileSync);
  copies.repairedIds('u');
  vi.restoreAllMocks();
  const record = seen.find((f) => f.startsWith(dir))!;
  fs.writeFileSync(record, JSON.stringify(['attachment-1']));
  expect([...copies.repairedIds('u')]).toEqual(['attachment-1']);
  expect(() => whileBusy(record, () => copies.repairedIds('u'))).toThrow('EIO');
});

it('the note on unconfirmed recovery codes stays', () => {
  const file = at('wayback.json');
  const wayBack = createWayBack({ fs, fileFor: () => file, writeFile: (f: string, text: string) => { fs.writeFileSync(f, text); return { ok: true }; } });
  expect(wayBack.codesShown('u', { ctB64: 'x', v: 1 })).toBe(true);
  const before = fs.readFileSync(file, 'utf8');
  expect(whileBusy(file, () => wayBack.exported('u'))).toBe(false);
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
});

it('the daily backup folder is not forgotten', () => {
  const deps = {
    fs, path, userDataDir: dir, filePrefix: 'cadence', userId: 'aaaaaaaa-1111-2222-3333-444444444444',
    writeJsonText: (f: string, text: string) => { fs.writeFileSync(f, text); return { ok: true }; },
  };
  expect(mirror.writePrefs(deps, { ...mirror.readPrefs(deps), mirrorDir: '/backups' }).ok).toBe(true);
  const file = at(fs.readdirSync(dir)[0]!);
  const read = whileBusy(file, () => mirror.readPrefs(deps));
  expect(mirror.writePrefs(deps, { ...read, lastError: 'x' }).ok).toBe(false);
  expect(mirror.readPrefs(deps).mirrorDir).toBe('/backups');
});
