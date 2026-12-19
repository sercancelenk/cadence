import type {
  ExternalFileBackupKind,
  ExternalFileConflictChoice,
  ExternalFileConflictResult,
  ExternalFileDoc,
  ExternalFileEncoding,
  ExternalFileEol,
  ExternalFileImportResult,
  ExternalFileOpenResult,
  ExternalFileQuitCheck,
  ExternalFileSaveResult,
} from '../../vite-env';

/**
 * The one place File mode talks to main (window.cadence). Every call takes only the opaque id main
 * handed out: no function here accepts or sends a file path. Answers are checked before use, because
 * the editor must never treat a malformed answer as "saved".
 */

const EOLS: readonly ExternalFileEol[] = ['lf', 'crlf', 'mixed', 'none'];
const ENCODINGS: readonly ExternalFileEncoding[] = ['utf8', 'utf16le'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/** Ids are main's opaque tokens; anything else (a path, an object) is refused before it reaches IPC. */
export function isExternalFileId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

export function parseExternalFileDoc(v: unknown): ExternalFileDoc | null {
  if (!isRecord(v)) return null;
  const { id, name, dirLabel, text, eol, bom, encoding, readOnly, readOnlyReason, hash, interruptedSave, damagedSince } = v;
  if (!isExternalFileId(id)) return null;
  if (typeof name !== 'string' || typeof text !== 'string' || typeof hash !== 'string' || !hash) return null;
  if (typeof eol !== 'string' || !EOLS.includes(eol as ExternalFileEol)) return null;
  if (typeof encoding !== 'string' || !ENCODINGS.includes(encoding as ExternalFileEncoding)) return null;
  return {
    id,
    name,
    dirLabel: typeof dirLabel === 'string' ? dirLabel : '',
    text,
    eol: eol as ExternalFileEol,
    bom: bom === true,
    encoding: encoding as ExternalFileEncoding,
    // Anything but an explicit `false` is read-only: a missing flag must not unlock writing.
    readOnly: readOnly !== false,
    readOnlyReason: typeof readOnlyReason === 'string' ? readOnlyReason : undefined,
    hash,
    // Only an explicit true shows the banner; a missing or odd value is false.
    interruptedSave: interruptedSave === true,
    damagedSince: damagedSince === true,
  };
}

function errorOf(v: unknown, fallback: string): string {
  return isRecord(v) && typeof v.error === 'string' && v.error ? v.error : fallback;
}

export type OpenOutcome = { ok: true; file: ExternalFileDoc } | { ok: false; error: string };
/** What main says about an interrupted save after a write (absent when the answer did not say). */
export type RecoveryState = { interruptedSave: boolean; damagedSince: boolean };
export type SaveOutcome = { ok: true; hash: string; recovery?: RecoveryState } | { ok: false; error: string; recovery?: RecoveryState };
export type ConflictOutcome =
  | { ok: true; file?: ExternalFileDoc; diskText?: string; recoveredBackupId?: string }
  | { ok: false; canceled: boolean; error: string };
export type ImportOutcome = { ok: true; name: string; ext: string; text: string } | { ok: false; error: string };

export const UNAVAILABLE = 'unavailable';

export function externalFilesSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.cadence?.openExternalFile === 'function';
}

export async function openExternalFile(id: string): Promise<OpenOutcome> {
  const api = window.cadence?.openExternalFile;
  if (!api || !isExternalFileId(id)) return { ok: false, error: UNAVAILABLE };
  let res: ExternalFileOpenResult;
  try {
    res = await api({ id });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'read-failed' };
  }
  const file = res?.ok ? parseExternalFileDoc(res.file) : null;
  if (!file || file.id !== id) return { ok: false, error: errorOf(res, 'read-failed') };
  // Accepted on the result as well as on the file, whichever main sends.
  const top = res as unknown as Record<string, unknown>;
  return {
    ok: true,
    file: {
      ...file,
      interruptedSave: file.interruptedSave === true || top.interruptedSave === true,
      damagedSince: file.damagedSince === true || top.damagedSince === true,
    },
  };
}

/** The recovery fields of a save answer, when main sent them (only an explicit true counts as true). */
function recoveryOf(res: unknown): RecoveryState | undefined {
  if (!isRecord(res) || !('interruptedSave' in res || 'damagedSince' in res)) return undefined;
  return { interruptedSave: res.interruptedSave === true, damagedSince: res.damagedSince === true };
}

export async function saveExternalFile(id: string, text: string, baseHash: string): Promise<SaveOutcome> {
  const api = window.cadence?.saveExternalFile;
  if (!api || !isExternalFileId(id)) return { ok: false, error: UNAVAILABLE };
  let res: ExternalFileSaveResult;
  try {
    res = await api({ id, text, baseHash });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'write-failed' };
  }
  const recovery = recoveryOf(res);
  // Only an explicit ok with the new hash counts as saved; anything else keeps the text unsaved.
  if (res?.ok === true && typeof res.hash === 'string' && res.hash) {
    return recovery ? { ok: true, hash: res.hash, recovery } : { ok: true, hash: res.hash };
  }
  const error = errorOf(res, 'write-failed');
  return recovery ? { ok: false, error, recovery } : { ok: false, error };
}

export async function externalFileConflictChoice(
  id: string,
  choice: ExternalFileConflictChoice,
  text?: string,
): Promise<ConflictOutcome> {
  const api = window.cadence?.externalFileConflictChoice;
  if (!api || !isExternalFileId(id)) return { ok: false, canceled: false, error: UNAVAILABLE };
  let res: ExternalFileConflictResult;
  try {
    res = await api(text === undefined ? { id, choice } : { id, choice, text });
  } catch (err) {
    return { ok: false, canceled: false, error: err instanceof Error ? err.message : 'failed' };
  }
  if (!res?.ok) return { ok: false, canceled: res?.canceled === true, error: errorOf(res, 'failed') };
  const file = res.file === undefined ? undefined : parseExternalFileDoc(res.file);
  if (res.file !== undefined && !file) return { ok: false, canceled: false, error: 'bad-answer' };
  if (choice === 'disk-text') {
    if (typeof res.diskText !== 'string') return { ok: false, canceled: false, error: 'bad-answer' };
    return { ok: true, diskText: res.diskText };
  }
  if (!file) return { ok: false, canceled: false, error: 'bad-answer' };
  // "Load the disk version": the id of the backup holding the editor's text (only a non-empty string counts).
  const kept: unknown = (res as unknown as Record<string, unknown>).recoveredBackupId;
  return typeof kept === 'string' && kept ? { ok: true, file, recoveredBackupId: kept } : { ok: true, file };
}

export async function importExternalFile(id: string): Promise<ImportOutcome> {
  const api = window.cadence?.importExternalFile;
  if (!api || !isExternalFileId(id)) return { ok: false, error: UNAVAILABLE };
  let res: ExternalFileImportResult;
  try {
    res = await api({ id });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'read-failed' };
  }
  if (!res?.ok || typeof res.text !== 'string') return { ok: false, error: errorOf(res, 'read-failed') };
  return { ok: true, name: typeof res.name === 'string' ? res.name : '', ext: typeof res.ext === 'string' ? res.ext : 'txt', text: res.text };
}

export async function showExternalFileInFolder(id: string): Promise<boolean> {
  const api = window.cadence?.showExternalFileInFolder;
  if (!api || !isExternalFileId(id)) return false;
  try {
    return (await api({ id }))?.ok === true;
  } catch {
    return false;
  }
}

export type CloseOutcome = { ok: true } | { ok: false; error: string };

/**
 * The file's session ended (its page is gone and nothing in it is unsaved): main forgets the file and
 * deletes its backups. An older preload without this call: nothing happens.
 */
export async function closeExternalFile(id: string): Promise<CloseOutcome> {
  const api = window.cadence?.closeExternalFile;
  if (!api || !isExternalFileId(id)) return { ok: false, error: UNAVAILABLE };
  try {
    const res: unknown = await api({ id });
    return isRecord(res) && res.ok === true ? { ok: true } : { ok: false, error: errorOf(res, 'failed') };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'failed' };
  }
}

/** "Discard recovery copy": main drops the copy kept from an interrupted save. Older preload: unavailable. */
export async function dismissExternalFileRecovery(id: string): Promise<CloseOutcome> {
  const api = window.cadence?.dismissExternalFileRecovery;
  if (!api || !isExternalFileId(id)) return { ok: false, error: UNAVAILABLE };
  try {
    const res: unknown = await api({ id });
    return isRecord(res) && res.ok === true ? { ok: true } : { ok: false, error: errorOf(res, 'failed') };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'failed' };
  }
}

export type OpenedFile = { id: string; name: string };

/** Main hands over each file opened from Finder / argv / Open File… once (the preload pulls them). */
export function onExternalFileOpened(cb: (file: OpenedFile) => void): () => void {
  const off = window.cadence?.onExternalFileOpened?.((event) => {
    if (isRecord(event) && isExternalFileId(event.id)) cb({ id: event.id, name: typeof event.name === 'string' ? event.name : '' });
  });
  return () => off?.();
}

/** Tells main (yes/no only) whether any File mode text is unsaved, so it asks before quit only then. */
export function reportExternalFilesDirty(dirty: boolean): void {
  window.cadence?.externalFileDirtyState?.(dirty);
}

export function onExternalFileQuitCheck(cb: (request: ExternalFileQuitCheck) => void): () => void {
  const off = window.cadence?.onExternalFileQuitCheck?.((request) => {
    if (isRecord(request) && typeof request.requestId === 'string') cb(request);
  });
  return () => off?.();
}

/**
 * The question `requestId` is on screen. Main's time limit only covers a renderer that never shows it;
 * after this, main waits for the user's answer for as long as it takes.
 */
export function acknowledgeExternalFileQuitCheck(requestId: string): void {
  window.cadence?.externalFileQuitShown?.({ requestId });
}

/** Main stopped waiting for the check `requestId` (it was not shown in time): the dialog goes, nothing changes. */
export function onExternalFileQuitCancelled(cb: (requestId: string) => void): () => void {
  const off = window.cadence?.onExternalFileQuitCancelled?.((event) => {
    if (isRecord(event) && typeof event.requestId === 'string') cb(event.requestId);
  });
  return () => off?.();
}

export function answerExternalFileQuitCheck(requestId: string, proceed: boolean): void {
  window.cadence?.externalFileQuitAnswer?.({ requestId, proceed });
}

export type ExternalFileBackupEntry = { backupId: string; createdAt: number; kind: ExternalFileBackupKind };
export type BackupListOutcome = { ok: true; backups: ExternalFileBackupEntry[] } | { ok: false; error: string };
export type BackupTextOutcome = { ok: true; backup: ExternalFileBackupEntry; text: string } | { ok: false; error: string };
export type BackupSaveAsOutcome = { ok: true; name: string } | { ok: false; canceled: boolean; error: string };

function parseBackupEntry(v: unknown): ExternalFileBackupEntry | null {
  if (!isRecord(v)) return null;
  const { backupId, createdAt, kind } = v;
  if (typeof backupId !== 'string' || !backupId || typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return null;
  if (kind !== 'original' && kind !== 'recovered') return null;
  return { backupId, createdAt, kind };
}

/** Backups main took of this file, newest first (main keeps them; the renderer only names them by id). */
export async function listExternalFileBackups(id: string): Promise<BackupListOutcome> {
  const api = window.cadence?.listExternalFileBackups;
  if (!api || !isExternalFileId(id)) return { ok: false, error: UNAVAILABLE };
  try {
    const res = await api({ id });
    if (!res?.ok || !Array.isArray(res.backups)) return { ok: false, error: errorOf(res, 'failed') };
    const backups = res.backups.map(parseBackupEntry).filter((b): b is ExternalFileBackupEntry => b !== null);
    return { ok: true, backups };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'failed' };
  }
}

/** One backup's text, for viewing (read-only) and copying. */
export async function readExternalFileBackup(id: string, backupId: string): Promise<BackupTextOutcome> {
  const api = window.cadence?.readExternalFileBackup;
  if (!api || !isExternalFileId(id)) return { ok: false, error: UNAVAILABLE };
  try {
    const res = await api({ id, backupId });
    const backup = res?.ok ? parseBackupEntry(res) : null;
    if (!backup || backup.backupId !== backupId || typeof res.text !== 'string') return { ok: false, error: errorOf(res, 'failed') };
    return { ok: true, backup, text: res.text };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'failed' };
  }
}

/** "Save as new file…" for a backup: main asks where and writes the backup's bytes there. */
export async function saveExternalFileBackupAs(id: string, backupId: string): Promise<BackupSaveAsOutcome> {
  const api = window.cadence?.saveExternalFileBackupAs;
  if (!api || !isExternalFileId(id)) return { ok: false, canceled: false, error: UNAVAILABLE };
  try {
    const res = await api({ id, backupId });
    if (res?.ok === true) return { ok: true, name: typeof res.name === 'string' ? res.name : '' };
    return { ok: false, canceled: res?.canceled === true, error: errorOf(res, 'failed') };
  } catch (err) {
    return { ok: false, canceled: false, error: err instanceof Error ? err.message : 'failed' };
  }
}
