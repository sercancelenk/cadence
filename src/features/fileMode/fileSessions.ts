import type { ExternalFileDoc } from '../../vite-env';
import {
  externalFileConflictChoice,
  openExternalFile,
  saveExternalFile,
} from './externalFileBridge';

/**
 * Open File mode documents, kept OUTSIDE React so the editor text outlives the page: leaving the File
 * mode route, locking the app or a re-render never drops what the user typed. A session with unsaved
 * text stays here until it is saved or the user chooses "Don't save"; quit and window close ask first
 * (FileModeQuitGuard).
 *
 * Nothing here writes to disk itself: saving goes to main with the text and the hash of the bytes the
 * text was based on, and main refuses when the file changed in between.
 */

export type FileSession = {
  id: string;
  /** Metadata of the file as last read or written (name, folder, encoding, read-only reason). */
  file: ExternalFileDoc;
  /** Text the file held when it was last read or written by Cadence. */
  baseText: string;
  /** sha256 of those bytes, sent as `baseHash` on save. */
  baseHash: string;
  /** The editor's text. */
  text: string;
  saving: boolean;
  /** Main refused the save because the file changed on disk. */
  conflict: boolean;
  /** Last save / read failure, shown with the text kept. */
  error: string | null;
  /** When Cadence last wrote the file (ms), for "Saved · 14:32". */
  savedAt: number | null;
};

const sessions = new Map<string, FileSession>();
const listeners = new Set<() => void>();
let version = 0;

function emit(): void {
  version += 1;
  for (const l of listeners) l();
}

function put(session: FileSession): void {
  sessions.set(session.id, session);
  emit();
}

function patch(id: string, change: Partial<FileSession>): FileSession | undefined {
  const s = sessions.get(id);
  if (!s) return undefined;
  const next = { ...s, ...change };
  sessions.set(id, next);
  emit();
  return next;
}

export function subscribeFileSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Changes whenever any session changes (useSyncExternalStore snapshot). */
export function fileSessionsVersion(): number {
  return version;
}

export function getFileSession(id: string): FileSession | undefined {
  return sessions.get(id);
}

export function isSessionDirty(s: FileSession): boolean {
  return s.text !== s.baseText;
}

export function dirtyFileSessions(): FileSession[] {
  return [...sessions.values()].filter(isSessionDirty);
}

function sessionFromFile(file: ExternalFileDoc): FileSession {
  return {
    id: file.id,
    file,
    baseText: file.text,
    baseHash: file.hash,
    text: file.text,
    saving: false,
    conflict: false,
    error: null,
    savedAt: null,
  };
}

export type LoadOutcome = { ok: true } | { ok: false; error: string };

/**
 * Reads the file into a session. A session that already exists is kept as it is: re-opening a file
 * with unsaved text must never replace that text with the disk version.
 */
export async function loadFileSession(id: string): Promise<LoadOutcome> {
  if (sessions.has(id)) return { ok: true };
  const res = await openExternalFile(id);
  if (!res.ok) return res;
  // A second load that raced this one keeps whichever session landed first (it may already hold edits).
  if (!sessions.has(id)) put(sessionFromFile(res.file));
  return { ok: true };
}

export function setFileSessionText(id: string, text: string): void {
  const s = sessions.get(id);
  if (!s || s.file.readOnly || s.text === text) return;
  patch(id, { text });
}

export type SaveSessionOutcome = 'saved' | 'conflict' | 'error' | 'skipped';

/**
 * ⌘S. Sends the text as it is now; typing during the write stays unsaved (the session compares its
 * text with what was written). On any failure the text stays exactly as it is and stays unsaved.
 */
export async function saveFileSession(id: string): Promise<SaveSessionOutcome> {
  const s = sessions.get(id);
  if (!s || s.file.readOnly || s.saving) return 'skipped';
  if (!isSessionDirty(s)) return 'skipped';
  const textToWrite = s.text;
  patch(id, { saving: true, error: null });
  const res = await saveExternalFile(id, textToWrite, s.baseHash);
  if (!sessions.has(id)) return 'skipped';
  if (res.ok) {
    patch(id, {
      saving: false,
      conflict: false,
      error: null,
      baseText: textToWrite,
      baseHash: res.hash,
      file: { ...s.file, text: textToWrite, hash: res.hash },
      savedAt: Date.now(),
    });
    return 'saved';
  }
  if (res.error === 'changed-on-disk') {
    patch(id, { saving: false, conflict: true, error: res.error });
    return 'conflict';
  }
  patch(id, { saving: false, error: res.error });
  return 'error';
}

export type ConflictActionOutcome =
  | { ok: true; id: string }
  | { ok: false; canceled: boolean; error: string };

/**
 * "Load the disk version": main keeps the editor's text as a backup first, then the session takes the
 * disk text. The editor text is only replaced after main answered with the new file.
 */
export async function reloadFileSessionFromDisk(id: string): Promise<ConflictActionOutcome> {
  const s = sessions.get(id);
  if (!s) return { ok: false, canceled: false, error: 'not-open' };
  const res = await externalFileConflictChoice(id, 'reload-from-disk', s.text);
  if (!res.ok) return res;
  if (!res.file || res.file.id !== id) return { ok: false, canceled: false, error: 'bad-answer' };
  put(sessionFromFile(res.file));
  return { ok: true, id };
}

/**
 * "Save mine as a new file…": main asks where, writes there, and opens it. The new file becomes its own
 * session holding the text; the old session is closed only after that write succeeded.
 */
export async function saveFileSessionAs(id: string): Promise<ConflictActionOutcome> {
  const s = sessions.get(id);
  if (!s) return { ok: false, canceled: false, error: 'not-open' };
  const textToWrite = s.text;
  const res = await externalFileConflictChoice(id, 'save-as', textToWrite);
  if (!res.ok) return res;
  if (!res.file) return { ok: false, canceled: false, error: 'bad-answer' };
  const next = sessionFromFile(res.file);
  put(next);
  if (next.id !== id) {
    // Typing after the dialog opened is not in the new file: keep the old session unsaved then.
    const current = sessions.get(id);
    if (current && current.text === textToWrite) {
      sessions.delete(id);
      emit();
    }
  }
  return { ok: true, id: next.id };
}

/** "Show differences": the disk text, read fresh; nothing changes. */
export async function readDiskText(id: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const res = await externalFileConflictChoice(id, 'disk-text');
  if (!res.ok) return { ok: false, error: res.error };
  if (typeof res.diskText !== 'string') return { ok: false, error: 'bad-answer' };
  return { ok: true, text: res.diskText };
}

/** Leaving File mode: a session without unsaved text is dropped (the next visit reads the disk again). */
export function releaseFileSessionIfClean(id: string): void {
  const s = sessions.get(id);
  if (!s || isSessionDirty(s) || s.saving) return;
  sessions.delete(id);
  emit();
}

/** "Don't save" at quit / close: the user chose to drop these edits. */
export function discardFileSessions(ids: readonly string[]): void {
  let changed = false;
  for (const id of ids) changed = sessions.delete(id) || changed;
  if (changed) emit();
}

export function __resetFileSessionsForTests(): void {
  sessions.clear();
  listeners.clear();
  version = 0;
}
