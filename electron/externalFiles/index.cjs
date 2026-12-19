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
 * Recent files: memory only this phase (cleared on quit). Nothing in the workspace changes.
 */

const crypto = require('crypto');
const path = require('path');

const { isFileModeExtension, extensionOf, inspectBytes, FILE_MODE_EXTENSIONS } = require('./codec.cjs');
const { readExternalFile, encodeForSave, saveOverExistingFile, saveAsFile } = require('./fileOps.cjs');

const MAX_QUEUED_PATHS = 20;
const MAX_RECENT = 10;
const MAX_PATH_LENGTH = 4096;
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
 * }} FileRecord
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

  /** The main window's document went away (closed, reloaded, crashed): its unsaved state went with it. */
  function onMainRendererReset() {
    dirty = null;
    listening = false;
    endCheck(false);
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
      title: 'Open file',
      properties: /** @type {Array<'openFile'>} */ (['openFile']),
      filters: [{ name: 'Markdown and text', extensions: [...FILE_MODE_EXTENSIONS] }],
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
    };
  }

  /** @param {FileRecord} rec */
  function backupFn(rec, kind = /** @type {'original' | 'recovered'} */ ('original')) {
    return (/** @type {string} */ realPath, /** @type {Buffer} */ bytes) => deps.backups.writeBackup(rec.accountId, realPath, bytes, kind);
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
    const result = saveOverExistingFile({
      fs,
      realPath,
      expectedHash: rec.hash,
      bytes: encoded.bytes,
      backup: (current) => backupFn(rec)(realPath, current),
      randomSuffix: deps.randomSuffix,
    });
    if (!result.ok) return result;
    rec.hash = result.hash;
    return { ok: true, hash: result.hash, method: result.method, backupId: result.backupId };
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
        title: 'Save as a new file',
        defaultPath: path.join(path.dirname(base), `${stem} (copy).${ext}`),
        filters: [{ name: 'Markdown and text', extensions: [...FILE_MODE_EXTENSIONS] }],
      };
      const pick = win && !win.isDestroyed() ? await deps.dialog.showSaveDialog(win, options) : await deps.dialog.showSaveDialog(options);
      if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
      // Re-check after the dialog: the app may have locked, or the account changed, meanwhile.
      if (!contentOpen() || rec.accountId !== deps.currentAccount()) return { ok: false, error: 'locked' };
      const saved = saveAsFile({
        fs,
        targetPath: pick.filePath,
        bytes: encoded.bytes,
        backup: (realPath, current) => backupFn(rec)(realPath, current),
        randomSuffix: deps.randomSuffix,
      });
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
    const backup = deps.backups.readBackup(rec.accountId, rec.realPath, p.backupId);
    if (!backup.ok) return backup;
    const base = rec.realPath;
    const ext = extensionOf(base) || 'md';
    const stem = path.basename(base, path.extname(base));
    const win = deps.getMainWindow();
    const options = {
      title: 'Save backup as a new file',
      defaultPath: path.join(path.dirname(base), `${stem} (backup).${ext}`),
      filters: [{ name: 'Markdown and text', extensions: [...FILE_MODE_EXTENSIONS] }],
    };
    const pick = win && !win.isDestroyed() ? await deps.dialog.showSaveDialog(win, options) : await deps.dialog.showSaveDialog(options);
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
    if (!contentOpen() || rec.accountId !== deps.currentAccount()) return { ok: false, error: 'locked' };
    const saved = saveAsFile({
      fs,
      targetPath: pick.filePath,
      bytes: backup.bytes,
      backup: (realPath, current) => backupFn(rec)(realPath, current),
      randomSuffix: deps.randomSuffix,
    });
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
      return openFromDialog();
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
      const backups = deps.backups
        .listBackups(r.rec.accountId, r.rec.realPath)
        .map((b) => ({ backupId: b.backupId, createdAt: b.createdAt, kind: b.kind }));
      return { ok: true, backups };
    });
    ipcMain.handle('externalFile:readBackup', (event, payload) => {
      const r = resolve(event.sender, payload);
      if ('error' in r) return r.error;
      if (!r.rec.realPath) return { ok: false, error: 'not-found' };
      const b = deps.backups.readBackup(r.rec.accountId, r.rec.realPath, r.p.backupId);
      if (!b.ok) return b;
      // Text for viewing or copying; it is decoded the way the file is, without the BOM.
      return { ok: true, backupId: b.entry.backupId, createdAt: b.entry.createdAt, kind: b.entry.kind, text: inspectBytes(b.bytes).text };
    });
    ipcMain.handle('externalFile:saveBackupAs', (event, payload) => handleSaveBackupAs(event.sender, payload));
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
    /** For tests. */
    queuedCount: () => queuedPaths.length,
  };
}

module.exports = { createExternalFilesController, filePathsFromArgv, isAcceptablePath };
