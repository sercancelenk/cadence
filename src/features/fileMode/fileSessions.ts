import type { ExternalFileDoc } from '../../vite-env';
import {
  closeExternalFile,
  dismissExternalFileRecovery,
  externalFileConflictChoice,
  openExternalFile,
  saveExternalFile,
  type OpenedFile,
} from './externalFileBridge';

/**
 * Open File mode documents. File mode is temporary (owner decision 2026-12-20): a file is open only while
 * its page is showing. Leaving the page ends the session (FileModeHost): a clean one at once, one with
 * unsaved text only after the user answered Save / Don't save / Cancel. Main is then told to forget the
 * file (`closeExternalFile`). The store lives outside React so the text survives the page unmounting
 * while it still shows by URL (the lock screen) and while that question is open.
 *
 * Nothing here writes to disk itself: saving goes to main with the text and the hash of the bytes the
 * text was based on, and main refuses when the file changed in between.
 *
 * Accounts: every session belongs to the account that opened it. Only the signed-in account's sessions are
 * shown, counted or saved (`setFileSessionsAccount`); sign-out asks first and ends that account's sessions.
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
  /** "Load the disk version" or "Save mine as a new file…" is running. */
  acting: boolean;
  /**
   * "Load the disk version" kept the editor's text as a backup (its id). Main deletes it when the file
   * closes, so until the user chooses to delete it this counts like unsaved text wherever leaving is decided.
   */
  recoveredBackupId: string | null;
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
/** The read running for a file (at most one), so leaving can wait for what it brings. */
const loadsInFlight = new Map<string, Promise<LoadOutcome>>();
/** The conflict action running for a session (at most one), waited for like reads and saves. */
const actionsInFlight = new Map<string, Promise<ConflictActionOutcome>>();
/**
 * Sessions whose "Load the disk version" runs: main keeps the text the editor had when it started, and the
 * session then takes the disk text, so nothing typed meanwhile would be kept anywhere. Typing waits.
 */
const reloadsInFlight = new Set<string>();
/** Files main was told to forget: a page or link that still names one does not ask main again. */
const endedIds = new Set<string>();
/**
 * Files handed over together with another one, waiting under "Also opened" (id and name only, no text).
 * Here rather than in FileModeHost so the lock screen unmounting the shell does not lose them.
 */
let waiting: OpenedFile[] = [];
/** The last page that was not a file page (path + search), where a file that ended sends the user. */
let lastNonFilePath: string | null = null;
/** The quit / sign-out question is on screen: the leave question waits for it. */
let guardQuestion = false;
/**
 * Sign-out ended the sessions while the shell is still mounted: a file page must not announce "no longer
 * open" and navigate in the middle of it. Cleared when the signed-in shell mounts again.
 */
let signOutHold = false;
/** A file page should open its Backups dialog once it shows (the leave question's "Open Backups"). */
let backupsRequest: string | null = null;
/**
 * Sessions whose page unmounted (lock screen, navigation) while their read or save was still running, or
 * while they held unsaved text. Once that settles and the session is clean, it is dropped, so the next
 * mount reads the disk again instead of showing text that may be stale. Unsaved text is never dropped by this.
 */
const releaseWhenClean = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
/** The signed-in account (set by the signed-in shell); null before sign-in. */
let activeAccountId: string | null = null;
/**
 * The file whose page the URL shows (FileModeHost keeps it in step with the route). Kept here, not in the
 * component, so it survives the lock screen unmounting the shell: after unlock a changed URL still counts
 * as leaving that file.
 */
let shownId: string | null = null;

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
  if (sessionNeedsAnswer(s) || s.saving || s.acting) return;
  releaseWhenClean.delete(id);
  // Left for good (not the lock screen): main is told, as for any session that ends.
  if (shownId !== id) {
    endFileSession(id);
    return;
  }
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

/** Unsaved text, or a recovered copy the user has not chosen to delete: leaving asks first. */
export function sessionNeedsAnswer(s: FileSession): boolean {
  return isSessionDirty(s) || s.recoveredBackupId !== null;
}

/** Sessions of the signed-in account that must not end without the user's answer (quit, close, leave). */
export function fileSessionsNeedingAnswer(): FileSession[] {
  return fileSessionsNeedingAnswerOf(activeAccountId);
}

export function fileSessionsNeedingAnswerOf(accountId: string | null): FileSession[] {
  if (accountId === null) return [];
  return [...sessions.values()].filter((s) => s.accountId === accountId && sessionNeedsAnswer(s));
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
    acting: false,
    recoveredBackupId: null,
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
export function loadFileSession(id: string): Promise<LoadOutcome> {
  const accountId = activeAccountId;
  if (accountId === null) return Promise.resolve({ ok: false, error: 'locked' });
  // A page shows this file (again): it is no longer one to drop when it settles.
  releaseWhenClean.delete(id);
  // Main forgot it (its session ended): no read, the page sends the user on.
  if (endedIds.has(id) && !sessions.has(id)) return Promise.resolve({ ok: false, error: 'unknown-file' });
  const existing = sessions.get(id);
  // Another account's session is never shown or replaced (main does not serve that file to this account).
  if (existing) return Promise.resolve(existing.accountId === accountId ? { ok: true } : { ok: false, error: 'unknown-file' });
  // One read per file: a second mount while main reads waits for the same answer.
  const running = loadsInFlight.get(id);
  if (running) return running;
  const run = readIntoSession(id, accountId).finally(() => {
    if (loadsInFlight.get(id) === run) loadsInFlight.delete(id);
  });
  loadsInFlight.set(id, run);
  return run;
}

async function readIntoSession(id: string, accountId: string): Promise<LoadOutcome> {
  const res = await openExternalFile(id);
  if (!res.ok) return res;
  // The account changed while main read the file: this account did not open it here.
  if (activeAccountId !== accountId) return { ok: false, error: 'unknown-file' };
  if (!sessions.has(id)) put(sessionFromFile(res.file, accountId));
  // The page unmounted while main was reading: a fresh, clean session is not kept for a later mount.
  releaseIfPageGone(id);
  return { ok: true };
}

export function setFileSessionText(id: string, text: string): void {
  const s = visible(sessions.get(id));
  // During a sign-out the text stays what the user answered for (endFileSessionsOf compares against it).
  // While "Load the disk version" runs it stays what main keeps as the copy.
  if (!s || s.file.readOnly || signOutHold || reloadsInFlight.has(id) || s.text === text) return;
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
  const current = sessions.get(id);
  if (!current) return 'skipped';
  // The banner follows what main says after every write (success or failure), when it says it.
  const file = res.recovery ? { ...current.file, ...res.recovery } : current.file;
  if (res.ok) {
    patch(id, {
      saving: false,
      conflict: false,
      error: null,
      baseText: textToWrite,
      baseHash: res.hash,
      file: { ...file, text: textToWrite, hash: res.hash },
      savedAt: Date.now(),
    });
    return 'saved';
  }
  if (res.error === 'changed-on-disk') {
    patch(id, { saving: false, conflict: true, error: res.error, file });
    return 'conflict';
  }
  patch(id, { saving: false, error: res.error, file });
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

const NOT_OPEN: ConflictActionOutcome = { ok: false, canceled: false, error: 'not-open' };

/** Runs a conflict action so leaving waits for it (as for reads and saves) and the page shows it busy. */
function trackAction(id: string, work: () => Promise<ConflictActionOutcome>): Promise<ConflictActionOutcome> {
  patch(id, { acting: true });
  const run: Promise<ConflictActionOutcome> = work().finally(() => {
    if (actionsInFlight.get(id) === run) actionsInFlight.delete(id);
    if (sessions.get(id)?.acting) patch(id, { acting: false });
    releaseIfPageGone(id);
  });
  actionsInFlight.set(id, run);
  return run;
}

/**
 * "Load the disk version": main keeps the editor's text as a backup first, then the session takes the
 * disk text. The editor text is only replaced after main answered with the new file.
 */
export function reloadFileSessionFromDisk(id: string): Promise<ConflictActionOutcome> {
  const s = visible(sessions.get(id));
  // A sign-out is under way: the editor text must stay what the user answered for.
  if (!s || s.acting || signOutHold) return Promise.resolve(s ? { ok: false, canceled: false, error: 'busy' } : NOT_OPEN);
  // Before trackAction's change notice, so the page is read-only from its first render with `acting`.
  reloadsInFlight.add(id);
  return trackAction(id, async () => {
    try {
      const res = await externalFileConflictChoice(id, 'reload-from-disk', s.text);
      if (!res.ok) return res;
      if (!res.file || res.file.id !== id) return { ok: false, canceled: false, error: 'bad-answer' };
      // The session ended while main answered ("Don't save"): main forgets the file, no copy comes back.
      const current = sessions.get(id);
      if (!current) return NOT_OPEN;
      const next = sessionFromFile(res.file, s.accountId);
      // The editor's text now lives only in that backup: leaving asks before main deletes it.
      next.recoveredBackupId = res.recoveredBackupId ?? current.recoveredBackupId;
      put(next);
      return { ok: true, id };
    } finally {
      // Before trackAction clears `acting` and tells the page: editable again in the same render.
      reloadsInFlight.delete(id);
    }
  });
}

/** "Load the disk version" of `id` runs: the editor is read-only until main answered. */
export function isReloadingFromDisk(id: string): boolean {
  return reloadsInFlight.has(id);
}

/**
 * "Save mine as a new file…": main asks where, writes there, and opens it. The new file becomes its own
 * session holding the text; the old session is closed only after that write succeeded.
 */
export function saveFileSessionAs(id: string): Promise<ConflictActionOutcome> {
  const s = visible(sessions.get(id));
  // A sign-out is under way: the account's sessions stay as the user answered for them.
  if (!s || s.acting || signOutHold) return Promise.resolve(s ? { ok: false, canceled: false, error: 'busy' } : NOT_OPEN);
  const textToWrite = s.text;
  return trackAction(id, async () => {
    const res = await externalFileConflictChoice(id, 'save-as', textToWrite);
    if (!res.ok) return res;
    if (!res.file) return { ok: false, canceled: false, error: 'bad-answer' };
    if (!sessions.has(id)) {
      // The session ended meanwhile: the new file is on disk (where the user chose) but not opened here.
      if (res.file.id !== id) void closeExternalFile(res.file.id);
      return NOT_OPEN;
    }
    const current = sessions.get(id);
    const typedSince = current !== undefined && current.text !== textToWrite;
    const next = sessionFromFile(res.file, s.accountId);
    if (next.id === id) {
      // Main re-pointed this id at the new file. Text typed after the dialog opened is not in it: keep that
      // text, unsaved against what was written; a recovered copy of the old file still needs its answer.
      if (typedSince) next.text = current.text;
      next.recoveredBackupId = current?.recoveredBackupId ?? null;
      put(next);
      return { ok: true, id };
    }
    put(next);
    if (current && !typedSince) {
      if (current.recoveredBackupId !== null) {
        // The text is in the new file now; only the recovered copy still waits for its answer.
        patch(id, { text: current.baseText, conflict: false, error: null });
      } else {
        sessions.delete(id);
        emit();
      }
    }
    return { ok: true, id: next.id };
  });
}

/** "Show differences": the disk text, read fresh; nothing changes. */
export async function readDiskText(id: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const res = await externalFileConflictChoice(id, 'disk-text');
  if (!res.ok) return { ok: false, error: res.error };
  if (typeof res.diskText !== 'string') return { ok: false, error: 'bad-answer' };
  return { ok: true, text: res.diskText };
}

/**
 * The page unmounted (lock screen or navigation): a session without unsaved text is dropped, so the next
 * mount reads the disk again. One still being read or saved, or holding unsaved text, is dropped later,
 * once it settles clean. Ending the session for good (and telling main) is FileModeHost's `leaveFileSession`.
 */
export function releaseFileSessionIfClean(id: string): void {
  const s = sessions.get(id);
  // Nothing open and nothing being read (already ended): nothing to drop later.
  if (!s && !loadsInFlight.has(id)) return;
  if (!s || sessionNeedsAnswer(s) || s.saving || s.acting) {
    releaseWhenClean.add(id);
    return;
  }
  releaseWhenClean.delete(id);
  sessions.delete(id);
  emit();
}

/**
 * "Don't save": the unsaved text goes. A session that still holds a recovered copy stays, with the text the
 * file has, until that copy gets its own answer; any other session ends here (the caller tells main).
 */
export function dropUnsavedText(ids: readonly string[]): void {
  let changed = false;
  for (const id of ids) {
    const s = sessions.get(id);
    if (!s) continue;
    if (s.recoveredBackupId !== null) {
      sessions.set(id, { ...s, text: s.baseText, conflict: false, error: null });
    } else {
      releaseWhenClean.delete(id);
      sessions.delete(id);
    }
    changed = true;
  }
  if (changed) emit();
}

/** The user chose to delete everything: the sessions go (quit / window close; main forgets the files). */
export function discardFileSessions(ids: readonly string[]): void {
  let changed = false;
  for (const id of ids) {
    releaseWhenClean.delete(id);
    changed = sessions.delete(id) || changed;
  }
  if (changed) emit();
}

/** FileModeHost keeps this in step with the route: the file whose page the URL shows, or null. */
export function setShownFileId(id: string | null): void {
  shownId = id;
}

export function shownFileId(): string | null {
  return shownId;
}

/**
 * Ends the session of `id` and tells main to forget the file. Without `discard` it refuses (false) while
 * the session holds unsaved text or a save runs; `discard` is only for the user's "Don't save". Main hears
 * of it once a save still running settled, and not at all if the file was opened again meanwhile.
 */
export function endFileSession(id: string, opts: { discard?: boolean } = {}): boolean {
  const s = sessions.get(id);
  if (s && !opts.discard && (sessionNeedsAnswer(s) || s.saving || s.acting)) return false;
  releaseWhenClean.delete(id);
  if (s) {
    sessions.delete(id);
    emit();
  }
  void closeWhenSettled(id);
  return true;
}

function runningFor(id: string): Promise<unknown> | undefined {
  return loadsInFlight.get(id) ?? savesInFlight.get(id) ?? actionsInFlight.get(id);
}

async function closeWhenSettled(id: string): Promise<void> {
  for (let running = runningFor(id); running; running = runningFor(id)) await running;
  // Shown or read again while that settled, or parked under "Also opened": it is open, main keeps it.
  if (sessions.has(id) || loadsInFlight.has(id) || shownId === id || endedIds.has(id)) return;
  if (waiting.some((f) => f.id === id)) return;
  endedIds.add(id);
  await closeExternalFile(id);
}

export type LeaveOutcome = 'ended' | 'unsaved' | 'showing' | 'parked';

/**
 * The page of `id` is no longer showing. Waits for a read or save still running, then ends the session if
 * nothing in it is unsaved. 'unsaved': the session stays until the user answers (FileModeHost asks);
 * 'showing': the file was shown again meanwhile, nothing changes.
 */
export async function leaveFileSession(id: string): Promise<LeaveOutcome> {
  for (let running = runningFor(id); running; running = runningFor(id)) await running;
  if (shownId === id) return 'showing';
  const s = sessions.get(id);
  // Another account's session is that account's own to end (its sign-out asks); never touched from here.
  if (s && s.accountId !== activeAccountId) return 'ended';
  if (s && sessionNeedsAnswer(s)) return 'unsaved';
  if (waiting.some((f) => f.id === id)) {
    // Back under "Also opened": the text is dropped (nothing unsaved), main keeps the file.
    if (s) {
      releaseWhenClean.delete(id);
      sessions.delete(id);
      emit();
    }
    return 'parked';
  }
  endFileSession(id);
  return 'ended';
}

/** The read, save and conflict action running for `accountId`'s files (a read with no session yet: the active account's). */
function runningWorkOf(accountId: string): Promise<unknown>[] {
  const ids = new Set<string>();
  for (const s of sessions.values()) if (s.accountId === accountId) ids.add(s.id);
  if (activeAccountId === accountId) for (const id of loadsInFlight.keys()) if (!sessions.has(id)) ids.add(id);
  const running: Promise<unknown>[] = [];
  for (const id of ids) {
    for (const p of [loadsInFlight.get(id), savesInFlight.get(id), actionsInFlight.get(id)]) if (p) running.push(p);
  }
  return running;
}

/** A read, save or conflict action of `accountId`'s files is running (the same bookkeeping leaving waits on). */
export function fileWorkRunningOf(accountId: string): boolean {
  return runningWorkOf(accountId).length > 0;
}

/**
 * Settles once nothing of `accountId`'s files runs; work that starts while it waits is waited for too. No
 * time limit: work that never settles keeps the caller waiting (main answers every file request).
 */
export async function fileWorkSettledOf(accountId: string): Promise<void> {
  for (let running = runningWorkOf(accountId); running.length > 0; running = runningWorkOf(accountId)) {
    await Promise.allSettled(running);
  }
}

/** One session as the user answered for it: its text, and the saved text it was unsaved against. */
export type AnsweredSession = { readonly text: string; readonly baseText: string };
export type SignOutAnswerSnapshot = ReadonlyMap<string, AnsweredSession>;

/**
 * What a sign-out answer covers, taken when the user answers: only the sessions of `accountId` the question
 * was about (unsaved text or a kept copy; with `asked`, only those it listed). A clean session is not in it; it ends on sign-out anyway
 * (`leaveFileSession`), with nothing to lose.
 */
export function answeredSessionsOf(accountId: string, asked?: ReadonlySet<string>): SignOutAnswerSnapshot {
  const answered = new Map<string, AnsweredSession>();
  for (const s of fileSessionsNeedingAnswerOf(accountId)) {
    if (asked && !asked.has(s.id)) continue;
    answered.set(s.id, { text: s.text, baseText: s.baseText });
  }
  return answered;
}

/**
 * `s` is still exactly what the user answered for: the same text on the same saved base. A save that lands
 * after the answer moves the base, so text that matches by chance is not taken as answered.
 */
export function isAnsweredSession(s: FileSession, answered: SignOutAnswerSnapshot): boolean {
  const a = answered.get(s.id);
  return a !== undefined && a.text === s.text && a.baseText === s.baseText;
}

/**
 * Sign-out of `accountId` happened: no file page of it shows any more, so all its sessions end and main
 * forgets them. `letGo` is what the user let go when answering (`answeredSessionsOf` at that moment): such a
 * session, unchanged since (`isAnsweredSession`), ends with its unsaved text and kept copy. Any other session
 * is ended only if nothing in it needs an answer, else kept rather than dropped without one.
 */
export function endFileSessionsOf(accountId: string, opts: { letGo?: SignOutAnswerSnapshot } = {}): void {
  shownId = null;
  signOutHold = true;
  // Main forgets the account's files on sign-out; the list and the way back go with them.
  lastNonFilePath = null;
  if (waiting.length > 0) {
    waiting = [];
    emit();
  }
  for (const s of [...sessions.values()]) {
    if (s.accountId !== accountId) continue;
    if (opts.letGo && isAnsweredSession(s, opts.letGo)) endFileSession(s.id, { discard: true });
    else void leaveFileSession(s.id);
  }
  // A read still running for the account lands after its page went: end it once it settles.
  for (const id of [...loadsInFlight.keys()]) if (!sessions.has(id)) void leaveFileSession(id);
}

/** A file main has forgotten (its session ended here); a page naming it sends the user on. */
export function isFileEnded(id: string): boolean {
  return endedIds.has(id) && !sessions.has(id);
}

/** Main handed this file over (again): it is open in main, whatever ended before under that id. */
export function markFileOpenedByMain(id: string): void {
  endedIds.delete(id);
}

export function waitingFiles(): readonly OpenedFile[] {
  return waiting;
}

export function addWaitingFile(file: OpenedFile): void {
  if (waiting.some((f) => f.id === file.id)) return;
  waiting = [...waiting, file];
  emit();
}

export function removeWaitingFile(id: string): void {
  if (!waiting.some((f) => f.id === id)) return;
  waiting = waiting.filter((f) => f.id !== id);
  emit();
}

export function setLastNonFilePath(path: string): void {
  lastNonFilePath = path;
}

export function lastNonFilePage(): string | null {
  return lastNonFilePath;
}

/** FileModeQuitGuard reports whether its quit / sign-out question is on screen. */
export function setGuardQuestionOpen(open: boolean): void {
  if (guardQuestion === open) return;
  guardQuestion = open;
  emit();
}

export function guardQuestionOpen(): boolean {
  return guardQuestion;
}

export type RecoveryOutcome = { ok: true } | { ok: false; error: string };

/**
 * "Discard recovery copy": main drops the copy it kept from before an interrupted save. Only after main
 * confirmed does the banner go; nothing else clears it.
 */
export async function dismissFileRecovery(id: string): Promise<RecoveryOutcome> {
  const s = visible(sessions.get(id));
  if (!s) return { ok: false, error: 'not-open' };
  const res = await dismissExternalFileRecovery(id);
  const current = sessions.get(id);
  if (!res.ok) {
    // Main says a later save also did not finish: the banner says so too.
    if (res.error === 'damaged-since' && current) patch(id, { file: { ...current.file, damagedSince: true } });
    return res;
  }
  if (current) patch(id, { file: { ...current.file, interruptedSave: false, damagedSince: false } });
  return { ok: true };
}

/** A sign-out is under way: file pages stay quiet until the shell goes (or the sign-out fails). */
export function signOutInProgress(): boolean {
  return signOutHold;
}

/** File mode said yes to a sign-out; the sessions end only once the account is signed out. */
export function holdForSignOut(): void {
  if (signOutHold) return;
  signOutHold = true;
  emit();
}

/** The signed-in shell mounted (sign-in, unlock), or the sign-out failed: pages handle ended files again. */
export function clearSignOutHold(): void {
  if (!signOutHold) return;
  signOutHold = false;
  // Pages waiting on it re-run their handling of an ended file.
  emit();
}

/** The leave question's "Open Backups": the file page opens its Backups once it shows `id`. */
export function requestOpenBackups(id: string): void {
  backupsRequest = id;
  emit();
}

/** The page showing `id` takes the request (true once). */
export function takeOpenBackupsRequest(id: string): boolean {
  if (backupsRequest !== id) return false;
  backupsRequest = null;
  return true;
}

export function __resetFileSessionsForTests(accountId: string | null = null): void {
  sessions.clear();
  reloadsInFlight.clear();
  savesInFlight.clear();
  loadsInFlight.clear();
  actionsInFlight.clear();
  endedIds.clear();
  releaseWhenClean.clear();
  shownId = null;
  waiting = [];
  lastNonFilePath = null;
  guardQuestion = false;
  signOutHold = false;
  backupsRequest = null;
  listeners.clear();
  version = 0;
  activeAccountId = accountId;
}
