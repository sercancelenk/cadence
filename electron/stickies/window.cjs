'use strict';

/**
 * Desktop sticky notes (macOS): one small frameless window per pinned note, showing the note read-only with
 * tickable task boxes (approved decisions Y1–Y7 in macos-yapiskan-notlar-tasarimi.md).
 *
 * Single writer: a sticky window never touches workspace data. Content comes from the main window's renderer
 * (`stickies:content`), only while the lock gate allows content; a tick goes back to that renderer through
 * the toggle relay (electron/stickies/relay.cjs), which applies it through the normal save path.
 *
 * Lock (Y3): when the gate closes, every sticky is told to drop its content and hidden, and the content cache
 * here is emptied. When it opens again, the stickies that were shown come back once the renderer sends their
 * content again.
 *
 * Placement (Y6) lives in userData/stickies.json (electron/stickies/prefs.cjs); nothing here changes notes.
 *
 * Quitting: while the quit closes the windows, no sticky is opened or shown again (the main window going away
 * changes the gate, which refreshes the stickies). One new window would keep the app running for good.
 *
 * Electron classes come in through `deps` so tests can drive this with fakes.
 */

const path = require('path');
const { t, pageLanguageQuery } = require('../i18n/index.cjs');

const { STICKIES_FILENAME, loadStickyPrefs, saveStickyPrefs, emptyEntries } = require('./prefs.cjs');
const {
  MAX_STICKIES,
  MIN_STICKY_WIDTH,
  MIN_STICKY_HEIGHT,
  DEFAULT_STICKY_COLOR,
  isStickyColor,
  readNoteIdPayload,
  validateContentPush,
  validateToggleRequest,
  validateToggleResult,
} = require('./validation.cjs');

const DEFAULT_WIDTH = 260;
const DEFAULT_HEIGHT = 240;
const EDGE_MARGIN = 24;
const CASCADE_STEP = 28;
/** First paint before the page draws its own colour (opaque window). */
const COLOR_BACKGROUNDS = Object.freeze({
  yellow: '#fff3a8',
  pink: '#ffd1e0',
  blue: '#cfe6ff',
  green: '#d4f5c9',
  purple: '#e5d6ff',
  gray: '#e6e6e6',
});

/**
 * @typedef {import('./prefs.cjs').StickyEntry} StickyEntry
 * @typedef {import('./validation.cjs').StickyDisplayModel} StickyDisplayModel
 * @typedef {{ x: number; y: number; width: number; height: number }} Rect
 * @typedef {{ id: number; workArea: Rect }} DisplayLike
 * @typedef {{
 *   getAllDisplays: () => DisplayLike[];
 *   getPrimaryDisplay: () => DisplayLike;
 *   getDisplayMatching: (rect: Rect) => DisplayLike;
 *   on: (event: 'display-removed', listener: (event: unknown, display: DisplayLike) => void) => unknown;
 *   removeListener?: (event: 'display-removed', listener: (event: unknown, display: DisplayLike) => void) => unknown;
 * }} ScreenLike
 * @typedef {{
 *   platform: string;
 *   BrowserWindow: new (options: Record<string, unknown>) => import('electron').BrowserWindow;
 *   getScreen: () => ScreenLike | null | undefined;
 *   isPackaged: () => boolean;
 *   gate: { contentAllowed: () => boolean; currentUserId: () => string | null };
 *   fs: typeof import('fs');
 *   filePath: () => string;
 *   relay: { submit: (r: { noteId: string; taskIndex: number; checked: boolean; baseRevision: string | number }) => Promise<{ ok: boolean; error?: string }>; setReady: (flag: boolean) => void; handleResult: (r: { requestId: string; ok: boolean; error?: string }) => boolean; failSent: () => void; failAll: (error: string) => void };
 *   requestContent: (noteIds: string[]) => boolean;
 *   ensureMainRenderer: () => void;
 *   openNoteInMain: (noteId: string) => void;
 *   windowsClosing: () => boolean;
 *   saveDebounceMs?: number;
 * }} StickiesDeps
 * @typedef {{ noteId: string; win: import('electron').BrowserWindow; ready: boolean; userHidden: boolean; closedByQuit: boolean; saveTimer: ReturnType<typeof setTimeout> | null }} StickyWindowRecord
 */

/** @param {Rect} a @param {Rect} b */
function intersects(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Fits a rectangle inside a work area (size first, then position). @param {Rect} r @param {Rect} area */
function clampInto(r, area) {
  const width = Math.max(MIN_STICKY_WIDTH, Math.min(r.width, area.width));
  const height = Math.max(MIN_STICKY_HEIGHT, Math.min(r.height, area.height));
  const x = Math.min(Math.max(r.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(r.y, area.y), area.y + area.height - height);
  return { x: Math.round(x), y: Math.round(y), width, height };
}

/** @param {StickiesDeps} deps */
function createStickiesController(deps) {
  const supported = deps.platform === 'darwin';
  const saveDebounceMs = deps.saveDebounceMs ?? 400;
  const pagePath = path.join(__dirname, 'index.html');
  const preloadPath = path.join(__dirname, 'preload.cjs');

  let loaded = false;
  /** @type {import('./prefs.cjs').StickyPrefs} */
  let prefs = { visible: true, entries: emptyEntries() };
  /** @type {Record<string, unknown>} */
  let raw = {};
  /** @type {Map<string, StickyWindowRecord>} */
  const windows = new Map();
  /** Display models by note id. Memory only, emptied whenever the gate closes. */
  /** @type {Map<string, { model: StickyDisplayModel; revision: string | number }>} */
  const cache = new Map();
  let contentListening = false;
  /**
   * The account the content cache and waiting ticks belong to (last seen on a gate change or a content push);
   * `undefined` until one is seen. Neither ever carries over to another account.
   */
  let lastAccount = /** @type {string | null | undefined} */ (undefined);
  /** @type {((event: unknown, display: DisplayLike) => void) | null} */
  let displayRemovedListener = null;

  function gateOpen() {
    try {
      return deps.gate.contentAllowed() === true;
    } catch {
      return false;
    }
  }

  function account() {
    try {
      const id = deps.gate.currentUserId();
      return typeof id === 'string' && id ? id : null;
    } catch {
      return null;
    }
  }

  function screen() {
    try {
      return deps.getScreen() || null;
    } catch {
      return null;
    }
  }

  function ensureLoaded() {
    if (loaded) return;
    loaded = true;
    try {
      const result = loadStickyPrefs(deps.fs, deps.filePath());
      prefs = result.prefs;
      raw = result.raw;
    } catch (err) {
      // loadStickyPrefs never throws; filePath() could (userData not ready). Nothing pinned then.
      console.warn('[cadence] sticky notes prefs load failed', err);
    }
  }

  /** @returns {boolean} */
  function persist() {
    let result;
    try {
      result = saveStickyPrefs(deps.fs, deps.filePath(), raw, prefs);
    } catch (err) {
      result = { ok: false, error: String(err) };
    }
    if (!result.ok) {
      console.warn('[cadence] sticky notes prefs save failed', result.error);
      return false;
    }
    raw = result.raw;
    return true;
  }

  /** The signed-in account's pinned notes, in pin order, at most MAX_STICKIES. */
  function pinnedIds() {
    ensureLoaded();
    const owner = account();
    if (!owner) return [];
    return Object.keys(prefs.entries)
      .filter((noteId) => prefs.entries[noteId].accountId === owner)
      .slice(0, MAX_STICKIES);
  }

  /** @param {string} noteId */
  function isPinned(noteId) {
    return pinnedIds().includes(noteId);
  }

  /** @param {string} noteId */
  function payloadFor(noteId) {
    const entry = prefs.entries[noteId];
    const cached = gateOpen() ? cache.get(noteId) : undefined;
    return {
      noteId,
      model: cached ? cached.model : null,
      revision: cached ? cached.revision : null,
      color: entry ? entry.color : DEFAULT_STICKY_COLOR,
      onTop: entry ? entry.onTop : false,
    };
  }

  /** @param {StickyWindowRecord} rec */
  function sendContent(rec) {
    if (!rec.ready || rec.win.isDestroyed() || rec.win.webContents.isDestroyed()) return;
    try {
      rec.win.webContents.send('sticky:content', payloadFor(rec.noteId));
    } catch (err) {
      console.warn('[cadence] sticky content send failed', err);
    }
  }

  /** @param {StickyWindowRecord} rec */
  function sendClear(rec) {
    if (!rec.ready || rec.win.isDestroyed() || rec.win.webContents.isDestroyed()) return;
    try {
      rec.win.webContents.send('sticky:content', null);
    } catch {
      /* the page is gone; nothing to clear */
    }
  }

  /** @param {string} noteId */
  function shouldShow(noteId) {
    const rec = windows.get(noteId);
    return (
      supported && gateOpen() && prefs.visible && isPinned(noteId) && cache.has(noteId) && !(rec && rec.userHidden)
    );
  }

  /** Where a sticky goes: its saved place when that is on a display, otherwise inside the primary work area. */
  /** @param {StickyEntry} entry */
  function boundsFor(entry) {
    const saved = { x: entry.x, y: entry.y, width: entry.w, height: entry.h };
    const scr = screen();
    if (!scr) return saved;
    try {
      const displays = scr.getAllDisplays();
      const own = displays.find((d) => d.id === entry.displayId);
      if (own && intersects(saved, own.workArea)) return saved;
      if (displays.some((d) => intersects(saved, d.workArea))) return saved;
      return clampInto(saved, scr.getPrimaryDisplay().workArea);
    } catch {
      return saved;
    }
  }

  /** @param {string} noteId */
  function scheduleBoundsSave(noteId) {
    const rec = windows.get(noteId);
    if (!rec) return;
    if (rec.saveTimer) clearTimeout(rec.saveTimer);
    rec.saveTimer = setTimeout(() => {
      rec.saveTimer = null;
      saveBounds(rec);
    }, saveDebounceMs);
  }

  /** Writes a placement that still waits for its debounce. @param {StickyWindowRecord} rec */
  function flushBounds(rec) {
    if (!rec.saveTimer) return;
    clearTimeout(rec.saveTimer);
    rec.saveTimer = null;
    saveBounds(rec);
  }

  /** @param {StickyWindowRecord} rec */
  function saveBounds(rec) {
    const entry = prefs.entries[rec.noteId];
    if (!entry || rec.win.isDestroyed()) return;
    const b = rec.win.getBounds();
    let displayId = entry.displayId;
    const scr = screen();
    if (scr) {
      try {
        displayId = scr.getDisplayMatching(b).id;
      } catch {
        /* keep the last known display */
      }
    }
    prefs.entries[rec.noteId] = {
      ...entry,
      x: Math.round(b.x),
      y: Math.round(b.y),
      w: Math.max(MIN_STICKY_WIDTH, Math.round(b.width)),
      h: Math.max(MIN_STICKY_HEIGHT, Math.round(b.height)),
      displayId,
    };
    persist();
  }

  /** @param {import('electron').BrowserWindow} win @param {boolean} onTop */
  function applyOnTop(win, onTop) {
    try {
      if (onTop) win.setAlwaysOnTop(true, 'floating');
      else win.setAlwaysOnTop(false);
    } catch (err) {
      console.warn('[cadence] sticky setAlwaysOnTop failed', err);
    }
  }

  /** @param {string} noteId @returns {StickyWindowRecord | null} */
  function ensureWindow(noteId) {
    const existing = windows.get(noteId);
    if (existing && !existing.win.isDestroyed()) return existing;
    const entry = prefs.entries[noteId];
    if (!entry) return null;
    const bounds = boundsFor(entry);
    const win = new deps.BrowserWindow({
      ...bounds,
      minWidth: MIN_STICKY_WIDTH,
      minHeight: MIN_STICKY_HEIGHT,
      title: t('Sticky note'),
      show: false,
      frame: false,
      transparent: false,
      resizable: true,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hiddenInMissionControl: true,
      // One click on a sticky in the background ticks the box (otherwise the first click only activates it).
      acceptFirstMouse: true,
      backgroundColor: COLOR_BACKGROUNDS[/** @type {keyof typeof COLOR_BACKGROUNDS} */ (entry.color)] || COLOR_BACKGROUNDS.yellow,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
        devTools: !deps.isPackaged(),
      },
    });
    /** @type {StickyWindowRecord} */
    const rec = { noteId, win, ready: false, userHidden: false, closedByQuit: false, saveTimer: null };
    windows.set(noteId, rec);
    // Kept out of the app's Window menu (macOS). An instance property, not a constructor option
    // (electron.d.ts BrowserWindow.excludedFromShownWindowsMenu).
    win.excludedFromShownWindowsMenu = true;
    applyOnTop(win, entry.onTop);
    try {
      // Y5: every Space, not over full-screen apps. skipTransformProcessType keeps the Dock as it is (the
      // default call briefly hides the Dock and the window; electron.d.ts VisibleOnAllWorkspacesOptions).
      win.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true });
    } catch (err) {
      console.warn('[cadence] sticky setVisibleOnAllWorkspaces failed', err);
    }
    // Closing from the frame or ⌘W only hides this sticky; unpinning is the page's close button.
    win.on('close', (event) => {
      if (windows.get(noteId) !== rec) return;
      if (deps.windowsClosing()) {
        // The window is gone by `will-quit`: a placement still waiting for its debounce is written now.
        flushBounds(rec);
        rec.closedByQuit = true;
        return;
      }
      event.preventDefault();
      rec.userHidden = true;
      win.hide();
    });
    win.on('closed', () => {
      if (rec.saveTimer) clearTimeout(rec.saveTimer);
      rec.saveTimer = null;
      if (windows.get(noteId) !== rec) return;
      windows.delete(noteId);
      // The quit was cancelled before this window was gone: it comes back.
      if (rec.closedByQuit && !rec.userHidden) refreshWindow(noteId);
    });
    win.on('moved', () => scheduleBoundsSave(noteId));
    win.on('resized', () => scheduleBoundsSave(noteId));
    // A crashed page is dropped; the next content push opens a fresh one.
    win.webContents.on('render-process-gone', () => {
      if (windows.get(noteId) === rec) destroyWindow(noteId);
    });
    // Local static page only: no navigation, no new windows.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    loadPage(win);
    return rec;
  }

  /** @param {import('electron').BrowserWindow} win */
  function loadPage(win) {
    const query = pageLanguageQuery();
    if (Object.keys(query).length > 0) win.loadFile(pagePath, { query });
    else win.loadFile(pagePath);
  }

  /** The interface language changed: open pages load again and, once ready, get their content again. */
  function onLanguageChanged() {
    for (const rec of windows.values()) {
      if (rec.win.isDestroyed()) continue;
      rec.ready = false;
      loadPage(rec.win);
    }
  }

  /** @param {string} noteId */
  function destroyWindow(noteId) {
    const rec = windows.get(noteId);
    if (!rec) return;
    windows.delete(noteId);
    if (rec.saveTimer) clearTimeout(rec.saveTimer);
    rec.saveTimer = null;
    if (rec.win.isDestroyed()) return;
    // destroy() emits no 'close' (Electron BrowserWindow docs), so the hide-on-close handler stays out of it.
    try {
      rec.win.destroy();
    } catch {
      /* already gone */
    }
  }

  /** Brings one sticky to the state it should be in (shown with content, or hidden). @param {string} noteId */
  function refreshWindow(noteId) {
    if (!shouldShow(noteId)) {
      const rec = windows.get(noteId);
      if (rec && !rec.win.isDestroyed() && rec.win.isVisible()) rec.win.hide();
      return;
    }
    if (deps.windowsClosing()) return;
    const rec = ensureWindow(noteId);
    if (!rec) return;
    sendContent(rec);
    // Shown only once the page has its content, so it never flashes empty; never takes focus by itself.
    if (rec.ready && !rec.win.isVisible()) rec.win.showInactive();
  }

  function refreshAll() {
    const pinned = pinnedIds();
    for (const noteId of [...windows.keys()]) {
      if (!pinned.includes(noteId)) destroyWindow(noteId);
    }
    for (const noteId of pinned) refreshWindow(noteId);
  }

  /** @param {string[]} [noteIds] */
  function requestContent(noteIds) {
    const ids = (noteIds ?? pinnedIds()).filter((id) => isPinned(id));
    if (!supported || ids.length === 0 || !gateOpen() || !contentListening) return false;
    try {
      return deps.requestContent(ids) === true;
    } catch (err) {
      console.warn('[cadence] sticky content request failed', err);
      return false;
    }
  }

  /** Gate closed: every sticky drops its content and hides. Ticks waiting for an answer fail. */
  function lockDown() {
    cache.clear();
    for (const rec of windows.values()) {
      if (rec.win.isDestroyed()) continue;
      sendClear(rec);
      if (rec.win.isVisible()) rec.win.hide();
    }
    deps.relay.failAll('locked');
  }

  /** Another account than the last one seen (or none): its content is dropped and its waiting ticks fail. */
  function noteAccount() {
    const owner = account();
    if (lastAccount !== undefined && owner !== lastAccount) {
      cache.clear();
      deps.relay.failAll('account-changed');
    }
    lastAccount = owner;
  }

  /** @param {{ contentAllowed: boolean }} state */
  function onGateChange(state) {
    if (!supported) return;
    noteAccount();
    if (!state.contentAllowed) {
      lockDown();
      return;
    }
    // Another account may be signed in now: its stickies only.
    refreshAll();
    if (prefs.visible) requestContent();
  }

  /** The main renderer subscribed to (or left) content requests / toggle requests. */
  /** @param {'content' | 'toggle'} kind @param {boolean} listening */
  function setListening(kind, listening) {
    if (kind === 'toggle') {
      deps.relay.setReady(listening === true);
      return;
    }
    contentListening = listening === true;
    if (contentListening && prefs.visible) requestContent();
  }

  /** The main window closed or its document was replaced: nothing listens any more. */
  /** @param {'closed' | 'navigated'} reason */
  function onMainRendererReset(reason) {
    contentListening = false;
    deps.relay.setReady(false);
    if (reason === 'closed') deps.relay.failAll('unavailable');
    else deps.relay.failSent();
  }

  /** @param {unknown} payload */
  function handleContent(payload) {
    if (!supported || !gateOpen()) return;
    const checked = validateContentPush(payload);
    if (!checked || !isPinned(checked.noteId)) return;
    noteAccount();
    cache.set(checked.noteId, { model: checked.model, revision: checked.revision });
    refreshWindow(checked.noteId);
  }

  /** @returns {{ supported: boolean; pinned: string[]; max: number; visible: boolean }} */
  function listState() {
    ensureLoaded();
    return {
      supported,
      pinned: supported && gateOpen() ? pinnedIds() : [],
      max: MAX_STICKIES,
      visible: prefs.visible,
    };
  }

  /** @param {number} index how many stickies the account has */
  function defaultEntry(index, owner) {
    const scr = screen();
    let area = { x: 0, y: 0, width: 1280, height: 800 };
    /** @type {number | null} */
    let displayId = null;
    if (scr) {
      try {
        const primary = scr.getPrimaryDisplay();
        area = primary.workArea;
        displayId = primary.id;
      } catch {
        /* defaults above */
      }
    }
    const step = (index % MAX_STICKIES) * CASCADE_STEP;
    const placed = clampInto(
      {
        x: area.x + area.width - DEFAULT_WIDTH - EDGE_MARGIN - step,
        y: area.y + EDGE_MARGIN + step,
        width: DEFAULT_WIDTH,
        height: DEFAULT_HEIGHT,
      },
      area,
    );
    return {
      x: placed.x,
      y: placed.y,
      w: placed.width,
      h: placed.height,
      displayId,
      color: DEFAULT_STICKY_COLOR,
      onTop: false,
      accountId: owner,
    };
  }

  /** @param {unknown} payload */
  function pin(payload) {
    const fail = (error) => ({ ok: false, error, ...listState() });
    if (!supported) return fail('unsupported');
    const noteId = readNoteIdPayload(payload);
    if (!noteId) return fail('invalid');
    const owner = account();
    if (!gateOpen() || !owner) return fail('locked');
    const pinned = pinnedIds();
    if (!pinned.includes(noteId)) {
      if (pinned.length >= MAX_STICKIES) return fail('limit');
      const beforeEntries = prefs.entries;
      const beforeVisible = prefs.visible;
      const next = emptyEntries();
      for (const id of Object.keys(beforeEntries)) if (id !== noteId) next[id] = beforeEntries[id];
      next[noteId] = defaultEntry(pinned.length, owner);
      prefs = { visible: true, entries: next };
      if (!persist()) {
        prefs = { visible: beforeVisible, entries: beforeEntries };
        return fail('save-failed');
      }
    } else if (!prefs.visible) {
      prefs = { ...prefs, visible: true };
      persist();
    }
    // Pinning shows the stickies (the new one once its content arrives).
    const rec = windows.get(noteId);
    if (rec) rec.userHidden = false;
    refreshAll();
    requestContent([noteId]);
    return { ok: true, ...listState() };
  }

  /** @param {unknown} payload */
  function unpin(payload) {
    const fail = (error) => ({ ok: false, error, ...listState() });
    if (!supported) return fail('unsupported');
    const noteId = readNoteIdPayload(payload);
    if (!noteId) return fail('invalid');
    if (!gateOpen() || !account()) return fail('locked');
    if (!isPinned(noteId)) return { ok: true, ...listState() };
    const before = prefs.entries;
    const next = emptyEntries();
    for (const id of Object.keys(before)) if (id !== noteId) next[id] = before[id];
    prefs = { ...prefs, entries: next };
    if (!persist()) {
      prefs = { ...prefs, entries: before };
      return fail('save-failed');
    }
    cache.delete(noteId);
    destroyWindow(noteId);
    return { ok: true, ...listState() };
  }

  /** @param {unknown} visible */
  function setVisible(visible) {
    const fail = (error) => ({ ok: false, error, ...listState() });
    if (!supported) return fail('unsupported');
    if (typeof visible !== 'boolean') return fail('invalid');
    if (!gateOpen()) return fail('locked');
    ensureLoaded();
    prefs = { ...prefs, visible };
    if (visible) for (const rec of windows.values()) rec.userHidden = false;
    const saved = persist();
    refreshAll();
    if (visible) requestContent();
    return { ok: saved, ...(saved ? {} : { error: 'save-failed' }), ...listState() };
  }

  function anyVisible() {
    for (const rec of windows.values()) {
      if (!rec.win.isDestroyed() && rec.win.isVisible()) return true;
    }
    return false;
  }

  /**
   * The toggleStickies shortcut and the menu's Show all / Hide all.
   * @returns {'locked' | 'shown' | 'hidden' | 'unsupported'} 'locked': the caller shows the main window instead.
   */
  function toggle() {
    if (!supported) return 'unsupported';
    if (!gateOpen()) return 'locked';
    if (anyVisible()) {
      setVisible(false);
      return 'hidden';
    }
    setVisible(true);
    return 'shown';
  }

  /** Menu bar: bring one sticky forward. @param {string} noteId */
  function focusSticky(noteId) {
    if (!supported || !gateOpen() || !isPinned(noteId)) return;
    const rec = windows.get(noteId);
    if (rec) rec.userHidden = false;
    if (!prefs.visible) {
      setVisible(true);
    } else {
      refreshWindow(noteId);
      requestContent([noteId]);
    }
    const shown = windows.get(noteId);
    if (shown && !shown.win.isDestroyed() && shown.ready && cache.has(noteId)) {
      shown.win.show();
      shown.win.focus();
    }
  }

  /** For the menu bar menu, built on every click. Titles only while the gate is open. */
  function menuState() {
    ensureLoaded();
    if (!supported) return { supported: false, visible: false, pinnedCount: 0, items: [] };
    if (!gateOpen()) return { supported: true, visible: false, pinnedCount: 0, items: [] };
    const pinned = pinnedIds();
    const items = [];
    for (const noteId of pinned) {
      const cached = cache.get(noteId);
      if (cached) items.push({ noteId, title: cached.model.title || t('Untitled note') });
    }
    return { supported: true, visible: anyVisible(), pinnedCount: pinned.length, items };
  }

  /** @param {unknown} sender @returns {StickyWindowRecord | null} */
  function recordForSender(sender) {
    for (const rec of windows.values()) {
      if (!rec.win.isDestroyed() && rec.win.webContents === sender) return rec;
    }
    return null;
  }

  /** @param {unknown} sender @param {{ noteId: string } | null} [claimed] */
  function stickyRecord(sender, claimed) {
    const rec = recordForSender(sender);
    if (!rec) return null;
    if (claimed && claimed.noteId !== rec.noteId) return null;
    return rec;
  }

  /** @param {string} noteId */
  function hasTask(noteId, taskIndex) {
    const cached = cache.get(noteId);
    return !!cached && cached.model.blocks.some((b) => b.type === 'task' && b.taskIndex === taskIndex);
  }

  /**
   * A tick from a sticky window. Checked against the content this sticky shows; the renderer checks again
   * against the note as it is now and refuses a stale one.
   * @param {unknown} sender @param {unknown} payload
   */
  async function handleToggle(sender, payload) {
    const request = validateToggleRequest(payload);
    const rec = stickyRecord(sender, request);
    if (!rec || !request) return { ok: false, error: 'invalid' };
    if (!gateOpen() || !isPinned(request.noteId)) return { ok: false, error: 'locked' };
    // The main window has saved its last changes and is going away: a tick taken now could be lost.
    if (deps.windowsClosing()) return { ok: false, error: 'unavailable' };
    const cached = cache.get(request.noteId);
    if (!cached || cached.revision !== request.baseRevision || !hasTask(request.noteId, request.taskIndex)) {
      requestContent([request.noteId]);
      return { ok: false, error: 'stale' };
    }
    try {
      deps.ensureMainRenderer();
    } catch (err) {
      console.warn('[cadence] main renderer for sticky tick failed', err);
    }
    let outcome;
    try {
      outcome = await deps.relay.submit(request);
    } catch {
      outcome = { ok: false, error: 'unavailable' };
    }
    // Whatever happened, the sticky should show the note as it is now.
    if (!outcome.ok) requestContent([request.noteId]);
    return outcome.ok ? { ok: true } : { ok: false, error: outcome.error || 'failed' };
  }

  /** @param {string} noteId @param {Partial<StickyEntry>} change */
  function updateEntry(noteId, change) {
    const entry = prefs.entries[noteId];
    if (!entry) return false;
    prefs.entries[noteId] = { ...entry, ...change };
    return persist();
  }

  /** Display unplugged: its stickies move into the primary display's work area. */
  /** @param {DisplayLike} removed */
  function onDisplayRemoved(removed) {
    const scr = screen();
    if (!scr || !removed) return;
    let area;
    let primaryId;
    try {
      const primary = scr.getPrimaryDisplay();
      area = primary.workArea;
      primaryId = primary.id;
    } catch {
      return;
    }
    let changed = false;
    for (const noteId of Object.keys(prefs.entries)) {
      const entry = prefs.entries[noteId];
      if (entry.displayId !== removed.id) continue;
      const moved = clampInto({ x: entry.x, y: entry.y, width: entry.w, height: entry.h }, area);
      prefs.entries[noteId] = { ...entry, x: moved.x, y: moved.y, w: moved.width, h: moved.height, displayId: primaryId };
      changed = true;
      const rec = windows.get(noteId);
      if (rec && !rec.win.isDestroyed()) {
        try {
          rec.win.setBounds(moved);
        } catch (err) {
          console.warn('[cadence] sticky setBounds failed', err);
        }
      }
    }
    if (changed) persist();
  }

  /** Call after the app's `ready` event (the screen module is not usable before it). */
  function start() {
    ensureLoaded();
    if (!supported || displayRemovedListener) return;
    const scr = screen();
    if (!scr) return;
    displayRemovedListener = (_event, display) => onDisplayRemoved(display);
    try {
      scr.on('display-removed', displayRemovedListener);
    } catch (err) {
      displayRemovedListener = null;
      console.warn('[cadence] screen display-removed listener failed', err);
    }
  }

  /** `will-quit`: placements still waiting for their debounce are written now. */
  function stop() {
    for (const rec of windows.values()) flushBounds(rec);
    const scr = screen();
    if (scr && displayRemovedListener) {
      try {
        scr.removeListener?.('display-removed', displayRemovedListener);
      } catch {
        /* quitting anyway */
      }
    }
    displayRemovedListener = null;
  }

  /**
   * @param {import('electron').IpcMain} ipcMain
   * @param {(sender: unknown) => boolean} isMainWindowSender
   */
  function registerIpc(ipcMain, isMainWindowSender) {
    // ---- main window renderer ----
    const notMain = (extra = {}) => ({ ok: false, error: 'invalid', ...extra });
    ipcMain.handle('stickies:pin', (event, payload) => (isMainWindowSender(event.sender) ? pin(payload) : notMain()));
    ipcMain.handle('stickies:unpin', (event, payload) => (isMainWindowSender(event.sender) ? unpin(payload) : notMain()));
    ipcMain.handle('stickies:list', (event) =>
      isMainWindowSender(event.sender) ? listState() : { supported, pinned: [], max: MAX_STICKIES, visible: false },
    );
    ipcMain.handle('stickies:set-visible', (event, visible) =>
      isMainWindowSender(event.sender) ? setVisible(visible) : notMain(),
    );
    ipcMain.on('stickies:content', (event, payload) => {
      if (isMainWindowSender(event.sender)) handleContent(payload);
    });
    ipcMain.on('stickies:deleted', (event, payload) => {
      if (isMainWindowSender(event.sender)) unpin(payload);
    });
    ipcMain.on('stickies:listening', (event, payload) => {
      if (!isMainWindowSender(event.sender) || !payload || typeof payload !== 'object') return;
      const p = /** @type {Record<string, unknown>} */ (payload);
      if (p.kind === 'content' || p.kind === 'toggle') setListening(p.kind, p.listening === true);
    });
    ipcMain.on('stickies:toggle-result', (event, result) => {
      if (!isMainWindowSender(event.sender)) return;
      const checked = validateToggleResult(result);
      if (checked) deps.relay.handleResult(checked);
    });

    // ---- sticky windows (each may only speak for its own note) ----
    ipcMain.on('sticky:ready', (event) => {
      const rec = stickyRecord(event.sender);
      if (!rec) return;
      rec.ready = true;
      refreshWindow(rec.noteId);
    });
    ipcMain.handle('sticky:toggle-task', (event, payload) => handleToggle(event.sender, payload));
    ipcMain.on('sticky:open', (event) => {
      const rec = stickyRecord(event.sender);
      if (!rec || !gateOpen() || !isPinned(rec.noteId)) return;
      deps.openNoteInMain(rec.noteId);
    });
    ipcMain.on('sticky:unpin', (event) => {
      const rec = stickyRecord(event.sender);
      if (rec) unpin(rec.noteId);
    });
    ipcMain.on('sticky:set-color', (event, color) => {
      const rec = stickyRecord(event.sender);
      if (!rec || !gateOpen() || !isStickyColor(color)) return;
      if (updateEntry(rec.noteId, { color: /** @type {string} */ (color) })) {
        try {
          rec.win.setBackgroundColor(COLOR_BACKGROUNDS[/** @type {keyof typeof COLOR_BACKGROUNDS} */ (color)]);
        } catch {
          /* cosmetic only */
        }
      }
      sendContent(rec);
    });
    ipcMain.on('sticky:set-on-top', (event, onTop) => {
      const rec = stickyRecord(event.sender);
      if (!rec || !gateOpen() || typeof onTop !== 'boolean') return;
      if (updateEntry(rec.noteId, { onTop })) applyOnTop(rec.win, onTop);
      sendContent(rec);
    });
  }

  return {
    start,
    stop,
    registerIpc,
    onGateChange,
    onMainRendererReset,
    onLanguageChanged,
    setListening,
    handleContent,
    pin,
    unpin,
    setVisible,
    toggle,
    focusSticky,
    menuState,
    listState,
    isSupported: () => supported,
    /** For tests. */
    windowCount: () => windows.size,
  };
}

module.exports = { createStickiesController, STICKIES_FILENAME, COLOR_BACKGROUNDS, clampInto, intersects };
