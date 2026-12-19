import type {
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
  const { id, name, dirLabel, text, eol, bom, encoding, readOnly, readOnlyReason, hash } = v;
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
  };
}

function errorOf(v: unknown, fallback: string): string {
  return isRecord(v) && typeof v.error === 'string' && v.error ? v.error : fallback;
}

export type OpenOutcome = { ok: true; file: ExternalFileDoc } | { ok: false; error: string };
export type SaveOutcome = { ok: true; hash: string } | { ok: false; error: string };
export type ConflictOutcome =
  | { ok: true; file?: ExternalFileDoc; diskText?: string }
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
  return { ok: true, file };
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
  // Only an explicit ok with the new hash counts as saved; anything else keeps the text unsaved.
  if (res?.ok === true && typeof res.hash === 'string' && res.hash) return { ok: true, hash: res.hash };
  return { ok: false, error: errorOf(res, 'write-failed') };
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
  return { ok: true, file };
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

export function answerExternalFileQuitCheck(requestId: string, proceed: boolean): void {
  window.cadence?.externalFileQuitAnswer?.({ requestId, proceed });
}
