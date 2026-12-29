'use strict';

/**
 * File mode, main process side: .md / .markdown / .txt files opened from Finder (`open-file`), from the
 * command line of a second instance (`second-instance`, Windows / Linux parity) or from File > Open File…
 * (native dialog), viewed and edited in place in the main window, or imported as a new note.
 *
 * Provenance: a path enters only through those three doors. Main keeps id -> path and gives the renderer an
 * opaque id; no IPC here takes a path from the renderer.
 *
 * Lock: while the lock gate does not allow content (locked, signed out, before boot), opened paths wait in
 * memory and nothing is read; once it opens they are registered and the renderer is nudged
 * (`externalFile:pending`), and it takes them with `externalFile:takePending`.
 *
 * Writes go through fileOps.cjs (hash check, backup first, temp + fsync + rename, read back).
 *
 * Quit and window close: while the main renderer listens (`externalFile:quit-listening`), main asks it first
 * with `externalFile:quit-check` { requestId, reason: 'quit' | 'close' }; it answers `externalFile:quit-answer`
 * { requestId, proceed } after Save / Don't save / Cancel (immediately "proceed" when nothing is unsaved).
 * - quit: `holdQuit()` runs in `before-quit` after the quick capture check and before the main window flush;
 *   proceed resumes the quit through the normal path (`onQuitResume`), anything else cancels it.
 * - close: `guardWindowClose(win)` holds a close that would destroy the main window (not one the background
 *   mode turned into a hide), and closes it on proceed.
 * The renderer may also report a yes/no "has unsaved text" (`externalFile:dirty-state`); once it has, main
 * asks only when that is yes. When the renderer shows the dialog it says so (`externalFile:quit-shown`
 * { requestId }); from then on main waits for the user's answer with no time limit. A check not shown within
 * SHOW_TIMEOUT_MS is treated as "stay" (the quit or close is cancelled, nothing is lost), never as "proceed";
 * main then sends `externalFile:quit-cancelled` { requestId } so the renderer takes its dialog down without
 * changing anything. A renderer that goes away while asked (crash, reload, window destroyed) also means
 * "stay". Each check carries `locked` (content not allowed now): the renderer cannot save then and offers
 * Don't save / Cancel only.
 *
 * Recent files: memory only (cleared on close, sign-out and quit). Nothing in the workspace changes.
 *
 * Fully temporary (owner decision 2026-12-20): nothing about a file stays once it is closed. `externalFile:close`
 * forgets the record and deletes the file's backups; sign-out or another account signing in
 * (`onAccountChanged`) does the same for that account's files, and quit (`onQuit`) for all. A main window
 * that closes ends its page's files with their backups; a reload or a crash ends them but leaves the backups
 * for those moments. Every save writes a marker into the file's backup folder before the file is touched;
 * that save removes it only when the file was not touched or reads back as the old or the new bytes
 * (`settleWrites`). A marker found when a file is read sets `interruptedSave`, and only the user's discard
 * (`externalFile:dismissRecovery`) removes it. A folder with a marker is never deleted (backups.cjs).
 */

const crypto = require('crypto');
const path = require('path');
const { t } = require('../i18n/index.cjs');

const { isFileModeExtension, extensionOf, inspectBytes, FILE_MODE_EXTENSIONS, sha256Hex } = require('./codec.cjs');
const { readExternalFile, hashOnDisk, encodeForSave, saveOverExistingFile, saveAsFile } = require('./fileOps.cjs');

const MAX_QUEUED_PATHS = 20;
const MAX_RECENT = 10;
const MAX_PATH_LENGTH = 4096;
const MAX_ID_LENGTH = 200;
/** How long a renderer has to show the question; after it is shown there is no limit. */
const SHOW_TIMEOUT_MS = 30_000;

/**
 * @typedef {import('./fileOps.cjs').FileFormat} FileFormat
 * @typedef {{
 *   id: string;
 *   accountId: string;
 *   openedPath: string;
 *   openedKey: string;
 *   realPath: string | null;
 *   name: string;
 *   hash: string | null;
 *   format: FileFormat | null;
 *   readOnlyReason: string | null;
 *   backupPaths: Set<string>;
 *   taken: boolean;
 *   interrupted: boolean;
 * }} FileRecord
 * backupPaths: every real path this record wrote a backup for (the file itself, a save-as target, a backup
 *   saved over an existing file), so a close removes all of them.
 * taken: the main window's current page has the id (took it, or used it). A page that goes away ends only
 *   taken files; a file still waiting to be taken belongs to no page and stays for the next one.
 * interrupted: the file's backup folder holds a write marker (an earlier save may have left the file damaged).
 *   Read from disk for the record's current real path at every read, so it follows a Save as to another
 *   file; for a marker found at the start of a save only the user's discard (`externalFile:dismissRecovery`)
 *   removes it.
 * @typedef {{ realPath: string; oldHash: string; markerExisted: boolean; damageExisted: boolean }} PendingWrite
 */

/**
 * A path from Finder, argv or a dialog that file mode may open: absolute, no NUL, an allowed extension.
 * Existence and type are checked when it is read.
 * @param {unknown} p
 * @returns {p is string}
 */
function isAcceptablePath(p) {
  return (
    typeof p === 'string' &&
    p.length > 0 &&
    p.length <= MAX_PATH_LENGTH &&
    !p.includes('\u0000') &&
    path.isAbsolute(p) &&
    isFileModeExtension(p)
  );
}

/**
 * Files named on a command line (a second instance's `commandLine`, or this process's argv). Skips the
 * executable, flags (`-x`, `--x=y`), URLs and anything that is not an existing regular file with an allowed
 * extension. Only stat is used; no file content is read.
 * @param {unknown} argv
 * @param {{ statSync: (p: string) => import('fs').Stats }} fs
 * @returns {string[]}
 */
function filePathsFromArgv(argv, fs) {
  if (!Array.isArray(argv)) return [];
  /** @type {string[]} */
  const out = [];
  for (const arg of argv.slice(1)) {
    if (typeof arg !== 'string' || arg.startsWith('-') || /^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) continue;
    if (!isAcceptablePath(arg)) continue;
    try {
      if (!fs.statSync(arg).isFile()) continue;
    } catch {
      continue;
    }
    if (!out.includes(arg)) out.push(arg);
  }
  return out;
}

/** @param {string} realPath */
function dirLabelOf(realPath) {
  const dir = path.dirname(realPath);
  return path.basename(dir) || dir;
}

/**
 * @param {{
 *   fs: typeof import('fs');
 *   gate: { contentAllowed: () => boolean };
 *   currentAccount: () => string | null;
 *   backups: ReturnType<typeof import('./backups.cjs').createBackupStore>;
 *   dialog: Pick<import('electron').Dialog, 'showOpenDialog' | 'showSaveDialog'>;
 *   shell: Pick<import('electron').Shell, 'showItemInFolder'>;
 *   getMainWindow: () => import('electron').BrowserWindow | null;
 *   isMainWindowSender: (sender: unknown) => boolean;
 *   showMainWindow: () => void;
 *   importBlocked: () => { ok: false; reason: string; error: string } | null;
 *   onQuitResume: () => void;
 *   onQuitCancelled: () => void;
 *   newId?: () => string;
 *   randomSuffix?: () => string;
 * }} deps importBlocked: the enterprise policy answer for importing as a note (null = allowed).
 */
function createExternalFilesController(deps) {
  const fs = deps.fs;
  const newId = deps.newId ?? (() => crypto.randomUUID());

  /** Paths that arrived while content was not allowed (or before the app was ready). Memory only. */
  /** @type {string[]} */
  const queuedPaths = [];
  /** @type {Map<string, FileRecord>} */
  const records = new Map();
  /** Ids registered and not yet taken by the renderer. */
  /** @type {string[]} */
  const pending = [];
  /** Most recent first. */
  /** @type {string[]} */
  const recent = [];
  let ready = false;
  /** null until the renderer reports; then its last yes/no. */
  /** @type {boolean | null} */
  let dirty = null;
  /** Live `onExternalFileQuitCheck` subscriptions in the main renderer (reported by the preload). */
  let listening = false;
  /**
   * The open question. `timer` runs until the renderer shows it (then null); `stopWatching` removes the
   * listeners that end it when the renderer goes away.
   * @type {{
   *   requestId: string;
   *   reason: 'quit' | 'close';
   *   onAnswer: (proceed: boolean) => void;
   *   timer: ReturnType<typeof setTimeout> | null;
   *   stopWatching: () => void;
   * } | null}
   */
  let check = null;
  /**
   * A close the renderer allowed: single use, consumed by the next close attempt of that window whether that
   * close goes through or something else blocks it, so later closes are asked again.
   * @type {WeakSet<object>}
   */
  const closeAllowed = new WeakSet();

  function mainContents() {
    const win = deps.getMainWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return null;
    return win.webContents;
  }

  function nudgeRenderer() {
    const wc = mainContents();
    if (!wc) return;
    const deliver = () => {
      if (!wc.isDestroyed()) wc.send('externalFile:pending');
    };
    if (wc.isLoading()) wc.once('did-finish-load', deliver);
    else deliver();
  }

  function contentOpen() {
    return ready && deps.gate.contentAllowed() && !!deps.currentAccount();
  }

  /** @param {string} id */
  function touchRecent(id) {
    const at = recent.indexOf(id);
    if (at >= 0) recent.splice(at, 1);
    recent.unshift(id);
    if (recent.length > MAX_RECENT) recent.length = MAX_RECENT;
  }

  /**
   * Registers a path for the signed-in account (same file again = same id) and queues it for the renderer.
   * @param {string} openedPath
   * @returns {FileRecord | null}
   */
  function register(openedPath) {
    const accountId = deps.currentAccount();
    if (!accountId) return null;
    let resolved = openedPath;
    try {
      resolved = fs.realpathSync(openedPath);
    } catch {
      /* read reports it */
    }
    for (const rec of records.values()) {
      if (rec.accountId !== accountId) continue;
      if (rec.openedKey === resolved || rec.realPath === resolved) {
        if (!pending.includes(rec.id)) pending.push(rec.id);
        touchRecent(rec.id);
        return rec;
      }
    }
    /** @type {FileRecord} */
    const rec = {
      id: newId(),
      accountId,
      openedPath,
      openedKey: resolved,
      realPath: null,
      name: path.basename(openedPath),
      hash: null,
      format: null,
      readOnlyReason: null,
      backupPaths: new Set(),
      taken: false,
      interrupted: false,
    };
    records.set(rec.id, rec);
    pending.push(rec.id);
    touchRecent(rec.id);
    return rec;
  }

  /** A path from Finder / argv. Queued while locked; otherwise registered and the main window comes forward. */
  function openPath(p) {
    if (!isAcceptablePath(p)) return;
    if (!contentOpen()) {
      if (!queuedPaths.includes(p) && queuedPaths.length < MAX_QUEUED_PATHS) queuedPaths.push(p);
      if (ready) deps.showMainWindow();
      return;
    }
    if (register(p)) nudgeRenderer();
    deps.showMainWindow();
  }

  function flushQueue() {
    if (!contentOpen() || queuedPaths.length === 0) return;
    const paths = queuedPaths.splice(0, queuedPaths.length);
    let any = false;
    for (const p of paths) if (register(p)) any = true;
    if (any) {
      nudgeRenderer();
      deps.showMainWindow();
    }
  }

  /** `app.whenReady()` ran: paths that came with the launch can be handled once the gate opens. */
  function markReady() {
    ready = true;
    if (queuedPaths.length > 0 && !contentOpen()) deps.showMainWindow();
    flushQueue();
  }

  /** Lock gate listener. */
  function onGateChange() {
    flushQueue();
  }

  /**
   * The main window's document went away: its unsaved state went with it.
   * @param {'closed' | 'navigated' | 'crashed'} [reason] only 'closed' deletes backups
   */
  function onMainRendererReset(reason) {
    dirty = null;
    listening = false;
    endCheck(false);
    endRendererFiles(reason === 'closed');
  }

  /**
   * The main window's page went away: a file is open only while its page shows it, so every file that page
   * held ends. A window really closed also deletes their backups (a folder with a write marker stays). A
   * reload or a crash does not: a 'recovered' copy may hold text the user typed and nothing asked them, so
   * those backups go at the file's next close, sign-out, quit or the start-up sweep. Files not yet taken stay
   * pending for the next page; one opened again from Finder before it was taken comes back as a new pending
   * file.
   * @param {boolean} deleteBackups
   */
  function endRendererFiles(deleteBackups) {
    const ended = [...records.values()].filter((rec) => rec.taken);
    if (ended.length === 0) return;
    /** @type {string[]} */
    const reopen = [];
    for (const rec of ended) {
      if (pending.includes(rec.id)) reopen.push(rec.openedPath);
      forgetRecord(rec);
    }
    if (deleteBackups) for (const rec of ended) removeBackupsOf(rec);
    reopenPaths(reopen);
  }

  /**
   * Files the user opened again (Finder) while their old session was ending: they come back as new pending
   * files, or wait in the queue while content is not allowed.
   * @param {string[]} paths
   */
  function reopenPaths(paths) {
    let any = false;
    for (const p of paths) {
      if (contentOpen()) {
        if (register(p)) any = true;
      } else if (!queuedPaths.includes(p) && queuedPaths.length < MAX_QUEUED_PATHS) {
        queuedPaths.push(p);
      }
    }
    if (any) nudgeRenderer();
  }

  /** @param {boolean} proceed */
  function endCheck(proceed) {
    if (!check) return;
    const current = check;
    check = null;
    if (current.timer) clearTimeout(current.timer);
    current.stopWatching();
    current.onAnswer(proceed);
  }

  /** Whether main should ask the renderer before a quit or a close. */
  function shouldAsk() {
    if (!listening || dirty === false) return false;
    const wc = mainContents();
    return !!wc && !wc.isCrashed();
  }

  /**
   * @param {'quit' | 'close'} reason @param {(proceed: boolean) => void} onAnswer
   * @returns {boolean} whether the question was sent
   */
  function ask(reason, onAnswer) {
    const wc = mainContents();
    if (!wc) return false;
    const requestId = newId();
    // Only for a renderer that never shows the question: once shown (`quit-shown`) this timer is cleared.
    const timer = setTimeout(() => {
      if (check && check.requestId === requestId) {
        console.warn('[cadence] file mode: the unsaved-changes check was not shown; staying open');
        endCheck(false);
        // The question is no longer open: the renderer takes its dialog down and changes nothing.
        const live = mainContents();
        if (live) {
          try {
            live.send('externalFile:quit-cancelled', { requestId });
          } catch {
            /* the window is going away */
          }
        }
      }
    }, SHOW_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();
    // With no time limit after the question is shown, a renderer that dies must still end it as "stay"
    // (a reload or a closed window also end it through onMainRendererReset).
    const onGone = () => {
      if (check && check.requestId === requestId) endCheck(false);
    };
    wc.once('render-process-gone', onGone);
    wc.once('destroyed', onGone);
    const stopWatching = () => {
      wc.removeListener('render-process-gone', onGone);
      wc.removeListener('destroyed', onGone);
    };
    check = { requestId, reason, onAnswer, timer, stopWatching };
    deps.showMainWindow();
    try {
      // `locked`: the renderer cannot save now (main refuses while content is not allowed), so it offers
      // only Don't save / Cancel and says to unlock first.
      wc.send('externalFile:quit-check', { requestId, reason, locked: !deps.gate.contentAllowed() });
    } catch {
      check = null;
      clearTimeout(timer);
      stopWatching();
      return false;
    }
    return true;
  }

  /** File > Open File… (⌘O). The path comes only from the native dialog. */
  async function openFromDialog() {
    if (!contentOpen()) {
      deps.showMainWindow();
      return { ok: false, error: 'locked' };
    }
    // The dialog is a sheet on the main window: bring it forward first (it may be hidden in the menu bar).
    deps.showMainWindow();
    const win = deps.getMainWindow();
    const options = {
      title: t('Open file'),
      properties: /** @type {Array<'openFile'>} */ (['openFile']),
      filters: [{ name: t('Markdown and text'), extensions: [...FILE_MODE_EXTENSIONS] }],
    };
    const pick = win && !win.isDestroyed() ? await deps.dialog.showOpenDialog(win, options) : await deps.dialog.showOpenDialog(options);
    if (pick.canceled || !pick.filePaths?.[0]) return { ok: false, canceled: true };
    const chosen = pick.filePaths[0];
    if (!isAcceptablePath(chosen)) return { ok: false, error: 'unsupported-type' };
    // The gate may have closed while the dialog was up.
    if (!contentOpen()) {
      openPath(chosen);
      return { ok: false, error: 'locked' };
    }
    const rec = register(chosen);
    if (!rec) return { ok: false, error: 'locked' };
    // The opener gets the id directly; it is no longer pending for anyone else.
    const at = pending.indexOf(rec.id);
    if (at >= 0) pending.splice(at, 1);
    return { ok: true, id: rec.id, name: rec.name, dirLabel: dirLabelOf(rec.realPath ?? rec.openedPath) };
  }

  /** The menu item: the dialog result reaches the renderer as a pending file. */
  async function openFromMenu() {
    const r = await openFromDialog();
    if (r.ok) {
      pending.push(r.id);
      nudgeRenderer();
      deps.showMainWindow();
    }
    return r;
  }

  /**
   * The record behind an id, for the main window's renderer while content is allowed and for the account
   * that opened it.
   * @param {unknown} sender @param {unknown} payload
   * @returns {{ rec: FileRecord; p: Record<string, unknown> } | { error: { ok: false; error: string } }}
   */
  function resolve(sender, payload) {
    if (!deps.isMainWindowSender(sender)) return { error: { ok: false, error: 'invalid' } };
    if (!contentOpen()) return { error: { ok: false, error: 'locked' } };
    if (!payload || typeof payload !== 'object') return { error: { ok: false, error: 'invalid' } };
    const p = /** @type {Record<string, unknown>} */ (payload);
    const rec = typeof p.id === 'string' ? records.get(p.id) : undefined;
    if (!rec || rec.accountId !== deps.currentAccount()) return { error: { ok: false, error: 'unknown-file' } };
    rec.taken = true;
    return { rec, p };
  }

  /** Reads the file now and makes the record follow what is on disk. @param {FileRecord} rec */
  function readAndRemember(rec) {
    const r = readExternalFile(fs, rec.openedPath);
    if (!r.ok) return r;
    rec.realPath = r.realPath;
    rec.hash = r.hash;
    rec.format = { encoding: r.inspection.encoding, bom: r.inspection.bom, eol: r.inspection.eol };
    rec.readOnlyReason = r.readOnlyReason;
    // Its folder belongs to this record from now on: after a Save as to another file, Backups still lists
    // what is kept for this one (typed text, a pre-damage copy) and close still applies the rules to it.
    rec.backupPaths.add(r.realPath);
    // From disk for the path the record now points at (after a Save as it is the new file; the old file's
    // marked folder stays on disk and shows again when that file is reopened).
    rec.interrupted = deps.backups.hasWriteMarker(rec.accountId, r.realPath);
    return { ok: /** @type {const} */ (true), file: viewOf(rec, r) };
  }

  /**
   * What the renderer gets: no path, only names.
   * @param {FileRecord} rec @param {Extract<ReturnType<typeof readExternalFile>, { ok: true }>} r
   */
  function viewOf(rec, r) {
    const ext = extensionOf(rec.name);
    return {
      id: rec.id,
      name: rec.name,
      dirLabel: dirLabelOf(r.realPath),
      ext,
      kind: ext === 'txt' ? 'text' : 'markdown',
      text: r.inspection.text,
      encoding: r.inspection.encoding,
      bom: r.inspection.bom,
      eol: r.inspection.eol,
      readOnly: r.readOnlyReason !== null,
      readOnlyReason: r.readOnlyReason,
      hash: r.hash,
      size: r.stat.size,
      symlinkTarget: r.isSymlink ? { name: path.basename(r.realPath), dirLabel: dirLabelOf(r.realPath) } : null,
      interruptedSave: rec.interrupted,
      damagedSince: deps.backups.hasDamageMark(rec.accountId, r.realPath),
    };
  }

  /**
   * The safe writer's backup step: the backup, then the write marker (B1: without both nothing is written).
   * Each write it lets through is noted in `writes` for `settleWrites`.
   * @param {FileRecord} rec @param {PendingWrite[]} writes
   */
  function guardedBackup(rec, writes) {
    return (/** @type {string} */ realPath, /** @type {Buffer} */ current) => {
      rec.backupPaths.add(realPath);
      const b = deps.backups.writeBackup(rec.accountId, realPath, current, 'original');
      if (!b.ok) return b;
      const marker = deps.backups.beginWrite(rec.accountId, realPath);
      if (!marker.ok) return { ok: /** @type {const} */ (false), error: marker.error };
      writes.push({ realPath, oldHash: sha256Hex(current), markerExisted: marker.existed, damageExisted: marker.damageExisted });
      return b;
    };
  }

  /**
   * After the safe writer returned, whatever it returned. A marker found when the save started (an earlier
   * failure or crash) is never removed here: only the user's discard does that, because a later good save
   * would otherwise let the next close delete the only copy from before the damage. A marker this save
   * created goes when the writer says the file was not touched, or when the file now reads as the bytes we
   * meant to write or the bytes it held before. Anything else keeps the backup (when in doubt, it stays).
   * @param {FileRecord} rec @param {PendingWrite[]} writes @param {string} newHash
   * @param {boolean | undefined} touched the writer's `touched`; undefined (unknown, or it threw) counts as touched
   */
  function settleWrites(rec, writes, newHash, touched) {
    for (const w of writes) {
      if (w.markerExisted) {
        // The marker stays (only the user's discard removes it). beginWrite set the damage mark too: it goes
        // when the file verifies as the new bytes, or, when this save set it, when the file was not touched
        // or still holds the bytes from before this save.
        let clear = touched === false && !w.damageExisted;
        if (!clear) {
          const onDisk = hashOnDisk(fs, w.realPath);
          clear = onDisk !== null && (onDisk === newHash || (!w.damageExisted && onDisk === w.oldHash));
        }
        if (clear) deps.backups.endDamage(rec.accountId, w.realPath);
        continue;
      }
      let whole = touched === false;
      if (!whole) {
        const onDisk = hashOnDisk(fs, w.realPath);
        whole = onDisk !== null && (onDisk === newHash || onDisk === w.oldHash);
      }
      if (whole) deps.backups.endWrite(rec.accountId, w.realPath);
      else console.warn('[cadence] file mode: a save did not end in a verified state; its backup is kept');
    }
  }

  /**
   * Runs one safe write with guarded backups and settles its markers even if it throws.
   * @template T
   * @param {FileRecord} rec @param {Buffer} bytes
   * @param {(backup: (realPath: string, current: Buffer) => ReturnType<ReturnType<typeof guardedBackup>>) => T} run
   * @returns {T}
   */
  function writeGuarded(rec, bytes, run) {
    /** @type {PendingWrite[]} */
    const writes = [];
    /** @type {boolean | undefined} */
    let touched;
    try {
      const result = run(guardedBackup(rec, writes));
      const t = result && typeof result === 'object' ? /** @type {{ touched?: unknown }} */ (result).touched : undefined;
      touched = typeof t === 'boolean' ? t : undefined;
      return result;
    } finally {
      settleWrites(rec, writes, sha256Hex(bytes), touched);
    }
  }

  /** A record that was closed (or its account ended) while a dialog was up is not written for. @param {FileRecord} rec */
  function isLive(rec) {
    return records.get(rec.id) === rec;
  }

  /** The record's backup folders, current file first. @param {FileRecord} rec @returns {string[]} */
  function backupFoldersOf(rec) {
    const paths = rec.realPath ? [rec.realPath] : [];
    for (const p of rec.backupPaths) if (!paths.includes(p)) paths.push(p);
    return paths;
  }

  /**
   * Every backup of the record's folders, newest first (names are unique; a duplicate is listed once).
   * @param {FileRecord} rec
   */
  function listRecordBackups(rec) {
    /** @type {Map<string, ReturnType<typeof deps.backups.listBackups>[number]>} */
    const byId = new Map();
    for (const p of backupFoldersOf(rec)) {
      for (const b of deps.backups.listBackups(rec.accountId, p)) if (!byId.has(b.backupId)) byId.set(b.backupId, b);
    }
    return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || (a.backupId < b.backupId ? 1 : -1));
  }

  /**
   * One backup from any of the record's folders. The store checks the id against its own name pattern in
   * each folder; only 'not-found' moves on to the next folder.
   * @param {FileRecord} rec @param {unknown} backupId
   */
  function readRecordBackup(rec, backupId) {
    /** @type {ReturnType<typeof deps.backups.readBackup>} */
    let last = { ok: false, error: 'not-found' };
    for (const p of backupFoldersOf(rec)) {
      last = deps.backups.readBackup(rec.accountId, p, backupId);
      if (last.ok || last.error !== 'not-found') return last;
    }
    return last;
  }

  /** @param {FileRecord} rec */
  function forgetRecord(rec) {
    records.delete(rec.id);
    for (const list of [pending, recent]) {
      const at = list.indexOf(rec.id);
      if (at >= 0) list.splice(at, 1);
    }
  }

  /**
   * Deletes the backups of a forgotten record (rule 3 is applied by the store), except folders another open
   * file of the same account still uses.
   * @param {FileRecord} rec
   */
  function removeBackupsOf(rec) {
    /** @type {Set<string>} */
    const inUse = new Set();
    for (const other of records.values()) {
      if (other.accountId !== rec.accountId) continue;
      if (other.realPath) inUse.add(other.realPath);
      for (const p of other.backupPaths) inUse.add(p);
    }
    const paths = new Set(rec.backupPaths);
    if (rec.realPath) paths.add(rec.realPath);
    for (const p of paths) if (!inUse.has(p)) deps.backups.removeFileBackups(rec.accountId, p);
  }

  /**
   * `externalFile:close`: the renderer ended the file's session. Not refused while locked: it reveals nothing
   * and only removes Cadence's own copies.
   * @param {unknown} sender @param {unknown} payload
   */
  function handleClose(sender, payload) {
    if (!deps.isMainWindowSender(sender)) return { ok: false, error: 'invalid' };
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'invalid' };
    const id = /** @type {Record<string, unknown>} */ (payload).id;
    if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LENGTH) return { ok: false, error: 'invalid' };
    const rec = records.get(id);
    if (!rec) return { ok: true };
    if (rec.accountId !== deps.currentAccount()) return { ok: false, error: 'unknown-file' };
    // Opened again from Finder before this close arrived: that open must not be swallowed.
    const reopened = pending.includes(rec.id);
    forgetRecord(rec);
    removeBackupsOf(rec);
    if (reopened) reopenPaths([rec.openedPath]);
    return { ok: true };
  }

  /**
   * `externalFile:dismissRecovery`: the user discards the recovery of an interrupted save. Removes the marker
   * of the file's backup folder; the backups then follow the normal rules (they go when the file closes).
   * Never deletes a backup itself.
   * @param {unknown} sender @param {unknown} payload
   */
  function handleDismissRecovery(sender, payload) {
    const r = resolve(sender, payload);
    if ('error' in r) return r.error;
    const { rec } = r;
    if (!rec.realPath) return { ok: false, error: 'not-read' };
    // A save made since the marker may have damaged the file again: the copy taken just before it must stay
    // until a save verifies.
    if (deps.backups.hasDamageMark(rec.accountId, rec.realPath)) return { ok: false, error: 'damaged-since' };
    if (!deps.backups.endWrite(rec.accountId, rec.realPath)) return { ok: false, error: 'dismiss-failed' };
    rec.interrupted = false;
    return { ok: true };
  }

  /**
   * A session was written or cleared: every file of another account ends, and every other account's backup
   * folder is swept (markers kept). `current` null: signed out.
   * @param {string | null} current
   */
  function onAccountChanged(current) {
    for (const rec of [...records.values()]) if (rec.accountId !== current) forgetRecord(rec);
    // Every other account's folder, not only those with records here: a reload or a crash forgets records
    // and leaves their backups for this moment.
    deps.backups.sweepAll(current);
  }

  /** The quit went ahead (`will-quit`): every file ends and every backup without a marker goes. */
  function onQuit() {
    for (const rec of [...records.values()]) forgetRecord(rec);
    // Only a process that got as far as markReady (the primary instance) sweeps: a quit before that has
    // opened nothing, and must never touch the copies of an instance that is running.
    if (ready) deps.backups.sweepAll();
  }

  /** @param {unknown} sender @param {unknown} payload */
  function handleSave(sender, payload) {
    const r = resolve(sender, payload);
    if ('error' in r) return r.error;
    const { rec, p } = r;
    if (!rec.realPath || !rec.hash || !rec.format) return { ok: false, error: 'not-read' };
    if (rec.readOnlyReason) return { ok: false, error: 'read-only', readOnlyReason: rec.readOnlyReason };
    // The editor must have started from the bytes main last read or wrote.
    if (p.baseHash !== rec.hash) return { ok: false, error: 'changed-on-disk' };
    const encoded = encodeForSave(p.text, rec.format);
    if (!encoded.ok) return encoded;
    const realPath = rec.realPath;
    const expectedHash = rec.hash;
    const result = writeGuarded(rec, encoded.bytes, (backup) =>
      saveOverExistingFile({
        fs,
        realPath,
        expectedHash,
        bytes: encoded.bytes,
        backup: (current) => backup(realPath, current),
        randomSuffix: deps.randomSuffix,
      }),
    );
    // What is on disk now, so the page can say why a discard is refused (or offer it).
    const recovery = {
      interruptedSave: deps.backups.hasWriteMarker(rec.accountId, realPath),
      damagedSince: deps.backups.hasDamageMark(rec.accountId, realPath),
    };
    rec.interrupted = recovery.interruptedSave;
    if (!result.ok) return { ...result, ...recovery };
    rec.hash = result.hash;
    return { ok: true, hash: result.hash, method: result.method, backupId: result.backupId, ...recovery };
  }

  /** @param {unknown} sender @param {unknown} payload */
  async function handleConflictChoice(sender, payload) {
    const r = resolve(sender, payload);
    if ('error' in r) return r.error;
    const { rec, p } = r;
    if (p.choice === 'disk-text') {
      const disk = readExternalFile(fs, rec.openedPath);
      if (!disk.ok) return disk;
      return { ok: true, diskText: disk.inspection.text, diskHash: disk.hash, readOnlyReason: disk.readOnlyReason };
    }
    if (p.choice === 'reload-from-disk') {
      // The editor's text, when sent, is kept as a "recovered" backup first; if that fails nothing changes.
      if (p.text !== undefined) {
        if (!rec.realPath || !rec.format) return { ok: false, error: 'not-read' };
        // A file shown view-only (mixed line endings) has no format to write; keep the text as UTF-8, LF.
        let encoded = encodeForSave(p.text, rec.format);
        if (!encoded.ok && encoded.error === 'read-only') encoded = encodeForSave(p.text, { encoding: 'utf8', bom: false, eol: 'lf' });
        if (!encoded.ok) return encoded;
        rec.backupPaths.add(rec.realPath);
        const kept = deps.backups.writeBackup(rec.accountId, rec.realPath, encoded.bytes, 'recovered');
        if (!kept.ok) return { ok: false, error: 'backup-failed' };
        const read = readAndRemember(rec);
        return read.ok ? { ...read, recoveredBackupId: kept.backupId } : read;
      }
      return readAndRemember(rec);
    }
    if (p.choice === 'save-as') {
      if (!rec.format) return { ok: false, error: 'not-read' };
      const encoded = encodeForSave(p.text, rec.format);
      if (!encoded.ok) return encoded;
      const base = rec.realPath ?? rec.openedPath;
      const ext = extensionOf(base) || 'md';
      const stem = path.basename(base, path.extname(base));
      const win = deps.getMainWindow();
      const options = {
        title: t('Save as a new file'),
        defaultPath: path.join(path.dirname(base), `${stem} (copy).${ext}`),
        filters: [{ name: t('Markdown and text'), extensions: [...FILE_MODE_EXTENSIONS] }],
      };
      const pick = win && !win.isDestroyed() ? await deps.dialog.showSaveDialog(win, options) : await deps.dialog.showSaveDialog(options);
      if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
      // Re-check after the dialog: the app may have locked, or the account changed, meanwhile.
      if (!contentOpen() || rec.accountId !== deps.currentAccount()) return { ok: false, error: 'locked' };
      if (!isLive(rec)) return { ok: false, error: 'unknown-file' };
      const targetPath = pick.filePath;
      const saved = writeGuarded(rec, encoded.bytes, (backup) =>
        saveAsFile({ fs, targetPath, bytes: encoded.bytes, backup, randomSuffix: deps.randomSuffix }),
      );
      if (!saved.ok) return saved;
      // The editor now edits the new file under the same id.
      rec.openedPath = pick.filePath;
      rec.openedKey = saved.realPath;
      rec.name = path.basename(pick.filePath);
      const read = readAndRemember(rec);
      return read.ok ? { ...read, method: saved.method, backupId: saved.backupId } : read;
    }
    return { ok: false, error: 'invalid' };
  }

  /**
   * Backups › "Save as new file…": writes the backup's bytes, exactly as they were on disk, to a new path the
   * user picks in the native save dialog, through the same safe writer as "Save mine as a new file…"
   * (exclusive create; an existing file the dialog confirmed is backed up first). The open file, its
   * session and its backups are not changed.
   * @param {unknown} sender @param {unknown} payload
   */
  async function handleSaveBackupAs(sender, payload) {
    const r = resolve(sender, payload);
    if ('error' in r) return r.error;
    const { rec, p } = r;
    if (!rec.realPath) return { ok: false, error: 'not-found' };
    const backup = readRecordBackup(rec, p.backupId);
    if (!backup.ok) return backup;
    const base = rec.realPath;
    const ext = extensionOf(base) || 'md';
    const stem = path.basename(base, path.extname(base));
    const win = deps.getMainWindow();
    const options = {
      title: t('Save backup as a new file'),
      defaultPath: path.join(path.dirname(base), `${stem} (backup).${ext}`),
      filters: [{ name: t('Markdown and text'), extensions: [...FILE_MODE_EXTENSIONS] }],
    };
    const pick = win && !win.isDestroyed() ? await deps.dialog.showSaveDialog(win, options) : await deps.dialog.showSaveDialog(options);
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
    if (!contentOpen() || rec.accountId !== deps.currentAccount()) return { ok: false, error: 'locked' };
    if (!isLive(rec)) return { ok: false, error: 'unknown-file' };
    const targetPath = pick.filePath;
    const saved = writeGuarded(rec, backup.bytes, (guarded) =>
      saveAsFile({ fs, targetPath, bytes: backup.bytes, backup: guarded, randomSuffix: deps.randomSuffix }),
    );
    if (!saved.ok) return saved;
    return { ok: true, name: path.basename(pick.filePath), method: saved.method };
  }

  /**
   * @param {import('electron').IpcMain} ipcMain
   */
  function registerIpc(ipcMain) {
    ipcMain.handle('externalFile:takePending', (event) => {
      if (!deps.isMainWindowSender(event.sender) || !contentOpen()) return { ok: true, files: [] };
      const account = deps.currentAccount();
      const files = [];
      for (let i = 0; i < pending.length; ) {
        const rec = records.get(pending[i]);
        if (rec && rec.accountId === account) {
          files.push({ id: rec.id, name: rec.name, dirLabel: dirLabelOf(rec.realPath ?? rec.openedPath) });
          rec.taken = true;
          pending.splice(i, 1);
        } else if (!rec) {
          pending.splice(i, 1);
        } else {
          i += 1;
        }
      }
      return { ok: true, files };
    });
    ipcMain.handle('externalFile:read', (event, payload) => {
      const r = resolve(event.sender, payload);
      if ('error' in r) return r.error;
      touchRecent(r.rec.id);
      return readAndRemember(r.rec);
    });
    ipcMain.handle('externalFile:save', (event, payload) => handleSave(event.sender, payload));
    ipcMain.handle('externalFile:conflict-choice', (event, payload) => handleConflictChoice(event.sender, payload));
    ipcMain.handle('externalFile:import', (event, payload) => {
      const r = resolve(event.sender, payload);
      if ('error' in r) return r.error;
      const blocked = deps.importBlocked();
      if (blocked) return blocked;
      // Read only; the file is never touched.
      const read = readExternalFile(fs, r.rec.openedPath);
      if (!read.ok) return read;
      return { ok: true, name: r.rec.name, ext: extensionOf(r.rec.name), text: read.inspection.text };
    });
    ipcMain.handle('externalFile:showInFolder', (event, payload) => {
      const r = resolve(event.sender, payload);
      if ('error' in r) return r.error;
      deps.shell.showItemInFolder(r.rec.realPath ?? r.rec.openedPath);
      return { ok: true };
    });
    ipcMain.handle('externalFile:openDialog', (event) => {
      if (!deps.isMainWindowSender(event.sender)) return { ok: false, error: 'invalid' };
      return openFromDialog().then((r) => {
        // The page got the id directly.
        const rec = r.ok ? records.get(r.id) : undefined;
        if (rec) rec.taken = true;
        return r;
      });
    });
    ipcMain.handle('externalFile:recent', (event) => {
      if (!deps.isMainWindowSender(event.sender) || !contentOpen()) return { ok: true, files: [] };
      const account = deps.currentAccount();
      const files = recent
        .map((id) => records.get(id))
        .filter((rec) => !!rec && rec.accountId === account)
        .map((rec) => ({ id: rec.id, name: rec.name, dirLabel: dirLabelOf(rec.realPath ?? rec.openedPath) }));
      return { ok: true, files };
    });
    ipcMain.handle('externalFile:listBackups', (event, payload) => {
      const r = resolve(event.sender, payload);
      if ('error' in r) return r.error;
      if (!r.rec.realPath) return { ok: true, backups: [] };
      const backups = listRecordBackups(r.rec).map((b) => ({ backupId: b.backupId, createdAt: b.createdAt, kind: b.kind }));
      return { ok: true, backups };
    });
    ipcMain.handle('externalFile:readBackup', (event, payload) => {
      const r = resolve(event.sender, payload);
      if ('error' in r) return r.error;
      if (!r.rec.realPath) return { ok: false, error: 'not-found' };
      const b = readRecordBackup(r.rec, r.p.backupId);
      if (!b.ok) return b;
      // Text for viewing or copying; it is decoded the way the file is, without the BOM.
      return { ok: true, backupId: b.entry.backupId, createdAt: b.entry.createdAt, kind: b.entry.kind, text: inspectBytes(b.bytes).text };
    });
    ipcMain.handle('externalFile:saveBackupAs', (event, payload) => handleSaveBackupAs(event.sender, payload));
    ipcMain.handle('externalFile:close', (event, payload) => handleClose(event.sender, payload));
    ipcMain.handle('externalFile:dismissRecovery', (event, payload) => handleDismissRecovery(event.sender, payload));
    // Yes/no only: whether a file-mode editor holds unsaved text.
    ipcMain.on('externalFile:dirty-state', (event, value) => {
      if (deps.isMainWindowSender(event.sender)) dirty = value === true;
    });
    ipcMain.on('externalFile:quit-listening', (event, value) => {
      if (deps.isMainWindowSender(event.sender)) listening = value === true;
    });
    // The renderer shows the question: from now on wait for the user, however long they take.
    ipcMain.on('externalFile:quit-shown', (event, payload) => {
      if (!deps.isMainWindowSender(event.sender) || !check || !payload || typeof payload !== 'object') return;
      const p = /** @type {Record<string, unknown>} */ (payload);
      if (p.requestId !== check.requestId || !check.timer) return;
      clearTimeout(check.timer);
      check.timer = null;
    });
    ipcMain.on('externalFile:quit-answer', (event, payload) => {
      if (!deps.isMainWindowSender(event.sender) || !check || !payload || typeof payload !== 'object') return;
      const p = /** @type {Record<string, unknown>} */ (payload);
      if (p.requestId !== check.requestId) return;
      endCheck(p.proceed === true);
    });
  }

  /**
   * `before-quit`, after the quick capture window's check and before the main window flush. Holds the quit
   * while a file-mode editor has unsaved text and the main window can answer.
   * @returns {boolean} true when held (the caller prevents the quit)
   */
  function holdQuit() {
    // A second Quit while the question is up: keep waiting for the same answer.
    if (check && check.reason === 'quit') {
      deps.showMainWindow();
      return true;
    }
    if (!shouldAsk()) return false;
    // A close question still open gives way to the quit question.
    if (check) endCheck(false);
    return ask('quit', (proceed) => {
      // `dirty` is left as the renderer reported it: only its own report may say "nothing unsaved".
      if (proceed) {
        deps.onQuitResume();
      } else {
        deps.onQuitCancelled();
      }
    });
  }

  /**
   * Before an exit that cannot be held in `before-quit` (an update install closes the windows first): asks the
   * renderer the same question and resolves with its answer. Resolves false while another question is open.
   * @returns {Promise<boolean>}
   */
  function confirmBeforeExit() {
    if (check) {
      deps.showMainWindow();
      return Promise.resolve(false);
    }
    if (!shouldAsk()) return Promise.resolve(true);
    return new Promise((resolve) => {
      if (!ask('quit', (proceed) => resolve(proceed))) resolve(false);
    });
  }

  /**
   * Asks before a close that would destroy the main window. Attach AFTER the background close handler: a close
   * it turned into a hide (`defaultPrevented`) keeps the renderer and needs no question.
   * @param {import('electron').BrowserWindow} win
   * @param {() => boolean} isQuitting a quit already asked in `before-quit`
   */
  function guardWindowClose(win, isQuitting) {
    win.on('close', (event) => {
      // Consumed by this attempt even when another handler blocks it, so the next close asks again.
      const allowed = closeAllowed.delete(win);
      if (event.defaultPrevented || isQuitting() || allowed) return;
      if (check) {
        event.preventDefault();
        deps.showMainWindow();
        return;
      }
      if (!shouldAsk()) return;
      if (!ask('close', (proceed) => {
        if (!proceed || win.isDestroyed()) return;
        closeAllowed.add(win);
        win.close();
      })) return;
      event.preventDefault();
    });
  }

  return {
    openPath,
    openFromMenu,
    markReady,
    onGateChange,
    onMainRendererReset,
    registerIpc,
    holdQuit,
    guardWindowClose,
    confirmBeforeExit,
    onAccountChanged,
    onQuit,
    /** For tests. */
    queuedCount: () => queuedPaths.length,
  };
}

module.exports = { createExternalFilesController, filePathsFromArgv, isAcceptablePath };
