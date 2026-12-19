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
 *
 * Accounts: every session belongs to the account that opened it. Only the signed-in account's sessions are
 * shown, counted or saved (`setFileSessionsAccount`). Another account's sessions stay here hidden (main
 * refuses their saves anyway) until that account's own "Don't save" or the app quits; sign-out asks first
 * (FileModeQuitGuard.tsx), so they are left behind only when a session ended without that question.
 */

export type FileSession = {
  id: string;
  /** The account that opened the file. */
  accountId: string;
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
/** The save running for a session (at most one), so a later caller can wait for its real result. */
const savesInFlight = new Map<string, Promise<SaveSessionOutcome>>();
/**
 * Sessions whose page went away while their read or save was still running, or while they held unsaved
 * text. Once that settles and the session is clean, it is dropped, so the next visit reads the disk again
 * instead of showing text that may be stale. A session with unsaved text is never dropped by this.
 */
const releaseWhenClean = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
/** The signed-in account (set by the signed-in shell); null before sign-in. */
let activeAccountId: string | null = null;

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

/** A read or save of `id` settled: drop the session if its page has gone and nothing in it is unsaved. */
function releaseIfPageGone(id: string): void {
  if (!releaseWhenClean.has(id)) return;
  const s = sessions.get(id);
  if (!s) {
    releaseWhenClean.delete(id);
    return;
  }
  if (isSessionDirty(s) || s.saving) return;
  releaseWhenClean.delete(id);
  sessions.delete(id);
  emit();
}

/** The signed-in shell reports its account; sessions of any other account are hidden from then on. */
export function setFileSessionsAccount(accountId: string | null): void {
  if (activeAccountId === accountId) return;
  activeAccountId = accountId;
  emit();
}

export function fileSessionsAccount(): string | null {
  return activeAccountId;
}

function visible(s: FileSession | undefined): FileSession | undefined {
  return s && activeAccountId !== null && s.accountId === activeAccountId ? s : undefined;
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

/** The session for `id` when it belongs to the signed-in account. */
export function getFileSession(id: string): FileSession | undefined {
  return visible(sessions.get(id));
}

export function isSessionDirty(s: FileSession): boolean {
  return s.text !== s.baseText;
}

/** Unsaved sessions of the signed-in account (another account's are never counted or shown). */
export function dirtyFileSessions(): FileSession[] {
  return dirtyFileSessionsOf(activeAccountId);
}

/** Unsaved sessions of one account (sign-out asks about these). */
export function dirtyFileSessionsOf(accountId: string | null): FileSession[] {
  if (accountId === null) return [];
  return [...sessions.values()].filter((s) => s.accountId === accountId && isSessionDirty(s));
}

function sessionFromFile(file: ExternalFileDoc, accountId: string): FileSession {
  return {
    id: file.id,
    accountId,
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
  const accountId = activeAccountId;
  if (accountId === null) return { ok: false, error: 'locked' };
  // A page shows this file (again): it is no longer one to drop when it settles.
  releaseWhenClean.delete(id);
  const existing = sessions.get(id);
  // Another account's session is never shown or replaced (main does not serve that file to this account).
  if (existing) return existing.accountId === accountId ? { ok: true } : { ok: false, error: 'unknown-file' };
  const res = await openExternalFile(id);
  if (!res.ok) return res;
  // The account changed while main read the file: this account did not open it here.
  if (activeAccountId !== accountId) return { ok: false, error: 'unknown-file' };
  // A second load that raced this one keeps whichever session landed first (it may already hold edits).
  if (!sessions.has(id)) put(sessionFromFile(res.file, accountId));
  // The page left while main was reading: a fresh, clean session is not kept for a later visit.
  releaseIfPageGone(id);
  return { ok: true };
}

export function setFileSessionText(id: string, text: string): void {
  const s = visible(sessions.get(id));
  if (!s || s.file.readOnly || s.text === text) return;
  patch(id, { text });
}

export type SaveSessionOutcome = 'saved' | 'conflict' | 'error' | 'skipped';

/**
 * ⌘S. Sends the text as it is now; typing during the write stays unsaved (the session compares its
 * text with what was written). On any failure the text stays exactly as it is and stays unsaved.
 */
export function saveFileSession(id: string): Promise<SaveSessionOutcome> {
  const s = visible(sessions.get(id));
  if (!s || s.file.readOnly || s.saving) return Promise.resolve('skipped');
  if (!isSessionDirty(s)) return Promise.resolve('skipped');
  const textToWrite = s.text;
  patch(id, { saving: true, error: null });
  const run: Promise<SaveSessionOutcome> = writeSession(id, s, textToWrite).finally(() => {
    // Gone before the promise resolves, so a caller waiting on it sees the session free again.
    if (savesInFlight.get(id) === run) savesInFlight.delete(id);
    releaseIfPageGone(id);
  });
  savesInFlight.set(id, run);
  return run;
}

async function writeSession(id: string, s: FileSession, textToWrite: string): Promise<SaveSessionOutcome> {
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

/**
 * Save at quit, window close or sign-out. A save already running is waited for and its real result counts
 * (a failure is reported, never hidden as "skipped"); text typed after it started is then saved as well.
 */
export async function saveFileSessionAfterRunning(id: string): Promise<SaveSessionOutcome> {
  for (let running = savesInFlight.get(id); running; running = savesInFlight.get(id)) {
    const outcome = await running;
    if (outcome !== 'saved') return outcome;
  }
  return saveFileSession(id);
}

export type ConflictActionOutcome =
  | { ok: true; id: string }
  | { ok: false; canceled: boolean; error: string };

/**
 * "Load the disk version": main keeps the editor's text as a backup first, then the session takes the
 * disk text. The editor text is only replaced after main answered with the new file.
 */
export async function reloadFileSessionFromDisk(id: string): Promise<ConflictActionOutcome> {
  const s = visible(sessions.get(id));
  if (!s) return { ok: false, canceled: false, error: 'not-open' };
  const res = await externalFileConflictChoice(id, 'reload-from-disk', s.text);
  if (!res.ok) return res;
  if (!res.file || res.file.id !== id) return { ok: false, canceled: false, error: 'bad-answer' };
  put(sessionFromFile(res.file, s.accountId));
  releaseIfPageGone(id);
  return { ok: true, id };
}

/**
 * "Save mine as a new file…": main asks where, writes there, and opens it. The new file becomes its own
 * session holding the text; the old session is closed only after that write succeeded.
 */
export async function saveFileSessionAs(id: string): Promise<ConflictActionOutcome> {
  const s = visible(sessions.get(id));
  if (!s) return { ok: false, canceled: false, error: 'not-open' };
  const textToWrite = s.text;
  const res = await externalFileConflictChoice(id, 'save-as', textToWrite);
  if (!res.ok) return res;
  if (!res.file) return { ok: false, canceled: false, error: 'bad-answer' };
  const next = sessionFromFile(res.file, s.accountId);
  put(next);
  if (next.id !== id) {
    // Typing after the dialog opened is not in the new file: keep the old session unsaved then.
    const current = sessions.get(id);
    if (current && current.text === textToWrite) {
      sessions.delete(id);
      emit();
    }
  }
  releaseIfPageGone(id);
  return { ok: true, id: next.id };
}

/** "Show differences": the disk text, read fresh; nothing changes. */
export async function readDiskText(id: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const res = await externalFileConflictChoice(id, 'disk-text');
  if (!res.ok) return { ok: false, error: res.error };
  if (typeof res.diskText !== 'string') return { ok: false, error: 'bad-answer' };
  return { ok: true, text: res.diskText };
}

/**
 * Leaving File mode: a session without unsaved text is dropped (the next visit reads the disk again). One
 * still being read or saved, or holding unsaved text, is dropped later, once it settles clean.
 */
export function releaseFileSessionIfClean(id: string): void {
  const s = sessions.get(id);
  if (!s || isSessionDirty(s) || s.saving) {
    releaseWhenClean.add(id);
    return;
  }
  releaseWhenClean.delete(id);
  sessions.delete(id);
  emit();
}

/** "Don't save" at quit / close: the user chose to drop these edits. */
export function discardFileSessions(ids: readonly string[]): void {
  let changed = false;
  for (const id of ids) {
    releaseWhenClean.delete(id);
    changed = sessions.delete(id) || changed;
  }
  if (changed) emit();
}

/**
 * Sign-out of `accountId` went ahead: its sessions without unsaved text are dropped (nothing is lost; the
 * next visit reads the disk again). Unsaved ones were saved or discarded by the user before this.
 */
export function releaseCleanSessionsOf(accountId: string): void {
  let changed = false;
  for (const s of [...sessions.values()]) {
    if (s.accountId !== accountId || isSessionDirty(s)) continue;
    // A save still running is dropped once it lands clean.
    if (s.saving) releaseWhenClean.add(s.id);
    else changed = sessions.delete(s.id) || changed;
  }
  if (changed) emit();
}

export function __resetFileSessionsForTests(accountId: string | null = null): void {
  sessions.clear();
  savesInFlight.clear();
  releaseWhenClean.clear();
  listeners.clear();
  version = 0;
  activeAccountId = accountId;
}
