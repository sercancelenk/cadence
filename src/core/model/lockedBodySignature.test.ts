/**
 * T006 (owner decision 2026-12-06): nothing derived from a locked note's plaintext is ever
 * serialized. `lockedBodySignature` is memory-only; older files that carry it load, still unlock,
 * and lose it on the next save. Files saved without it keep working (ciphertext fallbacks).
 */
import { describe, expect, it } from 'vitest';
import { canonicalDocSignature } from '../../lib/richTextBody';
import { createNotesLock, decryptBodyWithMaster, encryptBodyWithMaster, unlockMaster } from '../../lib/notesCrypto';
import { noteRevisionContentChanged } from '../../lib/noteRevision/noteRevisionPolicy';
import { noteSnapshotFromNote } from '../../lib/noteRevision/noteRevisionStore';
import { appDataToPersistJson, compactAppDataForPersist, normalizeData, withoutLockedBodySignatures, type AppData, type Note } from './index';
import { mergeAppendWorkspace } from './mergeWorkspace';

const TS = '2026-06-01T12:00:00.000Z';
const PASS = 'correct-horse-battery';
const SECRET = 'T006 unique secret body text';

async function lockedWorkspace(): Promise<{ raw: Record<string, unknown>; legacySignature: string }> {
  const { lock, masterKey } = await createNotesLock(PASS);
  const cipher = await encryptBodyWithMaster(masterKey, SECRET);
  const legacySignature = canonicalDocSignature(SECRET, 'markdown');
  expect(legacySignature).toContain(SECRET);
  return {
    legacySignature,
    raw: {
      version: 3,
      notesLock: lock,
      notes: [
        { id: 'locked', title: 'Locked', body: '', bodyFormat: 'markdown', locked: true, cipher, lockedBodySignature: legacySignature, createdAt: TS, updatedAt: TS },
        { id: 'open', title: 'Open', body: 'hello', createdAt: TS, updatedAt: TS },
      ],
    },
  };
}

const lockedNote = (d: AppData): Note => d.notes.find((n) => n.id === 'locked')!;

describe('locked note plaintext signature is memory-only', () => {
  it('compactAppDataForPersist and appDataToPersistJson never serialize it, and leave memory untouched', async () => {
    const { raw, legacySignature } = await lockedWorkspace();
    const loaded = normalizeData(raw);
    const inMemory: AppData = {
      ...loaded,
      notes: loaded.notes.map((n) => (n.locked ? { ...n, lockedBodySignature: legacySignature } : n)),
    };

    const compacted = JSON.stringify(compactAppDataForPersist(inMemory));
    const json = appDataToPersistJson(inMemory);
    for (const out of [compacted, json]) {
      expect(out).not.toContain(SECRET);
      expect(out).not.toContain('lockedBodySignature');
    }
    expect(lockedNote(inMemory).lockedBodySignature).toBe(legacySignature);
  });

  it('leaves a loaded workspace as is when no note carries a signature (the key is present but undefined)', async () => {
    const { raw } = await lockedWorkspace();
    const loaded = normalizeData(raw);
    expect('lockedBodySignature' in lockedNote(loaded)).toBe(true);
    expect(withoutLockedBodySignatures(loaded)).toBe(loaded);
    expect(appDataToPersistJson(loaded)).not.toContain('lockedBodySignature');
  });

  it('a legacy workspace with a plaintext signature loads, still unlocks, and one save removes the text', async () => {
    const { raw } = await lockedWorkspace();
    expect(JSON.stringify(raw)).toContain(SECRET);

    const loaded = normalizeData(JSON.parse(JSON.stringify(raw)));
    const note = lockedNote(loaded);
    expect(note.lockedBodySignature).toBeUndefined();
    const key = await unlockMaster(PASS, loaded.notesLock!);
    expect(key).not.toBeNull();
    expect(await decryptBodyWithMaster(key!, note.cipher!)).toBe(SECRET);

    const stored = appDataToPersistJson(loaded);
    expect(stored).not.toContain(SECRET);
    const reloaded = normalizeData(JSON.parse(stored));
    expect(reloaded.notes.map((n) => n.id)).toEqual(['locked', 'open']);
    expect(await decryptBodyWithMaster(key!, lockedNote(reloaded).cipher!)).toBe(SECRET);
  });

  it('a workspace saved by this build (no signature) unlocks, and merge and revision dedupe fall back to the ciphertext', async () => {
    const { raw } = await lockedWorkspace();
    const saved = JSON.parse(appDataToPersistJson(normalizeData(raw))) as Record<string, unknown>;
    expect(JSON.stringify(saved)).not.toContain('lockedBodySignature');

    // What an older build does with it: read the optional field as absent.
    const data = normalizeData(saved);
    const key = await unlockMaster(PASS, data.notesLock!);
    expect(await decryptBodyWithMaster(key!, lockedNote(data).cipher!)).toBe(SECRET);

    // Merge: the same locked note under another id dedupes through the ciphertext.
    const copy = { ...lockedNote(data), id: 'locked-copy' };
    const merged = mergeAppendWorkspace(data, { ...data, notes: [copy] });
    expect(merged.summary.notes).toBe(0);
    expect(merged.data.notes.map((n) => n.id)).toEqual(['locked', 'open']);
    // A different ciphertext is a different note.
    const other = { ...copy, cipher: { ivB64: copy.cipher!.ivB64, cipherB64: 'different' } };
    expect(mergeAppendWorkspace(data, { ...data, notes: [other] }).summary.notes).toBe(1);

    // Revision policy: unchanged ciphertext is "no change", a new ciphertext is a change.
    const snap = noteSnapshotFromNote(lockedNote(data));
    expect(noteRevisionContentChanged(snap, { ...snap })).toBe(false);
    expect(noteRevisionContentChanged(snap, { ...snap, cipher: other.cipher })).toBe(true);
  });
});
