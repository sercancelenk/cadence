const { contextBridge, ipcRenderer } = require('electron');

/** Live `onQuickCaptureCreate` subscriptions; main is told "not listening" only when the last one goes. */
let quickCaptureSubscribers = 0;
/** Live sticky note subscriptions by kind; main is told "not listening" only when the last one of a kind goes. */
const stickySubscribers = { content: 0, toggle: 0 };

/**
 * Subscribes to a main → renderer sticky channel and tells main this window listens for that kind.
 * @param {'content' | 'toggle'} kind
 * @param {string} channel
 * @param {(payload: unknown) => void} cb
 */
function subscribeSticky(kind, channel, cb) {
  const listener = (_evt, payload) => {
    try {
      cb(payload);
    } catch (err) {
      console.error('[cadence] sticky notes handler threw', err);
    }
  };
  ipcRenderer.on(channel, listener);
  stickySubscribers[kind] += 1;
  ipcRenderer.send('stickies:listening', { kind, listening: true });
  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    ipcRenderer.removeListener(channel, listener);
    stickySubscribers[kind] -= 1;
    if (stickySubscribers[kind] === 0) ipcRenderer.send('stickies:listening', { kind, listening: false });
  };
}

/** File mode (electron/externalFiles/): callbacks of `onExternalFileOpened`, served by one pull at a time. */
const externalFileOpenedSubscribers = new Set();
let externalFilePulling = false;
let externalFilePullAgain = false;

/** Takes the files main registered (Finder, argv, Open dialog) and hands each id to every subscriber. */
async function pullExternalFiles() {
  if (externalFilePulling) {
    externalFilePullAgain = true;
    return;
  }
  externalFilePulling = true;
  try {
    do {
      externalFilePullAgain = false;
      if (externalFileOpenedSubscribers.size === 0) return;
      const res = await ipcRenderer.invoke('externalFile:takePending');
      const files = res && Array.isArray(res.files) ? res.files : [];
      for (const file of files) {
        if (!file || typeof file.id !== 'string') continue;
        for (const cb of externalFileOpenedSubscribers) {
          try {
            cb({ id: file.id, name: file.name, dirLabel: file.dirLabel });
          } catch (err) {
            console.error('[cadence] file mode open handler threw', err);
          }
        }
      }
    } while (externalFilePullAgain);
  } catch (err) {
    console.error('[cadence] file mode: could not take opened files', err);
  } finally {
    externalFilePulling = false;
  }
}
ipcRenderer.on('externalFile:pending', () => {
  void pullExternalFiles();
});
let externalFileQuitSubscribers = 0;

// Surface the IPC bridge under the new name (`cadence`). We also expose
// the legacy `leeadman` alias so any code path we miss during the rename
// keeps working — TypeScript users should prefer `window.cadence`.
const api = {
  loadData: () => ipcRenderer.invoke('data:load'),
  loadDataResult: () => ipcRenderer.invoke('data:loadResult'),
  // Optional `expectedUid` is a defence-in-depth guard against the
  // "fast logout → login → late timer fires" race documented in
  // electron/main.cjs `data:save`. New callers should always pass it;
  // omitting it falls back to the old "trust the active session" path
  // for any legacy renderer code we haven't migrated yet.
  // `removedContent` is sent only with an empty workspace: what the user removed to get there.
  saveData: (data, expectedUid, expectedGeneration, removedContent) =>
    ipcRenderer.invoke('data:save', data, expectedUid, expectedGeneration, removedContent),
  /**
   * Blocks until the main process has fsync'd the payload (used on pagehide
   * and before quit-and-install so debounced edits are not lost).
   */
  flushPendingSaveSync: (data, expectedUid, expectedGeneration, removedContent) =>
    ipcRenderer.sendSync('data:flushSync', {
      payload: data,
      expectedUid,
      expectedGeneration,
      removedContent,
    }),
  onRequestFlush: (cb) => {
    const listener = () => {
      try {
        cb();
      } catch (err) {
        console.error('[cadence] request-flush handler threw', err);
      }
    };
    ipcRenderer.on('app:request-flush', listener);
    return () => ipcRenderer.removeListener('app:request-flush', listener);
  },
  /** `saved: false`: something the user wrote is not on disk, so main asks before it quits. */
  notifyFlushDone: (answer) => ipcRenderer.send('app:flush-done', answer),
  /** Whether this page answers `app:request-flush`; until it says so, a quit waits for nothing. */
  notifyFlushReady: (ready) => ipcRenderer.send('app:flush-ready', ready),
  dataListSources: () => ipcRenderer.invoke('data:listSources'),
  dataPreviewSource: (payload) => ipcRenderer.invoke('data:previewSource', payload),
  dataRestoreFromSource: (payload) => ipcRenderer.invoke('data:restoreFromSource', payload),
  openUserDataFolder: () => ipcRenderer.invoke('data:openUserDataFolder'),
  revealInOS: (payload) => ipcRenderer.invoke('data:revealInOS', payload),
  cacheStats: () => ipcRenderer.invoke('cache:stats'),
  clearChromiumCache: () => ipcRenderer.invoke('cache:clearChromium'),
  saveDiagnosticsGet: () => ipcRenderer.invoke('saveDiagnostics:get'),
  saveDiagnosticsSetEnabled: (payload) =>
    ipcRenderer.invoke('saveDiagnostics:setEnabled', payload),
  saveDiagnosticsClear: () => ipcRenderer.invoke('saveDiagnostics:clear'),
  onSaveError: (cb) => {
    const listener = (_evt, payload) => {
      try { cb(payload); } catch (err) { console.error('[cadence] save error handler threw', err); }
    };
    ipcRenderer.on('data:saveError', listener);
    return () => ipcRenderer.removeListener('data:saveError', listener);
  },
  onRemoteUpdated: (cb) => {
    const listener = (_evt, payload) => {
      try { cb(payload); } catch (err) { console.error('[cadence] remote update handler threw', err); }
    };
    ipcRenderer.on('data:remoteUpdated', listener);
    return () => ipcRenderer.removeListener('data:remoteUpdated', listener);
  },
  showNotification: (opts) => ipcRenderer.invoke('app:showNotification', opts),
  reminderSyncStatus: () => ipcRenderer.invoke('reminder:status'),
  requestReminderPermission: () => ipcRenderer.invoke('reminder:requestPermission'),
  setReminderBackgroundSettings: (settings) => ipcRenderer.invoke('reminder:setBackgroundSettings', settings),
  syncReminders: (data) => ipcRenderer.invoke('reminder:sync', data),
  cancelReminderSlots: (itemId) => ipcRenderer.invoke('reminder:cancelItem', { itemId }),
  onReminderEvent: (cb) => {
    const listener = (_evt, payload) => {
      try {
        cb(payload);
      } catch (err) {
        console.error('[cadence] reminder event handler threw', err);
      }
    };
    ipcRenderer.on('reminder:event', listener);
    return () => ipcRenderer.removeListener('reminder:event', listener);
  },
  onDeepLink: (cb) => {
    const listener = (_evt, payload) => {
      try {
        cb(payload);
      } catch (err) {
        console.error('[cadence] deep link handler threw', err);
      }
    };
    ipcRenderer.on('app:deepLink', listener);
    return () => ipcRenderer.removeListener('app:deepLink', listener);
  },
  userDataPath: () => ipcRenderer.invoke('app:userDataPath'),
  attachmentWrite: (payload) => ipcRenderer.invoke('attachment:write', payload),
  attachmentRead: (payload) => ipcRenderer.invoke('attachment:read', payload),
  attachmentImportPortable: (payload) => ipcRenderer.invoke('attachment:importPortable', payload),
  attachmentGc: () => ipcRenderer.invoke('attachment:gc'),
  plainImageCopiesSort: (payload) => ipcRenderer.invoke('plainImageCopies:sort', payload),
  plainImageCopySettle: (payload) => ipcRenderer.invoke('plainImageCopies:settle', payload),
  attachedFileWrite: (payload) => ipcRenderer.invoke('attachedFile:write', payload),
  attachedFileStatus: (payload) => ipcRenderer.invoke('attachedFile:status', payload),
  attachedFileOpen: (payload) => ipcRenderer.invoke('attachedFile:open', payload),
  attachedFileSave: (payload) => ipcRenderer.invoke('attachedFile:save', payload),
  noteHistoryList: (payload) => ipcRenderer.invoke('noteHistory:list', payload),
  noteHistoryRead: (payload) => ipcRenderer.invoke('noteHistory:read', payload),
  noteHistoryAppend: (payload) => ipcRenderer.invoke('noteHistory:append', payload),
  noteHistoryPurge: (payload) => ipcRenderer.invoke('noteHistory:purge', payload),
  exportDataBundle: (data) => ipcRenderer.invoke('data:exportBundle', { data }),
  backupArchiveExport: (data) => ipcRenderer.invoke('backupArchive:export', { data }),
  backupArchiveOpen: () => ipcRenderer.invoke('backupArchive:open'),
  backupArchiveApply: (payload) => ipcRenderer.invoke('backupArchive:apply', payload),
  backupImportUnfinished: () => ipcRenderer.invoke('backupImport:unfinished'),
  backupImportFinish: (payload) => ipcRenderer.invoke('backupImport:finish', payload),
  backupImportForget: (payload) => ipcRenderer.invoke('backupImport:forget', payload),
  importDataBundle: () => ipcRenderer.invoke('data:importBundle'),
  saveToolFile: (payload) => ipcRenderer.invoke('tools:saveAs', payload),
  openNoteFile: () => ipcRenderer.invoke('note:openFile'),
  importWorkspace: (payload) => ipcRenderer.invoke('data:importWorkspace', payload),
  backupMirrorGet: () => ipcRenderer.invoke('backupMirror:get'),
  backupMirrorChooseDir: () => ipcRenderer.invoke('backupMirror:chooseDir'),
  backupMirrorClearDir: () => ipcRenderer.invoke('backupMirror:clearDir'),
  backupMirrorRunNow: (data) => ipcRenderer.invoke('backupMirror:runNow', { data }),
  backupRetentionGet: () => ipcRenderer.invoke('backupRetention:get'),
  backupRetentionSet: (request) => ipcRenderer.invoke('backupRetention:set', request),
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),
  checkForUpdates: () => ipcRenderer.invoke('app:checkUpdates'),
  getBetaChoice: () => ipcRenderer.invoke('app:getBetaChoice'),
  setBetaChoice: (wantsBetas) => ipcRenderer.invoke('app:setBetaChoice', wantsBetas),
  getWhatsNew: () => ipcRenderer.invoke('app:getWhatsNew'),
  markWhatsNewSeen: () => ipcRenderer.invoke('app:markWhatsNewSeen'),
  aiGatewayChat: (req) => ipcRenderer.invoke('ai:gatewayChat', req),
  // Streamed reply: `onChunk` gets each piece as the main process reads it; resolves like aiGatewayChat.
  aiGatewayStream: (req, onChunk) => {
    const listener = (_event, msg) => {
      if (msg && msg.requestId === req.requestId && typeof msg.piece === 'string') onChunk(msg.piece);
    };
    ipcRenderer.on('ai:gatewayChunk', listener);
    return ipcRenderer.invoke('ai:gatewayStream', req).finally(() => ipcRenderer.removeListener('ai:gatewayChunk', listener));
  },
  aiGatewayAbort: (requestId) => ipcRenderer.invoke('ai:gatewayAbort', requestId),
  installUpdate: () => ipcRenderer.invoke('app:installUpdate'),
  onUpdaterEvent: (cb) => {
    const listener = (_evt, payload) => {
      try { cb(payload); } catch (err) { console.error('[cadence] updater event handler threw', err); }
    };
    ipcRenderer.on('updater:event', listener);
    return () => ipcRenderer.removeListener('updater:event', listener);
  },
  authStatus: () => ipcRenderer.invoke('auth:status'),
  authSetPin: (payload) => ipcRenderer.invoke('auth:setPin', payload),
  authVerify: (payload) => ipcRenderer.invoke('auth:verify', payload),
  authClear: (payload) => ipcRenderer.invoke('auth:clear', payload),
  authResetWithAccountPassword: (payload) => ipcRenderer.invoke('auth:resetWithAccountPassword', payload),
  accountSession: () => ipcRenderer.invoke('account:session'),
  accountRegister: (payload) => ipcRenderer.invoke('account:register', payload),
  accountLogin: (payload) => ipcRenderer.invoke('account:login', payload),
  accountLogout: () => ipcRenderer.invoke('account:logout'),
  accountHasLegacyData: () => ipcRenderer.invoke('account:hasLegacyData'),
  accountChangePassword: (payload) => ipcRenderer.invoke('account:changePassword', payload),
  accountVerifyPassword: (payload) => ipcRenderer.invoke('account:verifyPassword', payload),
  accountRecoverWithCodes: (payload) => ipcRenderer.invoke('account:recoverWithCodes', payload),
  accountSetupRecovery: (payload) => ipcRenderer.invoke('account:setupRecovery', payload),
  accountConfirmRecoverySetup: () => ipcRenderer.invoke('account:confirmRecoverySetup'),
  accountGetRecoveryStatus: () => ipcRenderer.invoke('account:getRecoveryStatus'),
  accountRecoverWithKeptCodes: (payload) => ipcRenderer.invoke('account:recoverWithKeptCodes', payload),
  accountHasKeptCodes: () => ipcRenderer.invoke('account:hasKeptCodes'),
  accountKeepCodes: (payload) => ipcRenderer.invoke('account:keepCodes', payload),
  accountForgetKeptCodes: () => ipcRenderer.invoke('account:forgetKeptCodes'),
  accountRecoveryCodesSaved: () => ipcRenderer.invoke('account:recoveryCodesSaved'),
  accountWayBack: () => ipcRenderer.invoke('account:wayBack'),
  accountEarlierPassword: () => ipcRenderer.invoke('account:earlierPassword'),
  accountOpenWithEarlierPassword: (payload) => ipcRenderer.invoke('account:openWithEarlierPassword', payload),
  accountGetRememberMe: () => ipcRenderer.invoke('account:getRememberMe'),
  accountSetRememberMe: (payload) => ipcRenderer.invoke('account:setRememberMe', payload),
  policyGet: () => ipcRenderer.invoke('policy:get'),
  // PIN lock → main, so the menu bar and quick capture stop showing or taking content. Call whenever the
  // lock screen comes up (boot included). Main only ever lowers its gate on this.
  reportLocked: () => ipcRenderer.send('auth:reportLocked'),
  // Today's focus for the menu bar menu: [{ id, title, done }], at most 5 kept. Send [] on lock.
  setTrayFocusSummary: (items) => ipcRenderer.send('tray:focusSummary', items),
  /**
   * Quick capture text from the menu bar window, for the renderer to create as a note or task. Subscribe only
   * while able to create data (unlocked, workspace loaded): subscribing tells main this window listens, and
   * main sends each request once. Answer every request with `quickCaptureResult`.
   */
  onQuickCaptureCreate: (cb) => {
    const listener = (_evt, payload) => {
      try {
        cb(payload);
      } catch (err) {
        console.error('[cadence] quick capture handler threw', err);
      }
    };
    ipcRenderer.on('quick-capture:create', listener);
    quickCaptureSubscribers += 1;
    ipcRenderer.send('quick-capture:listening', true);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      ipcRenderer.removeListener('quick-capture:create', listener);
      quickCaptureSubscribers -= 1;
      if (quickCaptureSubscribers === 0) ipcRenderer.send('quick-capture:listening', false);
    };
  },
  quickCaptureResult: (result) => ipcRenderer.send('quick-capture:result', result),
  /** Yes/no only: the quick capture window says a new note is added unlocked when notes are encrypted. */
  setQuickCaptureNotesEncrypted: (encrypted) => ipcRenderer.send('quick-capture:notesEncrypted', encrypted === true),
  // Desktop sticky notes (macOS; electron/stickies/). list/pin/unpin/setVisible answer
  // { supported, pinned: noteIds, max, visible } (pin/unpin/setVisible add `ok`, and `error` on failure:
  // 'unsupported' | 'invalid' | 'locked' | 'limit' | 'save-failed').
  stickiesList: () => ipcRenderer.invoke('stickies:list'),
  // pin / unpin / deleted take { noteId } (a bare id string works too).
  stickiesPin: (payload) => ipcRenderer.invoke('stickies:pin', payload),
  stickiesUnpin: (payload) => ipcRenderer.invoke('stickies:unpin', payload),
  stickiesSetVisible: (visible) => ipcRenderer.invoke('stickies:set-visible', visible === true),
  /** A pinned note's display model: { noteId, model: { title, blocks, truncated }, revision }. Only while unlocked. */
  stickiesContent: (payload) => ipcRenderer.send('stickies:content', payload),
  /** A pinned note was deleted, archived, trashed or locked: its sticky closes and is forgotten. */
  stickiesDeleted: (payload) => ipcRenderer.send('stickies:deleted', payload),
  /**
   * Main asks for display models ({ noteIds }). Subscribe only while able to read notes (unlocked, workspace
   * loaded): subscribing tells main this window listens. Returns an unsubscribe function.
   */
  onStickiesRequestContent: (cb) => subscribeSticky('content', 'stickies:request-content', cb),
  /**
   * A sticky's task tick ({ requestId, noteId, taskIndex, checked, baseRevision }). Answer every one with
   * `stickiesToggleResult`. Subscribe only while able to save. Returns an unsubscribe function.
   */
  onStickiesToggleTask: (cb) => subscribeSticky('toggle', 'stickies:toggle-task', cb),
  /** { requestId, ok: true } or { requestId, ok: false, error: 'stale' | 'locked' | 'not-found' | 'failed' } */
  stickiesToggleResult: (result) => ipcRenderer.send('stickies:toggle-result', result),
  // Agent access (electron/agentAccess/): AI agents reading the lists the user opened. Calls that change something
  // answer { ok, status } or { ok: false, error }; store `status.stamp` in the workspace afterwards.
  agentAccess: {
    status: () => ipcRenderer.invoke('agentAccess:status'),
    setEnabled: (payload) => ipcRenderer.invoke('agentAccess:setEnabled', payload),
    setGrants: (payload) => ipcRenderer.invoke('agentAccess:setGrants', payload),
    agents: () => ipcRenderer.invoke('agentAccess:agents'),
    connect: (payload) => ipcRenderer.invoke('agentAccess:connect', payload),
    /** What `addEntry` puts into the agent's own settings; show it before calling that. */
    plan: (payload) => ipcRenderer.invoke('agentAccess:plan', payload),
    addEntry: (payload) => ipcRenderer.invoke('agentAccess:addEntry', payload),
    cancelEntry: () => ipcRenderer.invoke('agentAccess:cancelEntry'),
    addedByHand: (payload) => ipcRenderer.invoke('agentAccess:addedByHand', payload),
    setup: (payload) => ipcRenderer.invoke('agentAccess:setup', payload),
    installCommand: (payload) => ipcRenderer.invoke('agentAccess:installCommand', payload),
    revoke: (payload) => ipcRenderer.invoke('agentAccess:revoke', payload),
    resumeClient: (payload) => ipcRenderer.invoke('agentAccess:resumeClient', payload),
    setPaused: (payload) => ipcRenderer.invoke('agentAccess:setPaused', payload),
    /** Lets idle connections go and checks the whole way with the real helper: { ok, result, status }. Changes no setting. */
    refreshConnection: () => ipcRenderer.invoke('agentAccess:refreshConnection'),
    /** Whether an assistant asked while Cadence was locked: { waiting }. Nothing about the question. */
    waiting: () => ipcRenderer.invoke('agentAccess:waiting'),
    onWaiting: (cb) => {
      const listener = (_event, waiting) => cb(waiting === true);
      ipcRenderer.on('agent-access:waiting', listener);
      return () => ipcRenderer.removeListener('agent-access:waiting', listener);
    },
    activity: () => ipcRenderer.invoke('agentAccess:activity'),
    undone: (payload) => ipcRenderer.invoke('agentAccess:undone', payload),
    /** Before a change is made: what it replaces, sealed by main under the change's key. */
    keepWords: (payload) => ipcRenderer.invoke('agentAccess:keepWords', payload),
    undoWords: (payload) => ipcRenderer.invoke('agentAccess:undoWords', payload),
    onChanged: (cb) => {
      const listener = () => cb();
      ipcRenderer.on('agent-access:changed', listener);
      return () => ipcRenderer.removeListener('agent-access:changed', listener);
    },
    /** Main paused agents under a new stamp: { from, to }. */
    onRestamped: (cb) => {
      const listener = (_evt, payload) => cb(payload);
      ipcRenderer.on('agent-access:restamped', listener);
      return () => ipcRenderer.removeListener('agent-access:restamped', listener);
    },
    /** A link asked for the connect wizard of one known agent. */
    onConnectAsked: (cb) => {
      const listener = (_evt, agent) => cb(agent);
      ipcRenderer.on('agent-access:connect-asked', listener);
      return () => ipcRenderer.removeListener('agent-access:connect-asked', listener);
    },
    /** What an agent asks. Subscribe only while unlocked and loaded; answer every request with `answer`. */
    onRequest: (cb) => {
      const listener = (_evt, payload) => cb(payload);
      ipcRenderer.on('agent-access:request', listener);
      ipcRenderer.send('agent-access:listening', true);
      return () => {
        ipcRenderer.removeListener('agent-access:request', listener);
        ipcRenderer.send('agent-access:listening', false);
      };
    },
    answer: (payload) => ipcRenderer.send('agent-access:answer', payload),
  },
  /** The interface language this page was loaded in, so menus and dialogs match it. */
  setUiLanguage: (language) => ipcRenderer.invoke('ui:setLanguage', language),
  getBackgroundSettings: () => ipcRenderer.invoke('background:get'),
  setBackgroundSettings: (partial) => ipcRenderer.invoke('background:set', partial),
  // Keyboard shortcuts (electron/shortcuts/). get/set/reset answer
  // { platform, entries: [{ id, accelerator, enabled, status }] }; set/reset add `ok` (and `error`).
  getShortcuts: () => ipcRenderer.invoke('shortcuts:get'),
  setShortcut: (patch) => ipcRenderer.invoke('shortcuts:set', patch),
  resetShortcuts: () => ipcRenderer.invoke('shortcuts:reset'),
  /** App menu commands ({ id }, e.g. newNote, goPlanning, showShortcuts). Returns an unsubscribe function. */
  onAppCommand: (cb) => {
    const listener = (_evt, payload) => {
      const id = payload && typeof payload.id === 'string' ? payload.id : null;
      if (!id) return;
      try {
        cb({ id });
      } catch (err) {
        console.error('[cadence] app command handler threw', err);
      }
    };
    ipcRenderer.on('app:command', listener);
    return () => ipcRenderer.removeListener('app:command', listener);
  },
  // File mode (electron/externalFiles/). Every call names a file only by the id main gave out; no path.
  openExternalFile: (payload) => ipcRenderer.invoke('externalFile:read', payload),
  saveExternalFile: (payload) => ipcRenderer.invoke('externalFile:save', payload),
  /** choice: 'reload-from-disk' | 'save-as' | 'disk-text'. */
  externalFileConflictChoice: (payload) => ipcRenderer.invoke('externalFile:conflict-choice', payload),
  importExternalFile: (payload) => ipcRenderer.invoke('externalFile:import', payload),
  showExternalFileInFolder: (payload) => ipcRenderer.invoke('externalFile:showInFolder', payload),
  /** Native Open dialog (main picks the path); resolves { ok, id, name, dirLabel } or { ok: false, canceled }. */
  openExternalFileDialog: () => ipcRenderer.invoke('externalFile:openDialog'),
  /** Files opened this session, newest first: { ok, files: [{ id, name, dirLabel }] }. Memory only in main. */
  externalFileRecent: () => ipcRenderer.invoke('externalFile:recent'),
  /** Backups main took before writing the file: { ok, backups: [{ backupId, createdAt, kind }] }. */
  listExternalFileBackups: (payload) => ipcRenderer.invoke('externalFile:listBackups', payload),
  /** One backup's text: { ok, backupId, createdAt, kind, text }. */
  readExternalFileBackup: (payload) => ipcRenderer.invoke('externalFile:readBackup', payload),
  /** Writes one backup's bytes to a new file main asks for (native save dialog): { ok, name } | { ok: false, canceled }. */
  saveExternalFileBackupAs: (payload) => ipcRenderer.invoke('externalFile:saveBackupAs', payload),
  /** The file's session ended: main forgets the id and deletes its backups. { id } -> { ok } | { ok: false, error }. */
  closeExternalFile: (payload) => ipcRenderer.invoke('externalFile:close', payload),
  /** Discards the recovery of an interrupted save (the marker only; no backup is deleted). { id } -> { ok } | { ok: false, error }. */
  dismissExternalFileRecovery: (payload) => ipcRenderer.invoke('externalFile:dismissRecovery', payload),
  /** Yes/no only: whether a file-mode editor holds unsaved text. Once sent, main asks before quit only on yes. */
  externalFileDirtyState: (dirty) => ipcRenderer.send('externalFile:dirty-state', dirty === true),
  /** A file was opened for this window; also called at once for files that arrived before subscribing. */
  onExternalFileOpened: (cb) => {
    externalFileOpenedSubscribers.add(cb);
    void pullExternalFiles();
    return () => {
      externalFileOpenedSubscribers.delete(cb);
    };
  },
  /** Main asks before quitting or closing the window; answer every request with `externalFileQuitAnswer`. */
  onExternalFileQuitCheck: (cb) => {
    const listener = (_evt, payload) => {
      if (!payload || typeof payload.requestId !== 'string') return;
      try {
        cb({ requestId: payload.requestId, reason: payload.reason === 'close' ? 'close' : 'quit', locked: payload.locked === true });
      } catch (err) {
        console.error('[cadence] file mode quit check handler threw', err);
      }
    };
    ipcRenderer.on('externalFile:quit-check', listener);
    externalFileQuitSubscribers += 1;
    ipcRenderer.send('externalFile:quit-listening', true);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      ipcRenderer.removeListener('externalFile:quit-check', listener);
      externalFileQuitSubscribers -= 1;
      if (externalFileQuitSubscribers === 0) ipcRenderer.send('externalFile:quit-listening', false);
    };
  },
  /** The question is on screen: main stops its time limit and waits for the user's answer. */
  externalFileQuitShown: (event) =>
    ipcRenderer.send('externalFile:quit-shown', {
      requestId: event && typeof event.requestId === 'string' ? event.requestId : '',
    }),
  /** Main stopped waiting (the question was not shown in time): take the dialog down, change nothing. */
  onExternalFileQuitCancelled: (cb) => {
    const listener = (_evt, payload) => {
      if (!payload || typeof payload.requestId !== 'string') return;
      try {
        cb({ requestId: payload.requestId });
      } catch (err) {
        console.error('[cadence] file mode quit cancel handler threw', err);
      }
    };
    ipcRenderer.on('externalFile:quit-cancelled', listener);
    return () => ipcRenderer.removeListener('externalFile:quit-cancelled', listener);
  },
  externalFileQuitAnswer: (answer) =>
    ipcRenderer.send('externalFile:quit-answer', {
      requestId: answer && typeof answer.requestId === 'string' ? answer.requestId : '',
      proceed: !!answer && answer.proceed === true,
    }),
  // Window frame facts for the renderer: on macOS the title bar is hidden and the traffic lights sit in
  // the app's top bar, except in native fullscreen where they are gone.
  windowChrome: {
    platform: process.platform,
    isFullScreen: () => ipcRenderer.invoke('window:isFullScreen'),
    onFullScreenChange: (cb) => {
      const listener = (_evt, isFullScreen) => {
        try {
          cb(isFullScreen === true);
        } catch (err) {
          console.error('[cadence] fullscreen change handler threw', err);
        }
      };
      ipcRenderer.on('window:fullScreenChanged', listener);
      return () => ipcRenderer.removeListener('window:fullScreenChanged', listener);
    },
  },
  gdriveAuth: {
    // Loopback OAuth flow for Electron. Main process spins up a
    // localhost HTTP server, opens the system browser, captures the
    // `?code=` callback and returns it to the renderer. Token
    // exchange happens in the renderer like in the PWA — keeps the
    // crypto code path single-sourced.
    start: (payload) => ipcRenderer.invoke('gdrive:beginAuth', payload),
  },
};

contextBridge.exposeInMainWorld('cadence', api);
// Backwards-compatible alias for any code path that hasn't been migrated to
// `window.cadence` yet. Remove once the renderer no longer touches the
// legacy name.
contextBridge.exposeInMainWorld('leeadman', api);
