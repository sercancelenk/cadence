/**
 * Cadence — Electron main process.
 *
 * Responsibilities:
 *   - Boot the application window with hardened defaults (contextIsolation, sandbox-friendly).
 *   - Persist per-user data files under `app.getPath('userData')`.
 *   - Provide IPC handlers for the renderer (data, auth, account, app metadata).
 *   - Install an English application menu and a basic auto-updater.
 *
 * Security notes:
 *   - `contextIsolation: true` and `nodeIntegration: false` are mandatory; the
 *     renderer only sees the `window.cadence` surface exposed by preload.
 *   - We block in-app navigation to any non-dev URL and route external clicks
 *     to the user's default browser via `shell.openExternal`.
 *   - The app installs a strict-ish Content-Security-Policy header at runtime.
 *
 * App naming notes:
 *   - The product was previously called "Leeadman" and shipped with
 *     userData at `appData/Leeadman/`. To keep upgrading users on their
 *     existing data we explicitly point `userData` at that legacy folder
 *     whenever it exists, regardless of the new productName "Cadence".
 *   - As of v1 the macOS `appId` is `com.cadence.app` (see `package.json`
 *     and `electron-builder.enterprise.json`). The pre-v1 builds shipped
 *     `com.leeadman.app`; users of that build need a one-time manual
 *     download of the new Cadence DMG. The data-migration code below
 *     copies their `Leeadman/` userData into `Cadence/` automatically
 *     on first launch so they don't lose anything in the move. After
 *     v1 the appId is frozen — every subsequent release stays on
 *     `com.cadence.app` so `electron-updater` can hand out updates.
 */

const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  dialog,
  ipcMain,
  protocol,
  shell,
  session,
  safeStorage,
  powerMonitor,
  utilityProcess,
  globalShortcut,
} = require('electron');

// First of all: it may end this start (closedDoors.cjs).
require('./closedDoors.cjs').closeDoors({ app });
require('./openDialogFolder.cjs').reopenInLastFolder(dialog);

const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const https = require('https');
const os = require('os');
// Single source of truth for product-name strings (see also
// src/lib/appBranding.ts on the renderer side). If you find yourself
// editing this constant module please update BOTH copies.
const {
  APP_NAME,
  APP_NAME_LEGACY,
  APP_SLUG,
  APP_SLUG_LEGACY,
  LOG_TAG,
  DATA_FILE_PREFIX,
  DATA_FILE_PREFIX_LEGACY,
} = require('./branding.cjs');

const {
  initReminderSync,
  syncRemindersFromAppData,
  getReminderSyncStatus,
  requestReminderPermission,
  cancelReminderSlotsForItem,
  stopReminderSync,
} = require('./reminder/index.cjs');
const {
  initBackground,
  shouldStartHidden,
  applyInitialDock,
  attachWindowCloseHandler,
  hideWindowToBackground,
  markQuitting,
  isQuittingNow: isBackgroundQuitting,
  isClosingForUpdate,
  cancelQuitting: cancelBackgroundQuitting,
  revealDockThen,
  isActive: isLinuxBackgroundActive,
  destroyTray,
  getBackgroundStatus,
  setBackgroundSettings,
  getSettings: getBackgroundSettings,
  setSettings: setBackgroundSettingsV2,
  getPrefs: getBackgroundPrefs,
} = require('./background/index.cjs');
const { TRAY_ACTIONS } = require('./background/trayMenu.cjs');
const { createFocusSummaryStore } = require('./background/focusSummary.cjs');
const { createLockGate } = require('./lockGate.cjs');
const { createBetaChoice } = require('./updates/betaChoice.cjs');
const { createWhatsNewMark } = require('./updates/whatsNewMark.cjs');
const { createDesktopAgentAccess, listAgentAccessFiles } = require('./agentAccess/index.cjs');
const { START_FLAG, bundleOf, mayOpenForAgent } = require('./agentAccess/openForAgent.cjs');
const { createWindowRecovery } = require('./windowRecovery.cjs');
const { createPinGuard, UNREADABLE: PIN_UNREADABLE } = require('./pinGuard.cjs');
const { createCodeSafe } = require('./codeSafe/codeSafe.cjs');
const { createWayBack } = require('./wayBack.cjs');
const { createCaptureRelay } = require('./quickCapture/relay.cjs');
const { validateQuickCaptureResult } = require('./quickCapture/validation.cjs');
const { createQuickCaptureController } = require('./quickCapture/window.cjs');
const { createShortcutsController } = require('./shortcuts/index.cjs');
const { SHORTCUTS_FILENAME } = require('./shortcuts/prefs.cjs');
const { runGlobalShortcutAction, dispatchAppCommand } = require('./shortcuts/actions.cjs');
const { buildAppCommandMenuItems } = require('./shortcuts/menuItems.cjs');
const { createStickiesController, STICKIES_FILENAME } = require('./stickies/window.cjs');
const { createToggleRelay } = require('./stickies/relay.cjs');
const { createExternalFilesController, filePathsFromArgv } = require('./externalFiles/index.cjs');
const { createBackupStore, EXTERNAL_FILE_BACKUPS_DIRNAME } = require('./externalFiles/backups.cjs');
const { parseCadenceDeepLink, deepLinkToRendererPath } = require('./reminder/deepLink.cjs');
const { getBuildAppId } = require('./buildAppId.cjs');
const i18n = require('./i18n/index.cjs');
const { t, tc, tn, displayLocale } = i18n;
const { windowChromeOptions } = require('./windowChrome.cjs');
const {
  readWriteMeta,
  canCommitWriteGeneration,
  isFutureDataVersion,
  isValidSnapshotPayload,
} = require('./persistence/writeGeneration.cjs');
const { isCatastrophicEmptyOverwrite, isEveryRemovalAccountedFor } = require('./persistence/dataIntegrity.cjs');
const { decidePreSaveSnapshot } = require('./persistence/snapshotPolicy.cjs');
const { linkOrCopyFileSync } = require('./persistence/sidecarSnapshot.cjs');
const {
  captureFileFingerprints,
  fingerprintsUnchanged,
  unchangedPaths,
} = require('./persistence/committedState.cjs');
const {
  setSaveTimingsEnabled,
  isSaveTimingsEnabled,
  createSaveTimer,
  summarizeSaveTimings,
  readSaveTimings,
  clearSaveTimings,
} = require('./persistence/saveTimings.cjs');
const { createDurableJsonWriter } = require('./persistence/durableWrite.cjs');
const { writeAllSync } = require('./persistence/writeAllSync.cjs');
const { createStagedWriter } = require('./persistence/stagedWrite.cjs');
const { stageWriteBatch, commitWriteBatch } = require('./persistence/writeBatch.cjs');
const {
  isAsyncPersistEnabled,
  createPersistBridge,
} = require('./persistence/persistBridge.cjs');
const {
  isEncryptedEnvelope,
  isEncryptedFile,
  encryptPayload,
  decryptPayload,
  encryptBuffer,
  decryptBuffer,
} = require('./persistence/dataEnvelope.cjs');
const { stageRekey, commitStaged, discardStaged, finalizeStaged, hasStaged } = require('./persistence/sidecarRekey.cjs');
const {
  readPreviousKeys,
  adoptPreviousKey,
  opensList,
  stagePreviousKey,
  commitPreviousKey,
  discardPreviousKey,
  finalizePreviousKeys,
} = require('./persistence/keyHistory.cjs');
const { createInspectCache } = require('./persistence/inspectCache.cjs');
const {
  writeBackupArchive,
  inspectBackupFile,
  applyArchiveSidecars,
  looksLikeWorkspace,
  sweepStaleScratch,
} = require('./backupArchive.cjs');
const { unwrapStoredWorkspace, wrapCommitEnvelope } = require('./persistence/commitEnvelope.cjs');
const {
  splitWorkspaceForMonthlyShards,
  mergeMonthlyShardPartials,
  mergeBaseWithShards,
  mergeKeepsEveryBaseEntity,
  monthlyShardFilename,
  listMonthlyShardMonths,
  unwrapShardPayload,
  wrapShardPayload,
  backupSnapshotKey,
  backupShardFilename,
  baseCoreForShardMerge,
  countShardableEntities,
  shardRoundTripMatches,
  unionShardEntities,
  isMonthlyShardBackupFilename,
  resolveBackupSetBasePath,
  mergeWorkspaceFromBackupParts,
} = require('./persistence/monthlyShards.cjs');
const { initCrashReporting } = require('./crashReporting.cjs');
const { createQuitSave } = require('./quitSave.cjs');
const { createImportJournal } = require('./importJournal.cjs');
const { isMissing, readTextIfPresent } = require('./persistence/readIfPresent.cjs');
const { requirePolicyFeature, requireDataClassPolicy } = require('./ipc/policyGuard.cjs');
const {
  parseAllowedHosts,
  requireAiHost,
  guardAiGatewayRequest,
  parseAiPolicyFlags,
  parseGamesPolicyFlag,
  resolveHostedProviders,
  resolveAiSubFlag,
} = require('./ipc/aiHostPolicy.cjs');
const { createGatewayClient } = require('./aiGateway.cjs');
const {
  sanitizeAttachmentId,
  collectReferencedAttachmentIdsFromPayload,
} = require('./attachmentRefs.cjs');
const {
  FILE_MAX_BYTES,
  FILES_TOTAL_MAX_BYTES,
  UNUSED_RECORD_NAME,
  isFileAttachmentId,
  safeFileName,
  isOpenable,
  settleUnusedFiles,
  mayBeSealed,
  createFileCopies,
} = require('./fileAttachments.cjs');
const { createPlainImageCopies } = require('./plainImageCopies.cjs');
const { createKeySalts } = require('./keySalts.cjs');
const { createEarlierPassword, describeFile } = require('./earlierPassword.cjs');
const {
  checkOpenableNoteFile,
  checkSaveTargetFree,
  decodeNoteFileText,
  validateToolSavePayload,
  pickSaveVariant,
} = require('./noteFileIo.cjs');
const {
  NOTE_HISTORY_DIRNAME,
  noteHistoryRootForUser,
  isHistoryLeftover,
  initNoteHistory,
  appendNoteRevision,
  keepVersionBeforeAgent,
  listNoteRevisions,
  readNoteRevision,
  relistNoteRevision,
  purgeNoteHistory,
  snapshotNoteHistoryForUser,
  pairedNoteHistoryBackupDir,
  importNoteHistoryFromDir,
  exportNoteHistoryToDir,
  exportNoteHistoryToDirAsync,
  collectReferencedAttachmentsFromNoteHistory,
  countNoteHistoryRevisions,
  upgradeNoteHistoryToEncryptedAsync,
  listNoteHistoryFiles,
} = require('./noteHistory.cjs');
const {
  RECOVERY_CODE_COUNT,
  generateRecoveryCodes,
  isRecoveryEnvelope,
  wrapRecoverySecret,
  unwrapRecoverySecret,
} = require('./accountRecovery.cjs');
const {
  readPrefs: readDailyBackupPrefs,
  writePrefs: writeDailyBackupPrefs,
  normalizePrefs: normalizeDailyBackupPrefs,
  maybeRunDailyBackupMirror,
  prefsAfterChoosingMirrorDir,
  dailyBackupDue,
  listDailyMirrorFolders,
} = require('./dailyBackupMirror.cjs');
const { getRetentionState, changeRetention } = require('./backupRetention.cjs');
const { newestSetHolds, pruneSnapshotDir, readSnapshotPrefs } = require('./persistence/snapshotRetention.cjs');

/** Atomic + fsync'd JSON write. See persistence/durableWrite.cjs for the why. */
const writeJsonText = createDurableJsonWriter({ fs, path });

/**
 * The same durable write, split so the expensive half can run elsewhere.
 * See persistence/stagedWrite.cjs — only `commit` makes bytes visible, and it
 * is only ever called from this process.
 */
const stagedWriter = createStagedWriter({ fs, path });

/**
 * Workspace saves are the one place where this process does hundreds of
 * milliseconds of synchronous crypto and fsync work. Because the main process
 * is also the one routing keyboard events to the renderer, that work is felt
 * directly as typing lag. Behind `CADENCE_ASYNC_PERSIST=1` the encrypt / write
 * / fsync / verify half moves to a utility process; the guards, the write
 * generation and the final rename all stay here.
 *
 * Off by default. When on and anything at all goes wrong with the child, the
 * save is written in-process exactly as it always has been.
 */
let persistBridge = null;

function getPersistBridge() {
  if (!isAsyncPersistEnabled(process.env)) return null;
  if (!persistBridge) {
    persistBridge = createPersistBridge({
      fork: () => utilityProcess.fork(path.join(__dirname, 'persistence', 'persistWorker.cjs')),
    });
  }
  return persistBridge;
}

/**
 * Bumped by every write that reached the commit stage, per user.
 *
 * An out-of-process batch is staged against the workspace as it was when the
 * save started. If anything else writes for that user in the meantime — a
 * synchronous exit flush, a restore, an import — the staged bytes are stale
 * and committing them would undo the newer write. Comparing this counter
 * before the rename is what makes that impossible.
 */
const writeEpochByUser = new Map();

function bumpWriteEpoch(userId) {
  writeEpochByUser.set(userId, (writeEpochByUser.get(userId) ?? 0) + 1);
}

/** Namespaces one save's tmp files so overlapping batches never share a path. */
let writeTokenCounter = 0;

/**
 * Users whose workspace is currently being restored after a failed write.
 * Guards `rollbackToPreSaveState` against recursing into itself when the
 * rollback write fails for the same reason the original write did.
 */
const rollingBackUsers = new Set();

/**
 * Delete staged tmp files no save will ever commit.
 *
 * A worker that dies between the fsync and the reply leaves its tmp behind.
 * It is inert — nothing reads a `.tmp` — but without a sweep they accumulate,
 * and each one is a full copy of the workspace. Only files from a previous run
 * are touched: an in-flight batch is minutes younger than this check.
 */
function sweepOrphanStagedWrites() {
  try {
    const userData = app.getPath('userData');
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const name of fs.readdirSync(userData)) {
      if (!/\.tmp$/.test(name) || !name.startsWith(`${DATA_FILE_PREFIX}-data-`)) continue;
      const orphan = path.join(userData, name);
      // Per-file: one leftover that vanishes between the listing and the stat
      // must not abandon the rest of the sweep, or a single racing entry would
      // strand every other orphan — each a full copy of the workspace.
      try {
        if (fs.statSync(orphan).mtimeMs > cutoff) continue;
        fs.unlinkSync(orphan);
      } catch (err) {
        console.warn('[cadence] could not remove staged write leftover', orphan, err);
      }
    }
  } catch (err) {
    console.warn('[cadence] could not sweep staged write leftovers', err);
  }
}

/** Reject IPC saves larger than this cap (defence against OOM). */
const MAX_SAVE_PAYLOAD_BYTES = 25 * 1024 * 1024;

if (process.platform === 'win32') {
  app.setAppUserModelId(getBuildAppId());
}

// ---------- Dev / prod data isolation + one-shot legacy migration --------------
//
// Production builds keep their data at `~/Library/Application Support/Cadence/`
// (derived from `app.getName()` which now resolves to "Cadence"). Dev builds
// (`npm run dev`) use a separate `Cadence (Dev)/` directory so they can never
// read, write or corrupt the data of the installed app.
//
// One-shot rename migration: pre-rename builds wrote everything to
// `~/Library/Application Support/Leeadman/` (and `Leeadman (Dev)/` for dev).
// On the FIRST launch after the rename we detect that folder and copy its
// contents into the new Cadence folder, renaming `leeadman-*.json` files to
// `cadence-*.json` on the way. We leave the legacy folder in place as a
// safety net — the user can delete it manually once they're happy.
//
// The decision MUST happen before any of our `app.getPath` calls or Electron
// will cache the resolved path for the rest of the process.
const IS_DEV = !!process.env.VITE_DEV_SERVER_URL;
app.setName(IS_DEV ? `${APP_NAME} (Dev)` : APP_NAME);

/** Tests and smoke runs: this start uses a data folder of its own. */
let dataDirOverridden = false;
/** An assistant asked while Cadence was closed, and its helper opened it: nobody is looking (agentAccess/openForAgent.cjs). */
const OPENED_FOR_AGENT = process.platform === 'darwin' && process.argv.includes(START_FLAG);
/** Set once the main window was on screen. Until then a start by an assistant decides nothing the user should see first. */
let windowSeen = false;
const startedUnseen = () => OPENED_FOR_AGENT && !windowSeen;

// Custom protocol for rich-text image sidecars (`cadence-attachment://…`).
// Must be registered before `app.ready` so `<img src>` loads work in the renderer.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cadence-attachment',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
{
  const appDataDir = app.getPath('appData');
  const legacyDir = path.join(appDataDir, IS_DEV ? `${APP_NAME_LEGACY} (Dev)` : APP_NAME_LEGACY);
  // Tests and smoke runs of a packaged build name their own data folder; nothing else sets this. A relative path
  // is ignored: it would land wherever the app happened to be started.
  const overrideDir = process.env.CADENCE_USER_DATA_DIR;
  const overridden = !!overrideDir && path.isAbsolute(overrideDir);
  const newDir = overridden ? overrideDir : path.join(appDataDir, IS_DEV ? `${APP_NAME} (Dev)` : APP_NAME);
  dataDirOverridden = overridden;

  // Before anything is read or moved, and before the single instance lock (openForAgent.cjs says why).
  if (OPENED_FOR_AGENT && !mayOpenForAgent({ dataDir: newDir, accountsFile: `${DATA_FILE_PREFIX}-accounts.json` })) process.exit(0);

  try {
    fs.mkdirSync(newDir, { recursive: true });
  } catch {
    /* fs.mkdirSync on a path the OS refuses is non-recoverable; Electron
       will surface a clearer error below if userData turns out to be
       unwritable. */
  }
  app.setPath('userData', newDir);

  // Migration guard: only copy if the LEGACY folder exists AND the NEW folder
  // doesn't already have a Cadence-prefixed accounts file. The accounts file
  // is the most-likely-to-exist file in any non-empty workspace, so its
  // presence is a good "we've already migrated, leave it alone" signal.
  const newAccountsFile = path.join(newDir, `${DATA_FILE_PREFIX}-accounts.json`);
  if (!overridden && fs.existsSync(legacyDir) && !fs.existsSync(newAccountsFile)) {
    try {
      migrateLegacyUserData(legacyDir, newDir);
      console.log(LOG_TAG, 'migrated legacy data from', legacyDir, '->', newDir);
    } catch (err) {
      console.warn(LOG_TAG, 'legacy data migration failed (continuing with empty workspace)', err);
    }
  }
}

/**
 * Recursive copy from a pre-rename `Leeadman/` folder into the new
 * `Cadence/` folder, renaming any `leeadman-*` filename to `cadence-*`.
 * Idempotent on a per-file basis (skips files that already exist at the
 * target) so a partial / interrupted migration can be re-run safely.
 */
function migrateLegacyUserData(legacyDir, newDir) {
  const entries = fs.readdirSync(legacyDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(legacyDir, entry.name);
    const renamed =
      entry.name.startsWith(`${DATA_FILE_PREFIX_LEGACY}-`) || entry.name === `${DATA_FILE_PREFIX_LEGACY}-data.json`
        ? `${DATA_FILE_PREFIX}-${entry.name.slice(DATA_FILE_PREFIX_LEGACY.length + 1)}`
        : entry.name;
    const dstPath = path.join(newDir, renamed);
    if (entry.isDirectory()) {
      try {
        fs.mkdirSync(dstPath, { recursive: true });
      } catch (err) {
        console.warn(LOG_TAG, 'migrate: mkdir failed for', dstPath, err);
        continue;
      }
      migrateLegacyUserData(srcPath, dstPath);
    } else if (entry.isFile() && !fs.existsSync(dstPath)) {
      try {
        fs.copyFileSync(srcPath, dstPath, fs.constants.COPYFILE_EXCL);
      } catch (err) {
        console.warn(LOG_TAG, 'migrate: copy failed for', srcPath, '->', dstPath, err);
      }
    }
  }
}

// ---------- Single instance ----------------------------------------------------

let mainWindow = null;
/** @type {string | null} */
let pendingDeepLinkPath = null;
/** @type {{ kind: string; itemId: string } | null} */
let pendingDeepLinkParsed = null;

// ---------- Lock gate, menu bar, quick capture -------------------------------------
//
// The PIN lock lives in the renderer; `lockGate` mirrors it here so the menu bar menu and the quick capture
// window show or accept content only while the app is signed in and unlocked (electron/lockGate.cjs).

// Which PIN applies. Deleting, damaging or replacing the PIN file does not change the answer (electron/pinGuard.cjs).
const pinGuard = createPinGuard({
  fs,
  pinFile: () => authPath(),
  plainKeyFile: (uid) => keyCachePath(uid),
  sealedFile: (uid) => pinSealPath(uid),
  accounts: () => accountIdsOnDevice(),
  opensData: (uid, key) => {
    try {
      return decryptPayload(fs.readFileSync(dataPathForUser(uid), 'utf8'), key) != null;
    } catch {
      return false;
    }
  },
  liveKey: (uid) => {
    const key = dataKeys.get(uid);
    const accounts = readAccounts();
    // Unknown whether this account may be remembered: only a key that is cached already is kept.
    return key && !accounts.unreadable && getUserRememberMe(accounts.users.find((u) => u.id === uid)) ? key : null;
  },
  writePinFile: ({ salt, hash }) => writeJsonSafe(authPath(), { salt, hash }),
  canSeal: () => isKeyCacheAvailable(),
  seal: (text) => safeStorage.encryptString(text),
  unseal: (bytes) => safeStorage.decryptString(bytes),
});

const lockGate = createLockGate({
  readSessionUserId: () => readSessionUserId(),
  readPinEnabled: () => pinStatus().enabled,
});

/** The PIN state of the signed-in account. The first call of the process decides which account that is. */
function pinStatus() {
  if (!pinGuard.isBound()) pinGuard.bind(readSessionFile());
  return pinGuard.status();
}

/**
 * PIN actions apply to the account the app opened with. When the session file was edited underneath, none of
 * them run: another account's password must not lift this account's lock.
 * @returns {{ ok: false; error: string } | null}
 */
function refuseIfSessionMoved() {
  pinStatus();
  if (pinGuard.isBoundTo(readSessionFile())) return null;
  return { ok: false, error: t('The signed-in account changed outside Cadence. Quit and reopen Cadence, then try again.') };
}

/** A function, not a constant: the error is read in the language of the moment. */
const pinUnreadableReply = () => ({
  ok: false,
  needsAccountPassword: true,
  error: t('The PIN saved on this device cannot be read. Remove it with your account password.'),
});
const trayFocusSummary = createFocusSummaryStore(lockGate);
/** Whether the signed-in account's notes are encrypted (reported by the main renderer), for a quick capture hint. */
let quickCaptureNotesEncrypted = false;
const captureRelay = createCaptureRelay({
  newId: () => crypto.randomUUID(),
  // A capture belongs to the account signed in at submit; a switch before it is sent or answered refuses it.
  currentAccount: () => readSessionUserId(),
  timeoutMs: 10_000,
  send: (payload) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return false;
    mainWindow.webContents.send('quick-capture:create', payload);
    return true;
  },
});
lockGate.subscribe((state) => {
  if (state.contentAllowed) return;
  trayFocusSummary.clear();
  quickCaptureNotesEncrypted = false;
  captureRelay.failAll('locked');
});

function isMainWindowSender(sender) {
  return !!mainWindow && !mainWindow.isDestroyed() && sender === mainWindow.webContents;
}

/** In "menu bar only" mode the Dock icon comes back first; the window is shown once it is there. */
function showMainWindow() {
  revealDockThen(() => {
    // The Open/hide shortcut may have hidden the app (app.hide()); unhide it before showing a window.
    if (process.platform === 'darwin' && typeof app.show === 'function') app.show();
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else {
      createWindow();
    }
  });
}

/** Opens a renderer route from the menu bar. A window created here picks the path up on its first load. */
function openPathInMainWindow(routePath) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingDeepLinkPath = routePath;
    revealDockThen(() => {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow();
      else flushPendingDeepLink();
    });
    return;
  }
  deliverDeepLinkPath(routePath);
}

/**
 * The quit was agreed and the windows are being closed. Electron ends the app (or installs the update) when the last
 * one is gone, and a second quit does nothing by then, so a window opened now would keep Cadence running for good.
 */
function windowsClosing() {
  return appQuittingConfirmed || isClosingForUpdate();
}

/** Quick capture needs the main renderer (the only writer); with no window, load one without showing it. */
function ensureMainRendererForCapture() {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow({ startHidden: true });
}

const quickCapture = createQuickCaptureController({
  gate: lockGate,
  relay: captureRelay,
  ensureMainRenderer: ensureMainRendererForCapture,
  isQuitting: () => appQuittingConfirmed || isBackgroundQuitting(),
  windowsClosing,
  getHints: () => ({ notesEncrypted: quickCaptureNotesEncrypted }),
  // A quit held for the quick capture window's question goes on, after a save or a discard, through the
  // normal path: `before-quit` then asks the main window to flush, exactly as for any other quit.
  onQuitResume: () => requestQuitFromBackground(),
  // `holdQuitForQuickCapture` already undid the quit state; again here in case anything set it since.
  onQuitCancelled: () => cancelBackgroundQuitting(),
});

/**
 * `before-quit`, ahead of the main window flush: the quick capture window has unsaved text, so the quit
 * waits for the user's answer there. Until then the app is not quitting (the tray Quit marked it already),
 * so hide-on-close and the quick capture window's own close question keep working.
 * @returns {boolean} true when the quit was held; the caller prevents it.
 */
function holdQuitForQuickCapture() {
  if (!quickCapture.holdQuit()) return false;
  cancelBackgroundQuitting();
  return true;
}

// ---------- Desktop sticky notes (macOS) ----------------------------------------------
//
// One small window per pinned note (electron/stickies/). Content comes from the main renderer only while the
// lock gate is open; a task tick goes back to it through `stickyToggleRelay`. Placement lives in
// userData/stickies.json (machine settings, no workspace data).

const stickyToggleRelay = createToggleRelay({
  newId: () => crypto.randomUUID(),
  currentAccount: () => readSessionUserId(),
  timeoutMs: 10_000,
  send: (payload) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return false;
    mainWindow.webContents.send('stickies:toggle-task', payload);
    return true;
  },
});

const stickies = createStickiesController({
  platform: process.platform,
  BrowserWindow,
  // The screen module cannot be used before the app's `ready` event; the controller asks for it lazily.
  getScreen: () => require('electron').screen,
  isPackaged: () => app.isPackaged,
  gate: lockGate,
  fs,
  filePath: () => path.join(app.getPath('userData'), STICKIES_FILENAME),
  relay: stickyToggleRelay,
  requestContent: (noteIds) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return false;
    mainWindow.webContents.send('stickies:request-content', { noteIds });
    return true;
  },
  ensureMainRenderer: ensureMainRendererForCapture,
  openNoteInMain: (noteId) => openPathInMainWindow(`/notes?id=${encodeURIComponent(noteId)}`),
  windowsClosing,
});
lockGate.subscribe((state) => stickies.onGateChange(state));

// ---------- File mode: files opened from Finder ------------------------------------
//
// .md / .markdown / .txt from Finder (`open-file`), a second instance's command line or File > Open File…,
// edited in place in the main window (electron/externalFiles/). Paths stay in main; the renderer gets ids.
// Backups of the file's previous bytes: userData/external-file-backups/<account>/, sealed with the account key.
// They live only while the file is open (owner decision 2026-12-20): deleted on close, sign-out, account
// switch and quit, and swept at start-up; a folder whose write never verified is kept (backups.cjs).

const externalFileBackups = createBackupStore({
  fs,
  rootDir: () => path.join(app.getPath('userData'), EXTERNAL_FILE_BACKUPS_DIRNAME),
  getKey: (uid) => dataKeys.get(uid) || null,
  getPreviousKeys: (uid) => previousKeysFor(uid),
  // An encrypted account (encSalt) can be signed in with no key in memory (account:session, no data file
  // yet): its backups must then not be written in plain bytes. No account record counts as encrypted.
  requiresSeal: (uid) => {
    const account = readAccounts().users.find((x) => x.id === uid);
    return !account || (typeof account.encSalt === 'string' && !!account.encSalt);
  },
});

const externalFiles = createExternalFilesController({
  fs,
  gate: lockGate,
  currentAccount: () => readSessionUserId(),
  backups: externalFileBackups,
  dialog,
  shell,
  getMainWindow: () => mainWindow,
  isMainWindowSender,
  showMainWindow,
  // Import as a note is an import: the same policy as File > Open document as a new note.
  importBlocked: () => requirePolicyFeature('dataExport', isFeatureAllowed),
  // Same as the quick capture window: a held quit goes on through `before-quit` and the normal flush.
  onQuitResume: () => requestQuitFromBackground(),
  onQuitCancelled: () => cancelBackgroundQuitting(),
});
lockGate.subscribe(() => externalFiles.onGateChange());

// ---------- Agent access: AI agents reading the lists the user opened (macOS) ----------
//
// A local socket, the five read tools and the `cadence` command (electron/agentAccess/). The main window filters and
// masks; main checks the lock, the PIN and the user's yes before and after. Nothing here writes workspace data.

/**
 * Shows the main window for a question on it. A sheet needs its window on screen: without one, macOS message boxes
 * block the app and cannot be taken down.
 * @returns {Promise<boolean>} whether it is on screen
 */
async function bringUpForQuestion(win) {
  showMainWindow();
  for (let i = 0; i < 30 && !win.isDestroyed() && !win.isVisible(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !win.isDestroyed() && win.isVisible();
}

/**
 * A yes/no question as a sheet on the main window. "Don't allow" is the default button, so a key pressed in another
 * app at that moment allows nothing.
 * @returns {Promise<boolean | null>} null when it could not be shown
 */
async function askAboutAgent(question, signal) {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  // Quitting: the window is saving its last edits and must be free to close.
  if (appQuittingConfirmed || quitSave.isWaiting()) return null;
  const win = mainWindow;
  const wasHidden = !win.isVisible() || win.isMinimized();
  if (!(await bringUpForQuestion(win)) || signal.aborted) return null;
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    message: question.title,
    detail: question.detail,
    buttons: [t("Don't allow"), question.yes],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    signal,
  });
  // The window came forward only for the question: back to the app the user was in. Not when the question was taken
  // down: quitting does that, and may be asking about unsaved text in this window.
  if (wasHidden && !signal.aborted && !win.isDestroyed()) {
    hideWindowToBackground(win, () => BrowserWindow.getAllWindows().some((w) => w !== win && !w.isDestroyed() && w.isVisible()));
  }
  return response === 1;
}

/** The PIN check the settings screen's agent access calls use, on the same attempt budget as unlocking. */
function verifyPinForAgentAccess(pin) {
  const gate = checkAuthThrottle('pin');
  if (!gate.allowed) return { ok: false, error: authLockoutMessage(gate.retryAfterMs) };
  const moved = refuseIfSessionMoved();
  if (moved) return moved;
  const saved = pinGuard.currentPin();
  if (!saved || saved === PIN_UNREADABLE) return { ok: false, error: pinUnreadableReply().error };
  const safe = normalizePin(pin);
  let matches = false;
  try {
    const got = hashWithSalt(safe, saved.salt);
    const expected = Buffer.from(saved.hash, 'hex');
    matches = !!safe && got.length === expected.length && crypto.timingSafeEqual(got, expected);
  } catch {
    matches = false;
  }
  if (!matches) {
    recordAuthFailure('pin');
    return { ok: false, error: t('Incorrect PIN.') };
  }
  clearAuthFailures('pin');
  return { ok: true };
}

const agentAccess = createDesktopAgentAccess({
  platform: process.platform,
  dataDir: () => app.getPath('userData'),
  homeDir: () => app.getPath('home'),
  helperPath: () =>
    app.isPackaged
      ? path.join(path.dirname(process.execPath), 'helpers', 'cadence-agent')
      : path.join(__dirname, 'agentAccess', 'native', 'cadence-agent'),
  version: () => app.getVersion(),
  isPackaged: () => app.isPackaged,
  // A build in development, or a data folder of its own, would open the wrong Cadence.
  opensForAgents: () => app.isPackaged && !dataDirOverridden && getBackgroundPrefs().openForAgents,
  appBundle: () => bundleOf(process.execPath),
  currentAccount: () => readSessionUserId(),
  gate: lockGate,
  featureAllowed: () => isFeatureAllowed('agentAccess'),
  pinIsSet: () => pinStatus().enabled,
  verifyPin: verifyPinForAgentAccess,
  getKey: (uid) => dataKeys.get(uid) || null,
  seal: (text, key) => encryptPayload(text, key),
  open: (text, key) => decryptPayload(text, key),
  writeFile: (file, bytes) => writeBinaryFile(file, bytes),
  keepNoteVersion: (uid, note, after) => keepVersionBeforeAgent(uid, note, after).ok === true,
  newId: () => crypto.randomUUID(),
  sendToMain: (channel, payload) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return false;
    mainWindow.webContents.send(channel, payload);
    return true;
  },
  // Only Cursor's own install link goes out here (electron/agentAccess/connect/agents.cjs).
  openLink: async (url) => {
    if (!url.startsWith('cursor://')) throw new Error('unexpected link');
    await shell.openExternal(url);
  },
  showQuestion: askAboutAgent,
  log: (message) => console.log('[cadence]', message),
});
lockGate.subscribe(() => agentAccess.refresh());

/** Recovery codes the user chose to keep on this Mac, behind Touch ID or the Mac password. */
const codeSafe = createCodeSafe({
  fs,
  platform: process.platform,
  helperPath: () =>
    app.isPackaged
      ? path.join(path.dirname(process.execPath), 'helpers', 'cadence-keysafe')
      : path.join(__dirname, 'codeSafe', 'native', 'cadence-keysafe'),
  fileFor: (uid) => path.join(app.getPath('userData'), `${DATA_FILE_PREFIX}-codesafe-${uid}.json`),
  writeFile: (file, text) => writeJsonText(file, text),
});

/** Whether the account could still be opened if its password were forgotten. */
const wayBack = createWayBack({
  fs,
  fileFor: (uid) => path.join(app.getPath('userData'), `${DATA_FILE_PREFIX}-wayback-${uid}.json`),
  writeFile: (file, text) => writeJsonText(file, text),
});

/**
 * `before-quit`, after the quick capture check and ahead of the main window flush: a file-mode editor has
 * unsaved text, so the quit waits for the renderer's Save / Don't save / Cancel.
 * @returns {boolean} true when the quit was held; the caller prevents it.
 */
function holdQuitForExternalFiles() {
  if (!externalFiles.holdQuit()) return false;
  cancelBackgroundQuitting();
  return true;
}

function getTrayMenuState() {
  const state = lockGate.getState();
  return {
    signedIn: state.signedIn,
    contentAllowed: state.contentAllowed,
    showFocusInMenu: getBackgroundPrefs().showFocusInMenu,
    focusItems: state.contentAllowed ? trayFocusSummary.get() : [],
    accelerators: {
      quickNote: shortcuts.registeredGlobalAccelerator('quickNote'),
      newTask: shortcuts.registeredGlobalAccelerator('newTask'),
      toggleCadence: shortcuts.registeredGlobalAccelerator('toggleCadence'),
      toggleStickies: shortcuts.registeredGlobalAccelerator('toggleStickies'),
    },
    stickies: stickies.menuState(),
    agentAccess: { on: agentAccess.isOn(), paused: agentAccess.isPaused(), waiting: agentAccess.isWaiting() },
  };
}

/** Show or hide every sticky note; while locked or signed out the main window comes forward instead. */
function toggleStickiesOrShowMain() {
  if (stickies.toggle() === 'locked') showMainWindow();
}

/** The gate is checked again at click time: the menu may have been built before the app locked. */
function handleTrayAction(action, payload) {
  switch (action) {
    case TRAY_ACTIONS.QUICK_NOTE:
    case TRAY_ACTIONS.NEW_TASK:
      if (lockGate.contentAllowed()) quickCapture.open(action === TRAY_ACTIONS.NEW_TASK ? 'task' : 'note');
      else showMainWindow();
      return;
    case TRAY_ACTIONS.OPEN_FOCUS_ITEM:
      if (lockGate.contentAllowed() && payload && typeof payload.itemId === 'string' && payload.itemId) {
        openPathInMainWindow(`/todos?focus=${encodeURIComponent(payload.itemId)}`);
      } else {
        showMainWindow();
      }
      return;
    case TRAY_ACTIONS.OPEN_PLANNING:
      if (lockGate.contentAllowed()) openPathInMainWindow('/planning');
      else showMainWindow();
      return;
    case TRAY_ACTIONS.OPEN_SETTINGS:
      openPathInMainWindow('/settings');
      return;
    case TRAY_ACTIONS.TOGGLE_STICKIES:
      toggleStickiesOrShowMain();
      return;
    case TRAY_ACTIONS.FOCUS_STICKY:
      if (lockGate.contentAllowed() && payload && typeof payload.itemId === 'string' && payload.itemId) {
        stickies.focusSticky(payload.itemId);
      } else {
        showMainWindow();
      }
      return;
    case TRAY_ACTIONS.TOGGLE_AGENT_ACCESS:
      agentAccess.setPaused(!agentAccess.isPaused());
      return;
    case TRAY_ACTIONS.QUIT:
      requestQuitFromBackground();
      return;
    case TRAY_ACTIONS.OPEN_APP:
    default:
      showMainWindow();
  }
}

// ---------- Keyboard shortcuts ------------------------------------------------------
//
// Global shortcuts (macOS) and the app menu's accelerators (electron/shortcuts/). Overrides live in
// userData/shortcuts.json, a settings file read before unlock; no workspace data.

function isMainWindowFrontmost() {
  return (
    !!mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible() &&
    !mainWindow.isMinimized() &&
    mainWindow.isFocused()
  );
}

/** A pressed global shortcut. Quick note / task take the same path as the menu bar items. */
function handleGlobalShortcut(id) {
  runGlobalShortcutAction(id, {
    contentAllowed: () => lockGate.contentAllowed(),
    openQuickCapture: (kind) => handleTrayAction(kind === 'task' ? TRAY_ACTIONS.NEW_TASK : TRAY_ACTIONS.QUICK_NOTE),
    showMainWindow,
    hideMainWindow: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const main = mainWindow;
      hideWindowToBackground(main, () =>
        BrowserWindow.getAllWindows().some((w) => w !== main && !w.isDestroyed() && w.isVisible()),
      );
    },
    isMainWindowFrontmost,
    openPath: (routePath) => openPathInMainWindow(routePath),
    toggleStickies: () => stickies.toggle(),
  });
}

/**
 * An app menu item: the main window comes forward and its renderer gets `app:command` { id }. With no main
 * window the command is not kept: a new window starts at sign-in or the lock screen, where it would be
 * ignored anyway.
 */
function sendAppCommand(id) {
  // File > Open File… shows main's own dialog; the renderer never names the path.
  if (id === 'openFile') {
    void externalFiles.openFromMenu();
    return;
  }
  dispatchAppCommand(id, {
    contentAllowed: () => lockGate.contentAllowed(),
    showMainWindow,
    send: (commandId) => {
      if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
      const wc = mainWindow.webContents;
      const deliver = () => {
        if (!wc.isDestroyed()) wc.send('app:command', { id: commandId });
      };
      if (wc.isLoading()) wc.once('did-finish-load', deliver);
      else deliver();
    },
  });
}

const shortcuts = createShortcutsController({
  platform: process.platform,
  fs,
  filePath: () => path.join(app.getPath('userData'), SHORTCUTS_FILENAME),
  getGlobalShortcut: () => globalShortcut,
  onGlobalAction: handleGlobalShortcut,
  onAppBindingsChanged: () => buildMenu(),
  // shortcuts:set / shortcuts:reset change settings only while the app is signed in and unlocked.
  contentAllowed: () => lockGate.contentAllowed(),
});

/** Same quit path the Linux tray always used: before-quit still asks the renderer to flush. */
function requestQuitFromBackground() {
  markQuitting();
  app.quit();
}

function deliverDeepLinkPath(path) {
  if (!path || typeof path !== 'string') return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    // Sent now (the renderer is there either way); the window comes forward once the Dock icon is back.
    try {
      mainWindow.webContents.send('app:deepLink', { path });
    } catch {
      /* ignore */
    }
    revealDockThen(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      try {
        // Unhide the app if the Open/hide shortcut hid it (app.hide()).
        if (process.platform === 'darwin' && typeof app.show === 'function') app.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      } catch {
        /* ignore */
      }
    });
    return;
  }
  pendingDeepLinkPath = path;
}

const CONNECT_LINK_PAUSE_MS = 30_000;
let lastConnectLinkAt = -Infinity;

/**
 * `cadence://connect?agent=codex`: an agent asked for the connect wizard. Any website or program can open this link,
 * so it only shows the window and names one known agent. Nothing is kept for later: while Cadence starts or is locked,
 * the user sees that and no more. Opened again and again, it does nothing for a while.
 */
function offerAgentConnection(agent) {
  if (process.platform !== 'darwin' || !mainWindow || mainWindow.isDestroyed() || !isFeatureAllowed('agentAccess')) return;
  const at = performance.now();
  if (at - lastConnectLinkAt < CONNECT_LINK_PAUSE_MS) return;
  lastConnectLinkAt = at;
  showMainWindow();
  if (lockGate.contentAllowed()) mainWindow.webContents.send('agent-access:connect-asked', agent);
}

function deliverDeepLink(url) {
  const parsed = parseCadenceDeepLink(url);
  if (!parsed) return;
  if (parsed.kind === 'connect') {
    offerAgentConnection(parsed.agent);
    return;
  }
  const uid = readSessionUserId();
  const data = uid ? readUserData(uid) : null;
  const path = deepLinkToRendererPath(parsed, data);
  if (path) {
    pendingDeepLinkParsed = null;
    deliverDeepLinkPath(path);
    return;
  }
  pendingDeepLinkParsed = parsed;
}

function flushPendingDeepLink() {
  const uid = readSessionUserId();
  const data = uid ? readUserData(uid) : null;
  if (pendingDeepLinkParsed && data) {
    const path = deepLinkToRendererPath(pendingDeepLinkParsed, data);
    if (path) {
      pendingDeepLinkParsed = null;
      deliverDeepLinkPath(path);
      return;
    }
  }
  if (!pendingDeepLinkPath) return;
  const path = pendingDeepLinkPath;
  pendingDeepLinkPath = null;
  deliverDeepLinkPath(path);
}

if (process.platform === 'darwin') {
  app.on('open-url', (event, url) => {
    event.preventDefault();
    deliverDeepLink(url);
  });
  // Electron docs: listen early, before `ready`; a file dropped on the Dock or opened from Finder before the
  // app is up arrives here. The controller keeps it in memory until the app is ready and unlocked.
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    externalFiles.openPath(filePath);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', (_event, commandLine) => {
  // An assistant asked at the moment the user opened Cadence: nothing to bring forward.
  if (commandLine.includes(START_FLAG)) return;
  const url = commandLine.find((arg) => typeof arg === 'string' && arg.startsWith('cadence://'));
  if (url) deliverDeepLink(url);
  // Windows / Linux "Open with": the file comes on the second instance's command line.
  for (const filePath of filePathsFromArgv(commandLine, fs)) externalFiles.openPath(filePath);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

// ---------- Data paths ---------------------------------------------------------

// File names. The "single-user" legacy filename is what the very first
// pre-accounts builds wrote (no userId in the name); we still recognise it
// on login as a migration source. The other three files use the
// `${DATA_FILE_PREFIX}-` prefix from the branding module so a future rename
// is a one-constant change.
const LEGACY_SINGLEUSER_DATA_FILENAME = `${DATA_FILE_PREFIX_LEGACY}-data.json`;
const ACCOUNTS_FILENAME = `${DATA_FILE_PREFIX}-accounts.json`;
const SESSION_FILENAME = `${DATA_FILE_PREFIX}-session.json`;
const AUTH_FILENAME = 'auth-lock.json';
const BACKUPS_DIRNAME = 'backups';
const ATTACHMENTS_DIRNAME = 'attachments';
/**
 * Per-user file holding the data-encryption key wrapped by Electron's
 * `safeStorage` (which delegates to the OS Keychain on macOS, DPAPI on
 * Windows, and libsecret on Linux). Lets us resume an encrypted session
 * across app restarts without asking the user for their password again —
 * the original "every restart logs me out" UX bug.
 *
 * Threat model: the bytes on disk are useless without the OS-protected
 * key, so taking just the data files off the device leaks nothing extra.
 * On Linux without libsecret `safeStorage.isEncryptionAvailable()`
 * returns false; we refuse to persist a plaintext key in that case and
 * the user falls back to the previous behaviour (re-login on restart).
 *
 * Filename uses the user id (uuid) so multiple accounts on the same
 * machine each have their own opt-in/out without leaking state.
 */
const KEY_CACHE_FILENAME_PREFIX = `${DATA_FILE_PREFIX}-keycache-`;
/**
 * Tiny sidecar file that remembers when the auto-updater last successfully
 * pinged GitHub Releases. Lives next to the other user-data files so it
 * roams with the rest of the workspace state. Schema:
 *   { lastCheckedAt: number }   — epoch ms
 *
 * It exists so a fast quit-relaunch cycle (or a Settings → "Check for
 * updates" tap immediately after launch) doesn't keep firing fresh
 * network requests. Loss / corruption is harmless: it just falls back
 * to "never checked", which forces an immediate retry.
 */
const UPDATE_STATE_FILENAME = `${DATA_FILE_PREFIX}-update-state.json`;
function legacyDataPath() {
  return path.join(app.getPath('userData'), LEGACY_SINGLEUSER_DATA_FILENAME);
}

function dataPathForUser(userId) {
  return path.join(app.getPath('userData'), `${DATA_FILE_PREFIX}-data-${userId}.json`);
}

function monthlyShardPathForUser(userId, monthKey) {
  return path.join(
    app.getPath('userData'),
    monthlyShardFilename(DATA_FILE_PREFIX, userId, monthKey),
  );
}

function listMonthlyShardPathsForUser(userId) {
  const userData = app.getPath('userData');
  return listMonthlyShardMonths(userData, DATA_FILE_PREFIX, userId).map((monthKey) => ({
    monthKey,
    path: monthlyShardPathForUser(userId, monthKey),
  }));
}

/** Every file that makes up this user's workspace on disk. */
function workspaceFilePathsForUser(userId) {
  return [
    dataPathForUser(userId),
    ...listMonthlyShardPathsForUser(userId).map(({ path: shardPath }) => shardPath),
  ];
}

/**
 * What this process last wrote AND verified, per user:
 * `{ workspace, writeGeneration, fingerprints, keyFingerprint }`.
 *
 * Only ever set after a successful post-save verification, and cleared before
 * each write, so a failed or partial save always falls back to reading disk.
 * See persistence/committedState.cjs for why a stat is enough to trust it.
 */
const lastCommittedByUser = new Map();

/**
 * Identifies the key the committed record's files were encrypted under.
 * `null` for a plaintext account, which is itself a distinguishing value.
 */
function dataKeyFingerprint(userId) {
  const key = dataKeys.get(userId);
  return key ? crypto.createHash('sha256').update(key).digest('hex') : null;
}

/**
 * The committed record for `userId`, but only when the files on disk are
 * provably the ones it describes. Returns null whenever anything is uncertain,
 * which sends the caller to the full read + decrypt + parse path.
 */
function committedStateIfUnchanged(userId) {
  const committed = lastCommittedByUser.get(userId);
  if (!committed) return null;
  // The record describes bytes written under one specific key. A password
  // change or a recovery derives a new one, and every file it describes then
  // holds ciphertext the current key cannot read — including the shards a save
  // would otherwise skip as "unchanged" and leave behind under the old key.
  if (committed.keyFingerprint !== dataKeyFingerprint(userId)) return null;
  return fingerprintsUnchanged(fs, committed.fingerprints, workspaceFilePathsForUser(userId))
    ? committed
    : null;
}

/** Sum bytes of the base data file plus every monthly shard. */
function userDataFilesBytes(userId) {
  let bytes = fileSizeBytes(dataPathForUser(userId));
  for (const { path: shardPath } of listMonthlyShardPathsForUser(userId)) {
    bytes += fileSizeBytes(shardPath);
  }
  return bytes;
}

/**
 * Read a single on-disk JSON blob (encrypted or plaintext) into a parsed object.
 * @returns {{ ok: true; parsed: unknown; encrypted: boolean } | { ok: false; reason: string; error?: string; encrypted?: boolean }}
 */
/** Keys this account used before its password last changed (empty when it never changed). */
function keyHistoryPath(userId) {
  return path.join(app.getPath('userData'), `cadence-keyhistory-${userId}.bin`);
}

function previousKeysFor(userId) {
  const key = dataKeys.get(userId);
  return key ? readPreviousKeys(keyHistoryPath(userId), key) : [];
}

/**
 * Step 1 of remembering the key a password change replaces, before the account record is saved.
 * Keep it staged until `commitKeyHistory`, or drop it with `discardKeyHistory` if the change is abandoned.
 * See persistence/keyHistory.cjs.
 */
function stageKeyHistory(userId, previousKey, newKey) {
  if (!previousKey) return { ok: true };
  const r = stagePreviousKey(keyHistoryPath(userId), previousKey, newKey);
  if (r.ok && r.setAsideUnreadable) {
    console.warn('[cadence] the previous-key list could not be opened; it was kept aside and a new one started');
  }
  return r;
}

function commitKeyHistory(userId) {
  commitPreviousKey(keyHistoryPath(userId));
}

function discardKeyHistory(userId) {
  discardPreviousKey(keyHistoryPath(userId));
}

/**
 * `fs.existsSync` answers "no" to every stat error. For a workspace file that turns a busy disk into "no file yet",
 * and an empty workspace opens over a full one. Only a file that is really not there counts as missing; on any other
 * error the caller goes on to read it, and reports that failure.
 */
function workspaceFileMayExist(filePath) {
  try {
    fs.statSync(filePath);
    return true;
  } catch (err) {
    return !isMissing(err);
  }
}

/**
 * @param {{ tryPreviousKeys?: boolean }} [options] `tryPreviousKeys`: a backup made before a password
 *   change is sealed under an earlier key; try those when the current key does not open it.
 */
function readParsedFile(userId, filePath, { tryPreviousKeys = false } = {}) {
  if (!workspaceFileMayExist(filePath)) {
    return { ok: false, reason: 'missing', error: t('File not found.') };
  }
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    return { ok: false, reason: 'io', error: String(err) };
  }
  const key = dataKeys.get(userId);
  if (isEncryptedFile(text)) {
    if (!key) {
      return { ok: false, reason: 'no-key', encrypted: true };
    }
    let plain = decryptPayload(text, key);
    if (plain == null && tryPreviousKeys) {
      for (const earlier of previousKeysFor(userId)) {
        plain = decryptPayload(text, earlier);
        if (plain != null) break;
      }
    }
    if (plain == null) {
      return { ok: false, reason: 'bad-key', encrypted: true };
    }
    try {
      return { ok: true, parsed: JSON.parse(plain), encrypted: true };
    } catch {
      return { ok: false, reason: 'parse', encrypted: true };
    }
  }
  try {
    return { ok: true, parsed: JSON.parse(text), encrypted: false };
  } catch {
    return { ok: false, reason: 'parse', encrypted: false };
  }
}

/** @returns {ReturnType<typeof readUserDataResult>} */
function readSingleWorkspaceFileResult(userId, filePath) {
  const r = readParsedFile(userId, filePath);
  if (!r.ok) return r;
  try {
    const { workspace, writeGeneration, enveloped } = unwrapStoredWorkspace(r.parsed);
    return {
      ok: true,
      data: workspace,
      encrypted: r.encrypted,
      writeGeneration: enveloped ? writeGeneration : undefined,
    };
  } catch {
    return { ok: false, reason: 'parse', encrypted: r.encrypted };
  }
}

/** Encrypt (when a key is loaded) and durably write an already-serialized document. */
function writeEncryptedText(userId, filePath, json) {
  const key = dataKeys.get(userId);
  return writeJsonText(filePath, key ? encryptPayload(json, key) : json);
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function writeEncryptedObject(userId, filePath, obj) {
  return writeEncryptedText(userId, filePath, JSON.stringify(obj));
}

function writeMetaPathForUser(userId) {
  return path.join(app.getPath('userData'), `${DATA_FILE_PREFIX}-data-${userId}.meta.json`);
}

function writeWriteMeta(userId, generation) {
  const metaPath = writeMetaPathForUser(userId);
  const payload = {
    generation,
    updatedAt: new Date().toISOString(),
  };
  return writeJsonText(metaPath, JSON.stringify(payload, null, 2)).ok;
}

/**
 * Extract AppData from a parsed on-disk object (envelope or legacy).
 * @param {unknown} obj
 */
function workspaceForSummary(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  return unwrapStoredWorkspace(obj).workspace;
}

/**
 * Read the generation embedded in the live data file (envelope format).
 * Falls back to the meta sidecar for legacy plaintext files.
 * @param {string} userId
 * @returns {number}
 */
function readStoredWriteGeneration(userId) {
  const metaPath = writeMetaPathForUser(userId);
  const metaFallback = () => readWriteMeta(metaPath, fs).generation;
  const file = dataPathForUser(userId);
  if (!fs.existsSync(file)) return metaFallback();
  try {
    let text = fs.readFileSync(file, 'utf8');
    const key = dataKeys.get(userId);
    if (isEncryptedFile(text)) {
      if (!key) return metaFallback();
      const plain = decryptPayload(text, key);
      if (plain == null) return metaFallback();
      text = plain;
    }
    const parsed = JSON.parse(text);
    const { writeGeneration, enveloped } = unwrapStoredWorkspace(parsed);
    if (enveloped && typeof writeGeneration === 'number') return writeGeneration;
    return metaFallback();
  } catch {
    return metaFallback();
  }
}

/**
 * Persist workspace bytes and bump the on-disk write generation so the
 * renderer (and LAN clients using If-Match) can detect concurrent writers.
 *
 * Generation is embedded inside the data file envelope and atomically written
 * with the workspace bytes; the `.meta.json` sidecar is a read cache only.
 */
function commitUserData(userId, payload, options = {}) {
  const nextGeneration = nextWriteGeneration(userId);
  const r = writeUserData(userId, payload, { ...options, writeGeneration: nextGeneration });
  return finishCommit(userId, nextGeneration, r);
}

/** `commitUserData` over the async write path. See `writeUserDataAsync`. */
async function commitUserDataAsync(userId, payload, options = {}) {
  const nextGeneration = nextWriteGeneration(userId);
  const r = await writeUserDataAsync(userId, payload, {
    ...options,
    writeGeneration: nextGeneration,
  });
  return finishCommit(userId, nextGeneration, r);
}

/** The generation the workspace on disk is at right now. */
function currentWriteGeneration(userId) {
  const meta = readWriteMeta(writeMetaPathForUser(userId), fs);
  // Reading the generation back out of the data file means decrypting it.
  // When the files are provably the ones we wrote, we already know the answer.
  const committed = committedStateIfUnchanged(userId);
  const fileGen =
    committed && typeof committed.writeGeneration === 'number'
      ? committed.writeGeneration
      : readStoredWriteGeneration(userId);
  return Math.max(meta.generation, fileGen);
}

function nextWriteGeneration(userId) {
  return currentWriteGeneration(userId) + 1;
}

function finishCommit(userId, nextGeneration, writeResult) {
  if (!writeResult.ok) return writeResult;

  const metaOk = writeWriteMeta(userId, nextGeneration);
  if (!metaOk) {
    console.warn(
      '[cadence] meta mirror write failed; generation is embedded in the data envelope',
      { userId, nextGeneration },
    );
  }
  return { ok: true, writeGeneration: nextGeneration };
}

function accountsPath() {
  return path.join(app.getPath('userData'), ACCOUNTS_FILENAME);
}

function sessionPath() {
  return path.join(app.getPath('userData'), SESSION_FILENAME);
}

function authPath() {
  return path.join(app.getPath('userData'), AUTH_FILENAME);
}

function backupsDirForUser(userId) {
  return path.join(app.getPath('userData'), BACKUPS_DIRNAME, userId || '_anon');
}

function attachmentsDirForUser(userId) {
  return path.join(app.getPath('userData'), ATTACHMENTS_DIRNAME, userId || '_anon');
}


function attachmentPathForUser(userId, attachmentId, encrypted) {
  const safe = sanitizeAttachmentId(attachmentId);
  if (!safe || !userId) return null;
  const ext = encrypted ? '.cadenc' : '.bin';
  return path.join(attachmentsDirForUser(userId), `${safe}${ext}`);
}

function listAttachmentIdsOnDisk(userId) {
  const dir = attachmentsDirForUser(userId);
  if (!fs.existsSync(dir)) return [];
  const ids = new Set();
  for (const name of fs.readdirSync(dir)) {
    const m = name.match(/^(.+)\.(cadenc|bin)$/);
    if (!m) continue;
    const id = sanitizeAttachmentId(m[1]);
    if (id) ids.add(id);
  }
  return [...ids];
}

function deleteAttachmentFiles(userId, attachmentId) {
  for (const enc of [true, false]) {
    const p = attachmentPathForUser(userId, attachmentId, enc);
    if (p && fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
}

// A locked note's body is opaque ciphertext, so GC can only learn which
// attachments it references from `attachmentRefs`. We treat the PRESENCE of an
// `attachmentRefs` array as the trust signal: the current format-aware lock /
// unlock-backfill paths always write an accurate array (for both prosemirror
// and markdown bodies), and older app versions only ever wrote a refs array
// for prosemirror notes that genuinely had images — they wrote `undefined`
// otherwise. So an array is always an accurate enumeration, while a missing
// array means "never authoritatively scanned" (legacy/markdown/old-peer rows)
// and the file set could hide references we can't see. In that case we must NOT
// treat unreferenced files as orphans. Such rows self-heal the next time the
// user unlocks the note (the backfill writes the array).
function payloadHasUnscannableLockedNote(payload) {
  for (const n of payload?.notes || []) {
    if (!n || n.locked !== true) continue;
    if (!Array.isArray(n.attachmentRefs)) return true;
  }
  return false;
}

function pruneOrphanAttachments(userId, payload) {
  try {
    // Data-loss guard: if any locked note's attachment references can't be
    // determined, skip deletion entirely. Accumulating a few orphan files on
    // disk is strictly preferable to permanently deleting an image that a
    // locked note still points at (we could never recover it from ciphertext).
    if (payloadHasUnscannableLockedNote(payload)) {
      return { ok: true, pruned: 0, skipped: 'locked-notes-unscannable' };
    }
    const referenced = collectReferencedAttachmentIdsFromPayload(payload);
    // A revision we cannot open might still use an image; deleting on a guess
    // would lose it for good, so skip deletion entirely.
    const historyRefs = collectReferencedAttachmentsFromNoteHistory(userId);
    if (!historyRefs.complete) {
      return { ok: true, pruned: 0, skipped: 'note-history-unreadable' };
    }
    for (const id of historyRefs.ids) {
      referenced.add(id);
    }
    const repaired = plainImageCopies.repairedIds(userId);
    const unused = listAttachmentIdsOnDisk(userId).filter((id) => !referenced.has(id) && !repaired.has(id));
    return { ok: true, pruned: pruneUnusedAttachments(userId, unused, Date.now()) };
  } catch (err) {
    console.warn('[cadence] attachment GC failed', err);
    return { ok: false, error: String(err?.message || err) };
  }
}

/**
 * Images and files wait before they go (fileAttachments.cjs): an undo after a delete, a cut in one note before the
 * paste in another, or a draft not saved yet still needs them.
 */
function pruneUnusedAttachments(userId, unusedIds, now) {
  const recordPath = path.join(attachmentsDirForUser(userId), UNUSED_RECORD_NAME);
  const hadRecord = fs.existsSync(recordPath);
  if (!unusedIds.length && !hadRecord) return 0;
  const record = readJsonSafe(recordPath, {});
  const { expired, next, changed } = settleUnusedFiles({ unusedIds, record, now });
  if (changed) {
    // Without the record nothing is deleted on the next pass either: the wait simply starts over.
    if (!writeBinaryFile(recordPath, Buffer.from(JSON.stringify(next), 'utf8'))) return 0;
  }
  for (const id of expired) deleteAttachmentFiles(userId, id);
  return expired.length;
}

const isAttachmentFile = (name) => name.endsWith('.cadenc') || name.endsWith('.bin');

function snapshotAttachmentsForUser(userId, label, ts) {
  try {
    const srcDir = attachmentsDirForUser(userId);
    if (!fs.existsSync(srcDir)) return null;
    const files = fs.readdirSync(srcDir).filter(isAttachmentFile);
    if (!files.length) return null;
    const dir = backupsDirForUser(userId);
    fs.mkdirSync(dir, { recursive: true });
    const targetDir = path.join(dir, `attachments-${label}-${ts}`);
    fs.mkdirSync(targetDir, { recursive: true });
    // Hardlinked, not copied: attachments are only ever replaced via
    // tmp+rename, so the link keeps the bytes this snapshot saw.
    for (const name of files) {
      linkOrCopyFileSync(fs, path.join(srcDir, name), path.join(targetDir, name));
    }
    return targetDir;
  } catch (err) {
    console.warn('[cadence] attachment snapshot failed (continuing)', err);
    return null;
  }
}

/**
 * What to do with one image from a snapshot:
 *  - `{ seal }`  it was sealed under an earlier password: these bytes, sealed under the current key;
 *  - `{ skip }`  it opens under no key we hold while the image already in place opens fine, so copying
 *                it over would trade a good image for one nobody can open;
 *  - `{ unopened }` it opens under no key we hold and nothing good is in place: copied, but reported as failed;
 *  - `{}`        copy it as it is (it opens now, or is not sealed).
 */
function planBackupImage(userId, backupFile, liveFile) {
  const key = dataKeys.get(userId);
  if (!key) return {};
  let text;
  try {
    text = fs.readFileSync(backupFile, 'utf8');
  } catch {
    return {};
  }
  if (!isEncryptedEnvelope(text) || decryptBuffer(text, key) != null) return {};
  for (const earlier of previousKeysFor(userId)) {
    const plain = decryptBuffer(text, earlier);
    if (plain != null) return { seal: Buffer.from(encryptBuffer(plain, key), 'utf8') };
  }
  try {
    const inPlace = fs.readFileSync(liveFile, 'utf8');
    if (isEncryptedEnvelope(inPlace) && decryptBuffer(inPlace, key) != null) return { skip: true };
  } catch {
    /* nothing in place: keep the copy, it is all there is */
  }
  return { unopened: true };
}

/**
 * Copy a snapshot's images back. One image that cannot be copied does not stop the rest: the workspace
 * has already been replaced, so bringing back as many as possible is the safest outcome, and the count
 * of those that failed is reported to the caller.
 */
function restoreAttachmentsFromBackupDir(userId, backupAttDir) {
  if (!backupAttDir || !fs.existsSync(backupAttDir)) return { ok: true, restored: 0, failed: 0 };
  const liveDir = attachmentsDirForUser(userId);
  fs.mkdirSync(liveDir, { recursive: true });
  let restored = 0;
  let failed = 0;
  for (const name of fs.readdirSync(backupAttDir)) {
    if (!name.endsWith('.cadenc') && !name.endsWith('.bin')) continue;
    // Copied through a tmp and renamed, never straight onto the live path.
    // `copyFileSync` truncates its destination in place, and snapshots
    // hardlink the live attachment (see persistence/sidecarSnapshot.cjs), so a
    // direct copy would rewrite the bytes *inside* every snapshot still
    // pointing at the file being replaced — restoring one backup would quietly
    // rewrite the others. A rename swaps the directory entry instead and
    // leaves those snapshots holding exactly what they always held.
    const live = path.join(liveDir, name);
    const tmp = `${live}.restore.tmp`;
    let plan = null;
    try {
      plan = planBackupImage(userId, path.join(backupAttDir, name), live);
      if (plan.skip) {
        console.warn('[cadence] kept the current image; the snapshot copy cannot be opened', name);
        failed += 1;
        continue;
      }
      if (plan.seal) fs.writeFileSync(tmp, plan.seal);
      else fs.copyFileSync(path.join(backupAttDir, name), tmp);
      fs.renameSync(tmp, live);
    } catch (err) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* never created, or already gone */
      }
      console.warn('[cadence] could not restore an image from the snapshot', name, err);
      failed += 1;
      continue;
    }
    if (plan?.unopened) {
      failed += 1;
      continue;
    }
    restored += 1;
  }
  return { ok: true, restored, failed };
}

/**
 * Portable export: decrypt sidecars so a bundle can be imported under another
 * account (or machine) without carrying the source encryption key.
 */
function exportAttachmentsPortableToDir(userId, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  let exported = 0;
  let skipped = 0;
  for (const id of listAttachmentIdsOnDisk(userId)) {
    const bytes = readAttachmentBytes(userId, id);
    if (!bytes?.length) {
      skipped += 1;
      continue;
    }
    fs.writeFileSync(path.join(destDir, `${id}.bin`), bytes);
    exported += 1;
  }
  return { count: exported, skipped };
}

/**
 * Same files as `exportAttachmentsPortableToDir`, but hands the event loop back after each image so
 * a big library does not freeze the app while the background daily backup runs.
 */
async function exportAttachmentsPortableToDirAsync(userId, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const sealed = isSealedAccount(userId);
  let exported = 0;
  let skipped = 0;
  for (const id of listAttachmentIdsOnDisk(userId)) {
    // The key can go away while this runs (signing out). Stop rather than write a backup without images.
    if (sealed && !dataKeys.has(userId)) throw new Error('Signed out during the backup.');
    const bytes = readAttachmentBytes(userId, id);
    if (!bytes?.length) {
      skipped += 1;
    } else {
      fs.writeFileSync(path.join(destDir, `${id}.bin`), bytes);
      exported += 1;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { count: exported, skipped };
}

/**
 * Portable import: accept plaintext `.bin` (preferred) or legacy encrypted
 * sidecars from an older export, then re-encrypt under the signed-in account.
 */
function attachmentOpens(userId, attachmentId) {
  const id = sanitizeAttachmentId(attachmentId);
  try {
    return !!id && !!readAttachmentBytes(userId, id)?.length;
  } catch {
    return false;
  }
}

function importAttachmentsPortableFromDir(userId, srcDir, keep = false) {
  if (!srcDir || !fs.existsSync(srcDir)) return { ok: true, restored: 0, skipped: 0 };
  let restored = 0;
  let skipped = 0;
  for (const name of fs.readdirSync(srcDir)) {
    const m = name.match(/^(.+)\.(cadenc|bin)$/);
    if (!m) continue;
    const id = sanitizeAttachmentId(m[1]);
    if (!id) continue;
    if (keep && attachmentOpens(userId, id)) {
      restored += 1;
      continue;
    }
    let raw = null;
    try {
      raw = fs.readFileSync(path.join(srcDir, name));
    } catch {
      raw = null;
    }
    if (raw && importPortableAttachmentBytes(userId, id, raw) === 'restored') restored += 1;
    else skipped += 1;
  }
  return { ok: true, restored, skipped };
}

/**
 * One image from a portable backup: plain bytes, or a sealed file from an older export that the signed-in
 * account's key can open. Written sealed under the account's own key.
 *
 * @returns {'restored' | 'skipped'}
 */
function importPortableAttachmentBytes(userId, attachmentId, raw) {
  const id = sanitizeAttachmentId(attachmentId);
  if (!id || !raw?.length) return 'skipped';
  let plain = null;
  try {
    const asText = raw.toString('utf8');
    if (isEncryptedEnvelope(asText)) {
      const key = dataKeys.get(userId);
      // An older export of this account can be from before a password change.
      plain = key ? decryptBuffer(asText, key) : null;
      for (const earlier of key && plain == null ? previousKeysFor(userId) : []) plain ??= decryptBuffer(asText, earlier);
    } else {
      plain = raw;
    }
  } catch {
    plain = null;
  }
  if (!plain?.length) return 'skipped';
  return writeAttachmentBytes(userId, id, plain, detectAttachmentMime(plain)).ok ? 'restored' : 'skipped';
}

/** Note history from a backup folder, after the workspace was replaced: a failure is reported, never thrown. */
function mergeNoteHistorySafely(userId, srcDir) {
  try {
    const r = importNoteHistoryFromDir(userId, srcDir);
    return { incomplete: r?.ok === false || (r?.skipped ?? 0) > 0 };
  } catch (err) {
    console.warn('[cadence] could not bring back note history from the backup', err);
    return { incomplete: true };
  }
}

function pairedAttachmentsBackupDir(dataBackupPath) {
  const base = path.basename(dataBackupPath, '.json');
  if (!base.startsWith('data-')) return null;
  const attDir = path.join(path.dirname(dataBackupPath), base.replace(/^data-/, 'attachments-'));
  return fs.existsSync(attDir) ? attDir : null;
}

function importAttachmentsFromDir(userId, srcDir) {
  return restoreAttachmentsFromBackupDir(userId, srcDir);
}

function keyCachePath(userId) {
  return path.join(app.getPath('userData'), `${KEY_CACHE_FILENAME_PREFIX}${userId}.bin`);
}

/** Ids of every account on this device: the ones on record, and any that left a cached key behind. */
function accountIdsOnDevice() {
  const listed = readAccounts().users.map((u) => u?.id).filter((id) => typeof id === 'string' && /^[0-9a-fA-F-]{8,}$/.test(id));
  try {
    const re = new RegExp(`^${DATA_FILE_PREFIX}-(?:keycache|pinseal)-([0-9a-fA-F-]{8,})\\.bin$`);
    const ids = fs.readdirSync(app.getPath('userData')).map((name) => name.match(re)?.[1]);
    return [...new Set([...listed, ...ids.filter(Boolean)])];
  } catch (err) {
    console.warn('[cadence] could not list cached keys', err);
    return listed;
  }
}

/** Takes the key cache's place while a PIN is set: the PIN and the key in one sealed file (electron/pinGuard.cjs). */
function pinSealPath(userId) {
  return path.join(app.getPath('userData'), `${DATA_FILE_PREFIX}-pinseal-${userId}.bin`);
}

/**
 * Whether `safeStorage` can actually wrap secrets on this machine. False
 * on Linux installs that lack a libsecret-backed keyring; in that state
 * we MUST NOT persist the data-encryption key on disk because the only
 * remaining "encryption" `safeStorage` offers there is a hardcoded
 * obfuscation key which is no protection at all.
 */
function isKeyCacheAvailable() {
  try {
    return !!safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

/**
 * The previously persisted data-encryption keys for `userId` that can still be read (usually one). Empty when
 * nothing is cached or the OS keyring was reset.
 *
 * Callers are expected to validate a returned key by attempting to
 * decrypt the user's actual data file with it. A mismatch means the cache
 * is stale (e.g. the password was rotated on another device + sync'd) and
 * the caller should `clearPersistedDataKey(userId)` and fall back to
 * password-based re-auth.
 */
function loadPersistedDataKeys(userId) {
  if (!userId || !isKeyCacheAvailable()) return [];
  return pinGuard.cachedKeys(userId);
}

/**
 * Wrap `keyBuffer` with `safeStorage` and persist it for `userId`.
 * Returns true if the key was successfully persisted, false otherwise
 * (e.g. `safeStorage` unavailable, fs error). NEVER falls back to
 * writing a plaintext or weakly-obfuscated key — better to keep
 * asking the user for their password than to leak a key at rest.
 */
function persistDataKey(userId, keyBuffer) {
  if (!userId || !Buffer.isBuffer(keyBuffer) || keyBuffer.length !== 32) return false;
  if (!isKeyCacheAvailable()) return false;
  return pinGuard.cacheKey(userId, keyBuffer);
}

function clearPersistedDataKey(userId) {
  if (!userId) return;
  pinGuard.dropKey(userId);
}

/**
 * Per-user opt-in flag for the OS-keychain cache. Default ON: a brand-new
 * account that never touched the toggle will be remembered after restart
 * (because that's what users overwhelmingly expect from a desktop app and
 * what the previous version of this app silently failed to do). The user
 * can opt out from Settings → "Stay signed in".
 */
function getUserRememberMe(u) {
  if (!u) return true;
  return u.rememberMe !== false;
}

// ---------- JSON utilities -----------------------------------------------------

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.error('[cadence] failed to read', filePath, err);
    return fallback;
  }
}

function writeJsonSafe(filePath, payload) {
  return writeJsonText(filePath, JSON.stringify(payload, null, 2)).ok;
}

// ---------- Auth throttle (persisted brute-force protection) ------------------
//
// PIN unlock and account login are the two password-guessing surfaces. Without
// a limiter a local attacker — or a compromised/buggy renderer — could fire
// unlimited guesses at a short PIN. We persist the failure counters to disk so
// the limiter survives an app restart; otherwise quitting and relaunching would
// reset the budget and defeat the lockout entirely.

const THROTTLE_FILENAME = 'auth-throttle.json';
const THROTTLE_FREE_ATTEMPTS = 5; // first N failures carry no delay
const THROTTLE_BASE_LOCK_MS = 30_000; // 30s once the free budget is spent
const THROTTLE_MAX_LOCK_MS = 15 * 60_000; // capped at 15 minutes
const THROTTLE_RESET_MS = 60 * 60_000; // forget a bucket after 1h of calm
const THROTTLE_MAX_BUCKETS = 256; // bound the file size against email spam

function throttlePath() {
  return path.join(app.getPath('userData'), THROTTLE_FILENAME);
}

function readThrottle() {
  const o = readJsonSafe(throttlePath(), {});
  return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
}

function writeThrottle(map) {
  const now = Date.now();
  // Drop buckets that have fully cooled down so the file does not grow forever.
  for (const k of Object.keys(map)) {
    const e = map[k];
    if (!e || ((e.lockedUntil || 0) <= now && now - (e.lastAttempt || 0) > THROTTLE_RESET_MS)) {
      delete map[k];
    }
  }
  // Hard cap: if a flood of distinct emails still bloats the map, evict the least-recently-touched
  // entries (never an actively-locked one if avoidable). Buckets named after an email are the only
  // ones an attacker can create at will, so they go first; the PIN and per-account password buckets
  // stay unless nothing else is left, or a flood could reset the counter it is meant to defeat.
  const keys = Object.keys(map);
  if (keys.length > THROTTLE_MAX_BUCKETS) {
    const isEmailBucket = (k) => k.startsWith('acct:') || k.startsWith('recover:');
    keys
      .sort((a, b) => {
        const byKind = Number(isEmailBucket(b)) - Number(isEmailBucket(a));
        // Within a kind, the buckets with the fewest failures go first: made-up emails each fail once, an
        // account being guessed at has several, and a flood must not be able to wipe that count.
        return byKind || (map[a].fails || 0) - (map[b].fails || 0) || (map[a].lastAttempt || 0) - (map[b].lastAttempt || 0);
      })
      .slice(0, keys.length - THROTTLE_MAX_BUCKETS)
      .forEach((k) => {
        if ((map[k].lockedUntil || 0) <= now) delete map[k];
      });
  }
  writeJsonSafe(throttlePath(), map);
}

/** @returns {{ allowed: boolean, retryAfterMs: number }} */
function checkAuthThrottle(bucket) {
  const e = readThrottle()[bucket];
  if (!e) return { allowed: true, retryAfterMs: 0 };
  const now = Date.now();
  const remaining = (e.lockedUntil || 0) - now;
  // No lock is ever set for longer than the cap, so a longer one means the clock was set ahead and
  // corrected. The record is wrong, not the user: let the attempt through (a miss starts a fresh count).
  if (remaining > THROTTLE_MAX_LOCK_MS) return { allowed: true, retryAfterMs: 0 };
  if (remaining > 0) return { allowed: false, retryAfterMs: remaining };
  return { allowed: true, retryAfterMs: 0 };
}

function recordAuthFailure(bucket) {
  const map = readThrottle();
  const now = Date.now();
  let e = map[bucket];
  // A record dated in the future (clock moved back) is stale: start counting again.
  if (!e || now - (e.lastAttempt || 0) > THROTTLE_RESET_MS || (e.lastAttempt || 0) > now) {
    e = { fails: 0, lockedUntil: 0, lastAttempt: now };
  }
  e.fails += 1;
  e.lastAttempt = now;
  if (e.fails > THROTTLE_FREE_ATTEMPTS) {
    const over = e.fails - THROTTLE_FREE_ATTEMPTS;
    e.lockedUntil = now + Math.min(THROTTLE_BASE_LOCK_MS * 2 ** (over - 1), THROTTLE_MAX_LOCK_MS);
  }
  map[bucket] = e;
  writeThrottle(map);
}

function clearAuthFailures(bucket) {
  const map = readThrottle();
  if (map[bucket]) {
    delete map[bucket];
    writeThrottle(map);
  }
}

function authLockoutMessage(retryAfterMs) {
  const secs = Math.ceil(retryAfterMs / 1000);
  if (secs >= 60) {
    const mins = Math.ceil(secs / 60);
    return tn(mins, 'Too many attempts. Try again in about {n} minute.', 'Too many attempts. Try again in about {n} minutes.');
  }
  return tn(secs, 'Too many attempts. Try again in {n} second.', 'Too many attempts. Try again in {n} seconds.');
}

// ---------- Auth helpers -------------------------------------------------------

/**
 * Normalize PIN strings before hashing.
 *
 * `String.prototype.trim` only strips a fixed list of whitespace, so paste-
 * happy users (and some IMEs) sneak in invisibles like ZWSP/NBSP/BOM that
 * happily land in the stored hash on `setPin` but get trimmed on `verify`,
 * producing the dreaded "saved → wrong PIN → locked out" loop. Normalize to
 * NFC + strip every control/zero-width char everywhere so both call sites
 * always see the same bytes for the same user-visible input.
 */
function normalizePin(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F\u00A0\u200B-\u200D\u2060\uFEFF]/g, '')
    .trim();
}

function hashWithSalt(value, saltHex) {
  const salt = Buffer.from(saltHex, 'hex');
  return crypto.scryptSync(String(value), salt, 64);
}

/**
 * Derive a 32-byte AES-256 key from the user's password.
 * `encSalt` is a hex string stored per-user in `accounts.json`.
 */
function deriveDataKey(password, encSaltHex) {
  const salt = Buffer.from(encSaltHex, 'hex');
  return crypto.scryptSync(String(password), salt, 32);
}

/**
 * In-memory map: userId -> 32-byte AES key. Held only for the duration of the
 * Electron process; cleared on logout / password change. Never persisted.
 */
const dataKeys = new Map();

// Version history is sealed under the same per-user key as the workspace.
initNoteHistory(() => app.getPath('userData'), (uid) => dataKeys.get(uid) || null, (uid) => previousKeysFor(uid));

/**
 * Atomic binary write (same durability guarantees as `writeJsonText`).
 */
function writeBinaryFile(filePath, buffer) {
  const tmp = `${filePath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const fd = fs.openSync(tmp, 'w');
    try {
      writeAllSync(fs, fd, buffer);
      // A failed fsync means the bytes may not have reached stable storage. For
      // an attachment binary that is silent corruption after a crash, so let it
      // throw and abort the write rather than promoting a possibly-truncated
      // temp file into place. (Directory fsync below stays best-effort because
      // some platforms — Windows — legitimately don't support it.)
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, filePath);
    try {
      const dirFd = fs.openSync(path.dirname(filePath), 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      /* Windows may not fsync directories */
    }
    return true;
  } catch (err) {
    console.error('[cadence] failed to write binary', filePath, err);
    // Best-effort cleanup so a partial temp file can't linger or be promoted.
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* nothing to clean up */
    }
    return false;
  }
}

function readAttachmentBytes(userId, attachmentId) {
  const key = dataKeys.get(userId);
  const encPath = attachmentPathForUser(userId, attachmentId, true);
  const plainPath = attachmentPathForUser(userId, attachmentId, false);
  if (key && encPath && fs.existsSync(encPath)) {
    const envelope = fs.readFileSync(encPath, 'utf8');
    return decryptBuffer(envelope, key);
  }
  if (plainPath && fs.existsSync(plainPath)) {
    const raw = fs.readFileSync(plainPath);
    if (isEncryptedEnvelope(raw.toString('utf8'))) {
      if (!key) return null;
      return decryptBuffer(raw.toString('utf8'), key);
    }
    return raw;
  }
  return null;
}

function writeAttachmentBytes(userId, attachmentId, buffer, mimeType) {
  const key = dataKeys.get(userId);
  if (key) rememberKeySalt(userId);
  const filePath = attachmentPathForUser(userId, attachmentId, !!key);
  if (!filePath) return { ok: false, error: t('Invalid attachment id.') };
  const out = key ? Buffer.from(encryptBuffer(buffer, key), 'utf8') : buffer;
  const ok = writeBinaryFile(filePath, out);
  if (!ok) return { ok: false, error: t('Could not write attachment file.') };
  return { ok: true, mimeType: mimeType || 'application/octet-stream' };
}

const keySalts = createKeySalts({ dir: () => path.join(app.getPath('userData'), 'key-salts'), writeFile: writeBinaryFile });

/** Puts the salt of the key in use on record (keySalts.cjs). False when it is not on disk. */
function rememberKeySalt(userId) {
  const account = readAccounts().users.find((u) => u.id === userId);
  return keySalts.remember(userId, account?.encSalt, account?.recoveryEnvelope ?? null);
}

/**
 * Before the account record names the new salt: a crash right after must find it here. The old one goes when every
 * image and version was prepared for the new key. When one could not be read, its key is still on the list of earlier
 * keys, and `earlierPassword` looks at the rest of it.
 */
function recordSaltChange(userId, oldSalt, newSalt, staged) {
  keySalts.remember(userId, newSalt);
  if (staged?.ok) keySalts.markReplaced(userId, oldSalt, newSalt, staged.images.unreadable + staged.history.unreadable === 0);
}

/** Asks for the password or codes from before a password change in 2026.10.82 to 84 (earlierPassword.cjs). */
const earlierPassword = createEarlierPassword({
  keyFor: (uid) => dataKeys.get(uid) ?? null,
  currentSalt: (uid) => readAccounts().users.find((u) => u.id === uid)?.encSalt,
  salts: keySalts,
  earlierKeys: previousKeysFor,
  adopt: (uid, key) => adoptPreviousKey(keyHistoryPath(uid), key, dataKeys.get(uid)),
  opensKeyHistory: (uid, key) => opensList(keyHistoryPath(uid), key),
  items: (uid) => [
    ...listAttachmentFiles(uid).map((file) => describeFile(file, { isHistory: false, codec: ATTACHMENT_CODEC, isFileAttachmentId })),
    ...listNoteHistoryFiles(uid).map((file) => describeFile(file, { isHistory: true, codec: HISTORY_CODEC, isFileAttachmentId })),
  ],
  relist: relistNoteRevision,
  deriveKey: (password, salt, kdf) => {
    try {
      if (kdf?.name !== 'scrypt') return null;
      return crypto.scryptSync(password, Buffer.from(salt, 'hex'), kdf.keyLength, { N: kdf.N, r: kdf.r, p: kdf.p });
    } catch {
      return null;
    }
  },
  unwrap: unwrapRecoverySecret,
  writeFile: writeBinaryFile,
});

// Images and note history are sealed under the password-derived key, so a flow that rotates that
// key has to carry them along. See persistence/sidecarRekey.cjs for why it is done in stages.
const ATTACHMENT_CODEC = { open: decryptBuffer, seal: encryptBuffer, sealPlain: false };
const HISTORY_CODEC = {
  open: (text, key) => {
    const plain = decryptPayload(text, key);
    return plain == null ? null : Buffer.from(plain, 'utf8');
  },
  seal: (bytes, key) => encryptPayload(bytes.toString('utf8'), key),
  sealPlain: true,
};

function listAttachmentFiles(userId) {
  const dir = attachmentsDirForUser(userId);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /\.(cadenc|bin)$/.test(name))
    .map((name) => path.join(dir, name));
}

const agentAccessFilesFor = (userId) => listAgentAccessFiles(app.getPath('userData'), userId);

/** Step 1: write copies under the new key next to the live files. Changes nothing the user can see. */
function stageUserSidecars(userId, fromKey, toKey) {
  try {
    const images = stageRekey(listAttachmentFiles(userId), fromKey, toKey, ATTACHMENT_CODEC, writeBinaryFile);
    const history = stageRekey(listNoteHistoryFiles(userId), fromKey, toKey, HISTORY_CODEC, writeBinaryFile);
    // These hold settings, not the user's work: they never stop a password change. The worst case is setting it up again.
    const agent = stageRekey(agentAccessFilesFor(userId), fromKey, toKey, HISTORY_CODEC, writeBinaryFile);
    if (!agent.ok) console.warn('[cadence] agent access settings could not be prepared for the new key');
    return { ok: images.ok && history.ok, images, history };
  } catch (err) {
    console.error('[cadence] sidecar staging threw', err);
    return { ok: false };
  }
}

/** Step 3: swap the copies in. Anything left over is finished at the next sign-in. @returns {boolean} all of them */
function commitUserSidecars(userId, toKey) {
  try {
    const images = commitStaged(listAttachmentFiles(userId), toKey, ATTACHMENT_CODEC);
    const history = commitStaged(listNoteHistoryFiles(userId), toKey, HISTORY_CODEC);
    const agent = commitStaged(agentAccessFilesFor(userId), toKey, HISTORY_CODEC);
    if (!images.ok || !history.ok || !agent.ok) {
      console.warn('[cadence] some re-keyed files were not swapped in; they are finished at the next sign-in');
    }
    return images.ok && history.ok;
  } catch (err) {
    console.error('[cadence] sidecar commit threw', err);
    return false;
  }
}

function discardUserSidecars(userId) {
  try {
    discardStaged(listAttachmentFiles(userId));
    discardStaged(listNoteHistoryFiles(userId));
    discardStaged(agentAccessFilesFor(userId));
  } catch (err) {
    console.warn('[cadence] sidecar discard failed', err);
  }
}

/** Finish a swap that a crash cut short; cheap when there is nothing to do. */
function finalizeUserSidecars(userId, key) {
  try {
    finalizePreviousKeys(keyHistoryPath(userId), key);
  } catch (err) {
    console.warn('[cadence] key history finalize failed', err);
  }
  rememberKeySalt(userId);
  try {
    finalizeStaged(listAttachmentFiles(userId), key, ATTACHMENT_CODEC);
    finalizeStaged(listNoteHistoryFiles(userId), key, HISTORY_CODEC);
    finalizeStaged(agentAccessFilesFor(userId), key, HISTORY_CODEC);
    const salt = readAccounts().users.find((u) => u.id === userId)?.encSalt;
    if (salt && keySalts.hasReplaced(userId, salt) && !hasStaged([...listAttachmentFiles(userId), ...listNoteHistoryFiles(userId)])) {
      keySalts.dropReplaced(userId, salt);
    }
  } catch (err) {
    console.warn('[cadence] sidecar finalize failed', err);
  }
}

function detectAttachmentMime(bytes) {
  if (!bytes || bytes.length < 2) return 'application/octet-stream';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return 'image/webp';
}

function parseAttachmentUrl(urlString) {
  try {
    const u = new URL(urlString);
    const fromHost = u.hostname && !['localhost', '127.0.0.1'].includes(u.hostname) ? u.hostname : '';
    const fromPath = u.pathname.replace(/^\//, '');
    const raw = fromHost || fromPath || urlString.replace(/^cadence-attachment:\/\//i, '');
    return sanitizeAttachmentId(decodeURIComponent(raw.split('?')[0].split('#')[0] || ''));
  } catch {
    const raw = String(urlString || '').replace(/^cadence-attachment:\/\//i, '');
    return sanitizeAttachmentId(decodeURIComponent(raw.split('?')[0].split('#')[0] || ''));
  }
}

/**
 * Read-result discriminated union. `ok=false` distinguishes "no file" from
 * "file exists but undecipherable", which is critical for callers that need
 * to refuse writes instead of silently overwriting a key-mismatched file.
 */
function readUserDataResult(userId) {
  const basePath = dataPathForUser(userId);
  const shardPaths = listMonthlyShardPathsForUser(userId);

  // Legacy single-file workspace — no monthly shards on disk yet.
  if (shardPaths.length === 0) {
    if (!workspaceFileMayExist(basePath)) return { ok: true, data: null, encrypted: false };
    return readSingleWorkspaceFileResult(userId, basePath);
  }

  let baseResult;
  if (workspaceFileMayExist(basePath)) {
    baseResult = readSingleWorkspaceFileResult(userId, basePath);
  } else {
    baseResult = { ok: true, data: {}, encrypted: false };
  }
  if (!baseResult.ok) return baseResult;

  const baseWorkspace =
    baseResult.data && typeof baseResult.data === 'object'
      ? /** @type {Record<string, unknown>} */ (baseResult.data)
      : {};

  /** @type {Array<{ notes: unknown[]; todoItems: unknown[]; items: unknown[] }>} */
  const shardPartials = [];
  let anyEncrypted = !!baseResult.encrypted;
  let shardReadFailures = 0;

  for (const { monthKey, path: shardPath } of shardPaths) {
    const sr = readParsedFile(userId, shardPath);
    if (!sr.ok) {
      shardReadFailures += 1;
      console.warn(
        '[cadence] monthly shard unreadable — will fall back to base file bulk if needed',
        { monthKey, shardPath, reason: sr.reason },
      );
      continue;
    }
    anyEncrypted = anyEncrypted || sr.encrypted;
    shardPartials.push(unwrapShardPayload(sr.parsed));
  }

  // Shards and the base file's own bulk are merged by id (newer `updatedAt` wins):
  // an older app version may have kept writing the base file after shards existed.
  const merged = mergeBaseWithShards(baseWorkspace, shardPartials);
  const mergedCounts = countShardableEntities(merged);
  const baseCounts = countShardableEntities(baseWorkspace);

  // A month we could not read is a month whose notes and tasks are missing from
  // `merged`. Every save writes the full monolithic workspace to the base file,
  // so the base is a superset and can stand in — but only if it is actually
  // there. When it is missing or holds no bulk of its own, nothing on disk can
  // supply that month, and serving the partial workspace would do more than
  // show the user a hole: the next autosave would write that shape back and
  // unlink the very shard the entities are still sitting in. Fail the read
  // instead, which is what makes every writer refuse.
  if (shardReadFailures > 0 && !(baseCounts.total > 0 && baseCounts.total >= mergedCounts.total)) {
    console.error('[cadence] refusing to serve a partial workspace — monthly shard unreadable', {
      shardReadFailures,
      mergedTotal: mergedCounts.total,
      baseTotal: baseCounts.total,
    });
    return { ok: false, reason: 'io', encrypted: anyEncrypted };
  }

  let data = merged;
  if (baseCounts.total > 0 && !mergeKeepsEveryBaseEntity(baseWorkspace, merged)) {
    console.warn('[cadence] shard merge incomplete — serving full base file bulk', {
      shardReadFailures,
      mergedTotal: mergedCounts.total,
      baseTotal: baseCounts.total,
    });
    data = baseWorkspace;
  }

  return {
    ok: true,
    data,
    encrypted: anyEncrypted,
    writeGeneration: baseResult.writeGeneration,
  };
}

/** Back-compat: returns plain object or null. New code should prefer `readUserDataResult`. */
function readUserData(userId) {
  const r = readUserDataResult(userId);
  return r.ok ? r.data : null;
}

/**
 * What an export or manual backup says when the workspace file exists but cannot be read.
 * The renderer holds an empty scaffold in that state; writing it out as the user's data
 * would produce a backup that looks real (images and history still come from disk).
 */
const workspaceUnreadableExportError = () =>
  t(
    'Your workspace could not be opened, so nothing was exported or backed up. Your data file on disk was not changed. Open Settings → Backup & recovery to restore a snapshot.',
  );

/**
 * Defence in depth for every handler that would write a renderer-supplied workspace into a
 * backup: when the file on disk exists but cannot be read (or is from a newer build), the renderer
 * payload is not the user's data and must not stand in for it. "No file yet" and "file read fine
 * (even if empty)" pass. Not used by "Backup now", which never takes the payload when a file exists.
 *
 * @returns an error reply to return as-is, or null when the handler may go on.
 */
function refuseWhenWorkspaceUnreadable(userId) {
  const r = readUserDataResult(userId);
  // A file written by a newer build is read (`ok`) but this build cannot open it, so the renderer holds a
  // scaffold for it as well.
  if (r.ok && !isFutureDataVersion(r.data)) return null;
  return { ok: false, error: workspaceUnreadableExportError(), code: 'workspace-unreadable' };
}

/** Whether the newest snapshot holds the workspace files as they are now, byte for byte. */
function newestSnapshotIsCurrent(userId) {
  try {
    const live = [
      { suffix: '', file: dataPathForUser(userId) },
      ...listMonthlyShardPathsForUser(userId).map(({ monthKey, path: file }) => ({ suffix: monthKey, file })),
    ].filter(({ file }) => fs.statSync(file).size > 0);
    const sidecars = [
      { prefix: 'attachments-', dir: attachmentsDirForUser(userId), leaveOut: (name) => !isAttachmentFile(name) },
      { prefix: 'note-history-', dir: noteHistoryRootForUser(userId), leaveOut: isHistoryLeftover },
    ];
    return newestSetHolds({ fs, path, dir: backupsDirForUser(userId), live, sidecars, shardFilename: backupShardFilename });
  } catch (err) {
    console.warn('[cadence] could not compare with the newest snapshot', err);
    return false;
  }
}

/**
 * Snapshot the user's current on-disk data file into `backups/<userId>/` so a
 * subsequent write can never silently destroy unreadable contents.
 *
 * Notes:
 *  - We copy the raw bytes (encrypted envelope or legacy plaintext), so a
 *    later restore is byte-identical to what was there.
 *  - Best-effort: any I/O error is logged but never blocks the live write.
 *  - Snapshots are trimmed per the user's retention choice (see persistence/retentionPolicy.cjs).
 */
/**
 * When each user last had a snapshot written, so `decidePreSaveSnapshot` can
 * time-bucket routine autosaves. Process-local: a restart snapshots on launch
 * anyway, which reseeds this.
 */
const lastSnapshotAtByUser = new Map();

/**
 * The serialized size of the workspace each user's last snapshot captured, so
 * `decidePreSaveSnapshot` can measure a deletion that was spread over many
 * throttled saves instead of only the step between two of them.
 *
 * Absent whenever the last snapshot came from a lifecycle event that had no
 * size to record — see `contentBytesShrankSinceSnapshot` for why that is the
 * one case where an unknown baseline must not force a snapshot.
 */
const lastSnapshotBytesByUser = new Map();

/**
 * @param {string} userId
 * @param {string} [label]
 * @param {number | null} [contentBytes] serialized size of the workspace being
 *   snapshotted, when the caller knows it
 * @param {{ protectSetKey?: string | null }} [options] `protectSetKey`: a snapshot set the
 *   trim that follows must not delete (the one a restore is reading from)
 */
function snapshotCurrentDataFile(userId, label = 'pre-write', contentBytes = null, { protectSetKey = null } = {}) {
  /** The files of this set so far. */
  const made = [];
  try {
    const dir = backupsDirForUser(userId);
    fs.mkdirSync(dir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const baseLive = dataPathForUser(userId);
    let copied = false;

    // A file that is there but cannot be reached throws below, so the copy reads as "not made" and a replace stops.
    if (workspaceFileMayExist(baseLive)) {
      const stat = fs.statSync(baseLive);
      if (stat.size) {
        const name = `data-${label}-${ts}.json`;
        made.push(path.join(dir, name));
        fs.copyFileSync(baseLive, path.join(dir, name));
        copied = true;
      }
    }

    for (const { monthKey, path: shardLive } of listMonthlyShardPathsForUser(userId)) {
      if (!workspaceFileMayExist(shardLive)) continue;
      const stat = fs.statSync(shardLive);
      if (!stat.size) continue;
      const baseName = `data-${label}-${ts}.json`;
      const shardName = backupShardFilename(baseName, monthKey);
      made.push(path.join(dir, shardName));
      fs.copyFileSync(shardLive, path.join(dir, shardName));
      copied = true;
    }

    if (!copied) return null;

    snapshotAttachmentsForUser(userId, label, ts);
    snapshotNoteHistoryForUser(userId, label, ts);
    pruneBackups(userId, dir, protectSetKey ? [protectSetKey] : []);
    // Any snapshot — launch, login, restore, autosave — restarts the
    // pre-save throttle window.
    lastSnapshotAtByUser.set(userId, Date.now());
    if (typeof contentBytes === 'number' && Number.isFinite(contentBytes)) {
      lastSnapshotBytesByUser.set(userId, contentBytes);
    } else {
      // A lifecycle snapshot whose size we never measured. Clearing rather
      // than keeping the previous number is what stops a stale baseline from
      // suppressing a later cumulative-shrink snapshot.
      lastSnapshotBytesByUser.delete(userId);
    }
    return path.join(dir, `data-${label}-${ts}.json`);
  } catch (err) {
    console.warn('[cadence] snapshot failed (continuing)', err);
    // With a file that never reads, every start would add half a set and push a whole one out. Before a write half a
    // copy is better than none, so there it stays.
    for (const file of label === 'launch' ? made : []) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* stays, as an incomplete copy */
      }
    }
    return null;
  }
}

/**
 * The safety copy taken before a restore or import replaces the workspace. The "you can undo this" promise
 * depends on it, so a copy that could not be made stops the operation. Nothing to copy (no data file yet)
 * is not a failure.
 *
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
function snapshotBeforeReplace(userId, label, contentBytes = null, options = {}) {
  const hasData = (file) => {
    try {
      return workspaceFileMayExist(file) && fs.statSync(file).size > 0;
    } catch {
      return true;
    }
  };
  const hadData =
    hasData(dataPathForUser(userId)) || listMonthlyShardPathsForUser(userId).some(({ path: shard }) => hasData(shard));
  const made = snapshotCurrentDataFile(userId, label, contentBytes, options);
  if (hadData && !made) {
    return {
      ok: false,
      error: t('Could not save a safety copy of your current data first, so nothing was changed. The disk may be full or not responding; check it and try again.'),
    };
  }
  return { ok: true, path: made };
}

/**
 * Put the workspace back under the key it had, after a key change that could not be completed (the new
 * password could not be saved). Prefers the safety copy; if that cannot be read back, the workspace the
 * caller read at the start is written again. Either way the key in `dataKeys` must already be the old one.
 *
 * @returns {boolean} whether the workspace is readable again
 */
function restoreWorkspaceAfterFailedKeyChange(userId, snapshotPath, inMemoryWorkspace) {
  if (snapshotPath) {
    const restored = loadWorkspaceFromBackupSet(userId, snapshotPath);
    if (restored.ok && commitUserData(userId, restored.workspace, { allowOverwriteUnreadable: true })?.ok) return true;
  }
  if (inMemoryWorkspace != null) {
    return !!commitUserData(userId, inMemoryWorkspace, { allowOverwriteUnreadable: true })?.ok;
  }
  return false;
}

/**
 * Trim `backups/<user>/` to the user's retention choice (default: the
 * long-standing 50 routine sets, restore points kept apart). Best-effort.
 */
/** Snapshots that a cut-off restore still needs to be finished; no clean-up may take them. */
function snapshotsStillNeeded(userId) {
  return importJournal
    .unfinishedOrThrow(userId)
    .filter((e) => e.kind === 'snapshot')
    .map((e) => backupSnapshotKey(path.basename(e.path)));
}

function pruneBackups(userId, dir, protect = []) {
  try {
    pruneSnapshotDir({
      fs,
      path,
      dir,
      limits: { routineKeep: readSnapshotPrefs(retentionDeps(userId)).routineKeep, protect: [...protect, ...snapshotsStillNeeded(userId)] },
    });
  } catch (err) {
    console.warn('[cadence] prune backups failed', err);
  }
}

/**
 * Encrypts (when a key is available) and writes the user's data file atomically.
 *
 * Critical safety rules to prevent silent data loss on update / key mismatch:
 *   1. Always snapshot the existing file first (regardless of decrypt success).
 *   2. Refuse to write when the existing file is encrypted but we cannot
 *      decrypt it with our current in-memory key, UNLESS the caller passed
 *      `allowOverwriteUnreadable=true` (used by the explicit restore flow).
 *      Without this gate, a user who lands on a key mismatch (e.g. after a
 *      bad update) would see "empty" data, type a single character, and
 *      irrevocably overwrite the encrypted file with that single character's
 *      worth of state.
 */
function writeUserData(userId, payload, options = {}) {
  const prepared = prepareUserDataWrite(userId, payload, options);
  if (!prepared.ok) return prepared.result;

  const { plan } = prepared;
  return finishUserDataWrite(plan, stageWriteBatchInProcess(plan, userId));
}

/** Encrypt, write, fsync and verify a plan's documents without leaving this process. */
function stageWriteBatchInProcess(plan, userId) {
  return stageWriteBatch({
    documents: plan.documents,
    token: plan.token,
    writer: stagedWriter,
    readText: (filePath) => fs.readFileSync(filePath, 'utf8'),
    ...encryptionForUser(userId),
  });
}

/**
 * Does the worker's answer describe exactly the batch it was handed?
 *
 * The reply is what this process turns into `rename()` calls, so it is checked
 * against the plan before any of it is acted on. A short, reordered or
 * unfamiliar answer would commit a subset of the batch while
 * `finishUserDataWrite` recorded the whole of it as durable — and the shards
 * that subset skipped would then look "unchanged" to every later save and
 * never be written again. That is silent data loss, so anything unexpected is
 * treated exactly like a worker that never answered at all.
 */
function workerStageMatchesPlan(staged, documents, token) {
  if (!Array.isArray(staged) || staged.length !== documents.length) return false;
  return documents.every(
    (doc, i) => staged[i]?.path === doc.path && staged[i]?.tmp === `${doc.path}.${token}.tmp`,
  );
}

/**
 * `writeUserData`, with the encrypt / write / fsync / verify half handed to the
 * persistence utility process. Identical guards, identical result shape; the
 * only difference is which process burns the CPU and blocks on fsync.
 *
 * Falls back to the fully in-process write whenever the worker is unavailable,
 * and refuses to commit stale bytes if another writer got there first while
 * the batch was in flight.
 */
async function writeUserDataAsync(userId, payload, options = {}) {
  const bridge = getPersistBridge();
  if (!bridge) return writeUserData(userId, payload, options);

  const prepared = prepareUserDataWrite(userId, payload, options);
  if (!prepared.ok) return prepared.result;

  const { plan } = prepared;
  const key = dataKeys.get(userId);
  // Distinct from `plan.token`, which the in-process fallback below uses: a
  // child killed for timing out may still be writing, and the retry must not
  // reuse a path it could still be holding open.
  const workerToken = `${plan.token}w`;
  const batch = await bridge.runBatch({
    documents: plan.documents,
    keyHex: key ? Buffer.from(key).toString('hex') : null,
    token: workerToken,
  });

  /**
   * Tmp files the child may have left behind. It never renames anything, so
   * these are inert either way — but each one is a full copy of the workspace,
   * and a session that keeps timing out would pile them up until the next
   * launch swept them.
   */
  const discardWorkerStage = () => {
    for (const doc of plan.documents) stagedWriter.discard(`${doc.path}.${workerToken}.tmp`);
  };

  // Somebody else wrote for this user while we were staging — an exit flush, a
  // restore, an import. Our bytes, and every guard `prepareUserDataWrite` ran
  // against the workspace as it was, describe an older state; committing them
  // would undo the newer write. Checked before the worker's answer is even
  // looked at, because the in-process fallback below would commit exactly the
  // same stale bytes. The renderer resyncs on `write-conflict` and retries.
  if ((writeEpochByUser.get(userId) ?? 0) !== plan.epoch) {
    // Deliberately not `batch.staged`: the reply is untrusted here exactly as
    // it is below, and the tmp paths the child was told to use are the ones
    // that need removing. Following a reply that named something else would
    // leave a full copy of the workspace on disk under the real name.
    discardWorkerStage();
    console.warn('[cadence] discarding staged save — another writer committed first', { userId });
    return {
      ok: false,
      reason: 'write-conflict',
      // Without the current generation the renderer blocks persistence and has
      // no value to resync to, so every later edit is dropped until relaunch.
      writeGeneration: currentWriteGeneration(userId),
      error:
        t('Another save updated your data file before this one finished (for example cloud sync or a second app instance). Reload from disk or pull the latest snapshot, then retry your edits.'),
    };
  }

  // A batch that genuinely failed carries a `failure` and is a real error to
  // report. Everything else — the worker never answered, or answered with
  // something that is not the batch we sent — falls back to the in-process
  // write, which is always safe because nothing has been committed yet.
  const usable = batch.ok
    ? workerStageMatchesPlan(batch.staged, plan.documents, workerToken)
    : batch.reason !== 'unavailable' && !!batch.failure;

  if (!usable) {
    if (batch.ok) {
      console.error('[cadence] persistence worker returned an unexpected batch; saving in-process');
    }
    discardWorkerStage();
    return finishUserDataWrite(plan, stageWriteBatchInProcess(plan, userId));
  }

  return finishUserDataWrite(plan, batch);
}

/** The encrypt/decrypt pair for a user, or nothing at all for a plaintext account. */
function encryptionForUser(userId) {
  const key = dataKeys.get(userId);
  if (!key) return {};
  return {
    encrypt: (json) => encryptPayload(json, key),
    decrypt: (text) => decryptPayload(text, key),
  };
}

/**
 * Run every guard, decide what has to be written, and serialize it — without
 * changing a single byte on disk.
 *
 * Returns either a rejection to hand straight back to the caller, or a plan the
 * write phase can execute in this process or in the worker.
 *
 * @returns {{ ok: false; result: object } | { ok: true; plan: object }}
 */
function prepareUserDataWrite(
  userId,
  payload,
  {
    allowOverwriteUnreadable = false,
    writeGeneration = null,
    saveTimer = null,
    // The 25 MB cap exists to stop a renderer IPC payload from exhausting
    // memory, so only the renderer save path opts in. Restore, import-bundle,
    // rollback, legacy migration and password rotation must never be capped:
    // they are the paths a user with an oversized workspace needs in order to
    // get their data back, and refusing them would lock the data away.
    enforcePayloadSizeCap = false,
    // Routine autosave only. The caller must have just read the on-disk
    // workspace (so a shrink can be detected) before opting in; every other
    // caller keeps the unconditional snapshot.
    throttlePreSaveSnapshot = false,
    // The workspace currently on disk, as read by the caller in this same
    // tick. Used for shrink detection, for rollback, and — only when
    // `onDiskAlreadyValidated` is set — in place of re-reading the file.
    previousWorkspace = null,
    onDiskAlreadyValidated = false,
  } = {},
) {
  const file = dataPathForUser(userId);
  const reject = (result) => ({ ok: false, result });

  // Captured before invalidating: tells us which shard files are provably
  // untouched and what content they already hold, so identical shards can be
  // left alone instead of re-encrypted and re-fsync'd.
  const committedBeforeWrite = committedStateIfUnchanged(userId);
  // Anything written from here on invalidates the committed record: if this
  // save fails partway, the next one must go back to reading disk.
  lastCommittedByUser.delete(userId);

  if (isFutureDataVersion(payload)) {
    console.error('[cadence] refusing to write future data version', {
      userId,
      version: payload && typeof payload === 'object' ? payload.version : undefined,
    });
    return reject({
      ok: false,
      reason: 'unsupported-version',
      error:
        t('This workspace was saved by a newer version of Cadence. Update the app before saving changes.'),
    });
  }

  if (workspaceFileMayExist(file) && !allowOverwriteUnreadable) {
    // Any unreadable on-disk file (key, parse, io, …) must block overwrite.
    // Restore/import pass allowOverwriteUnreadable after an explicit user action.
    //
    // `onDiskAlreadyValidated` lets a caller that just read this exact file
    // hand the content over instead of paying for a second read+decrypt of the
    // whole workspace. It is only honoured together with the content itself,
    // so an unset or stale flag falls back to reading.
    let existingData;
    if (onDiskAlreadyValidated && previousWorkspace) {
      existingData = previousWorkspace;
    } else {
      const existing = readUserDataResult(userId);
      if (!existing.ok) {
        console.error(
          '[cadence] refusing to overwrite unreadable data file',
          { userId, reason: existing.reason },
        );
        return reject({
          ok: false,
          error:
            existing.reason === 'no-key' || existing.reason === 'bad-key'
              ? t('A data file already exists for this account but cannot be decrypted with the current session key. Refusing to overwrite. Use Settings → Backups & Recovery to inspect or restore your data.')
              : t('A data file already exists for this account but cannot be read. Refusing to overwrite. Use Settings → Backups & Recovery to inspect or restore your data.'),
          reason: existing.reason ?? 'unreadable',
        });
      }
      existingData = existing.data;
    }
    if (existingData && isFutureDataVersion(existingData)) {
      console.error('[cadence] refusing to overwrite newer-version workspace on disk', { userId });
      return reject({
        ok: false,
        reason: 'unsupported-version',
        error:
          t('This workspace was saved by a newer version of Cadence. Update the app before saving changes.'),
      });
    }
  }

  // Defence in depth against plaintext-leak: refuse to save when the
  // account is configured for encryption but the in-memory key is
  // missing. Without this guard, a stale renderer (or a session-only
  // resumed boot, see `account:session` above) would silently overwrite
  // an encrypted file with PLAINTEXT bytes the next time the user
  // typed anything. We never want to make encryption weaker mid-session.
  const key = dataKeys.get(userId);
  if (!key) {
    if (isSealedAccount(userId)) {
      console.error(
        '[cadence] refusing to write data: account is encrypted but no in-memory key',
        { userId, allowOverwriteUnreadable },
      );
      return reject({
        ok: false,
        reason: 'no-key',
        error:
          t('Your session is locked: the encryption key is no longer in memory. Please sign in again and retry.'),
      });
    }
  }

  const hadShards = listMonthlyShardPathsForUser(userId).length > 0;
  const { baseWorkspace, shards } = splitWorkspaceForMonthlyShards(
    payload && typeof payload === 'object' ? payload : {},
    { retainBaseBulk: true },
  );

  // Serialize every document exactly once. The base file keeps the full
  // monolithic workspace (older builds read only that file), so its JSON is
  // also the payload-size measurement used by the 25 MB cap — no throwaway
  // `JSON.stringify` of the same data just to count bytes.
  const baseBody =
    writeGeneration != null ? wrapCommitEnvelope(writeGeneration, baseWorkspace) : baseWorkspace;
  const baseJson = JSON.stringify(baseBody);
  const baseBytes = Buffer.byteLength(baseJson, 'utf8');

  // A month whose entities did not change serializes to the same bytes. When
  // its file is also provably untouched since we last wrote and verified it,
  // rewriting it would buy nothing and cost an encrypt plus two fsyncs. Editing
  // one note in the current month therefore stops rewriting every past month.
  const untouchedFiles = committedBeforeWrite
    ? unchangedPaths(fs, committedBeforeWrite.fingerprints)
    : new Set();
  const priorShardDigests = committedBeforeWrite?.shardDigests ?? new Map();

  const shardDocuments = Object.entries(shards).map(([monthKey, partial]) => {
    const shardPath = monthlyShardPathForUser(userId, monthKey);
    const json = JSON.stringify(wrapShardPayload(monthKey, partial));
    const digest = sha256Hex(json);
    return {
      monthKey,
      path: shardPath,
      json,
      digest,
      unchanged: untouchedFiles.has(shardPath) && priorShardDigests.get(shardPath) === digest,
    };
  });

  // Checked before anything is snapshotted or written so an oversized
  // workspace costs nothing but the serialization.
  if (enforcePayloadSizeCap && baseBytes > MAX_SAVE_PAYLOAD_BYTES) {
    return reject({
      ok: false,
      reason: 'too-large',
      error: t('Workspace exceeds 25 MB. Compact attachments or archive old items before saving.'),
    });
  }

  // Split integrity: the month buckets together must still hold every
  // shardable entity the payload came in with. This is a pure in-memory check
  // on data we already have, so it belongs here — before the first byte is
  // written — rather than after the commit, where the only remedy left is to
  // roll the whole workspace back from a snapshot.
  if (!shardRoundTripMatches(payload, unionShardEntities(shards))) {
    console.error('[cadence] refusing to write: monthly split dropped entities', { userId });
    return reject({
      ok: false,
      reason: 'verify-failed',
      error:
        t('Save verification failed: the monthly split did not account for every note or task, so nothing on disk was changed. Retry the save, or open Settings → Backups & Recovery if it keeps happening.'),
    });
  }
  saveTimer?.stage('serialize');

  // The size of what is on disk right now — which is also the size of what a
  // snapshot taken here would hold.
  const onDiskContentBytes = committedBeforeWrite?.baseBytes ?? null;
  const snapshotDecision = throttlePreSaveSnapshot
    ? decidePreSaveSnapshot({
        nowMs: Date.now(),
        lastSnapshotAtMs: lastSnapshotAtByUser.get(userId) ?? null,
        previousWorkspace,
        nextWorkspace: payload,
        // Counting entities cannot see a body being emptied, and todo / item
        // bodies have no revision history to fall back on. The serialized size
        // of the last verified write is recorded precisely so this comparison
        // costs nothing.
        previousContentBytes: onDiskContentBytes,
        nextContentBytes: baseBytes,
        snapshotContentBytes: lastSnapshotBytesByUser.get(userId) ?? null,
      })
    : { snapshot: true, reason: 'unconditional' };
  const preSaveSnapshot = snapshotDecision.snapshot
    ? // Falls back to the outgoing size when the on-disk one is unknown: it is
      // one save's worth off at most, which keeps the cumulative baseline
      // usable instead of discarding it.
      snapshotCurrentDataFile(userId, 'pre-save', onDiskContentBytes ?? baseBytes)
    : null;
  // A lifecycle snapshot records no size, and a snapshot of a workspace that
  // is not on disk yet writes nothing at all — both leave the cumulative
  // baseline unset. Without a seed it would stay unset for as long as the
  // throttle holds, and the erasing it exists to catch would go unnoticed for
  // exactly as long. The state this save is about to replace is what the last
  // snapshot holds, so it is the right thing to measure against.
  if (!lastSnapshotBytesByUser.has(userId)) {
    lastSnapshotBytesByUser.set(userId, onDiskContentBytes ?? baseBytes);
  }
  saveTimer?.stage('snapshot');

  /**
   * Put the workspace back the way it was when this write started.
   *
   * Prefers the snapshot this save just took; when the snapshot was throttled
   * away, falls back to the workspace the caller read moments ago. The
   * in-memory copy is the same content the snapshot would have held, so a
   * throttled save is no less recoverable than an unthrottled one.
   *
   * A rollback is itself a write, so it can fail for the very reason that made
   * the original write fail (a full disk, a revoked permission) and ask to roll
   * itself back. `rollingBackUsers` makes the second request a no-op: one
   * attempt, then report the failure and leave the disk alone. Without it a
   * persistently failing device turns every save into an unbounded recursion
   * that would hang the main process.
   */
  const rollbackToPreSaveState = () => {
    if (rollingBackUsers.has(userId)) {
      console.warn('[cadence] rollback already in progress; not retrying', { userId });
      return;
    }
    rollingBackUsers.add(userId);
    try {
      if (preSaveSnapshot) {
        const rollback = loadWorkspaceFromBackupSet(userId, preSaveSnapshot);
        if (rollback.ok) {
          commitUserData(userId, rollback.workspace, { allowOverwriteUnreadable: true });
          return;
        }
      }
      if (previousWorkspace) {
        commitUserData(userId, previousWorkspace, { allowOverwriteUnreadable: true });
      }
    } catch (err) {
      console.warn('[cadence] pre-save rollback failed', err);
    } finally {
      rollingBackUsers.delete(userId);
    }
  };

  const willHaveShards = shardDocuments.length > 0;
  if (!hadShards && willHaveShards) {
    // Same on-disk state as the pre-save snapshot above, so it carries the
    // same baseline rather than clearing it.
    snapshotCurrentDataFile(userId, 'pre-monthly-layout', onDiskContentBytes ?? baseBytes);
  }

  return {
    ok: true,
    plan: {
      userId,
      payload,
      file,
      baseJson,
      baseBytes,
      shards,
      shardDocuments,
      writeGeneration,
      saveTimer,
      rollbackToPreSaveState,
      // The base workspace is staged first so a partially committed batch
      // never leaves shards ahead of an outdated (or missing) base file.
      documents: [
        { path: file, json: baseJson },
        ...shardDocuments.filter((doc) => !doc.unchanged).map(({ path: p, json }) => ({ path: p, json })),
      ],
      token: `m${Date.now().toString(36)}-${(writeTokenCounter += 1).toString(36)}`,
      epoch: writeEpochByUser.get(userId) ?? 0,
      // The key these bytes are sealed under. Recorded here rather than read
      // back after the commit so the committed record always describes the key
      // the files actually hold, even if the session ends mid-save.
      keyFingerprint: dataKeyFingerprint(userId),
    },
  };
}

/**
 * The staging code also runs in the persistence worker, whose texts are always English; the window shows them in the
 * interface language. Unknown texts pass through unchanged.
 * @param {unknown} text
 */
function persistFailureText(text) {
  switch (text) {
    case 'I/O error while writing data file.':
      return t('I/O error while writing data file.');
    case 'Could not confirm your data reached durable storage. Retry the save; your previous file is unchanged.':
      return t('Could not confirm your data reached durable storage. Retry the save; your previous file is unchanged.');
    case 'Could not encrypt your workspace. Nothing was written.':
      return t('Could not encrypt your workspace. Nothing was written.');
    case 'Save verification failed: the re-read workspace does not match what was written. Nothing was changed on disk.':
      return t('Save verification failed: the re-read workspace does not match what was written. Nothing was changed on disk.');
    case 'The persistence worker received an unusable encryption key.':
      return t('The persistence worker received an unusable encryption key.');
    case 'The persistence worker failed. Nothing was written.':
      return t('The persistence worker failed. Nothing was written.');
    case 'The persistence worker failed.':
      return t('The persistence worker failed.');
    default:
      return text;
  }
}

/**
 * Make a staged batch visible and confirm the save as a whole.
 *
 * Verification is two independent guarantees, and neither one needs the whole
 * workspace read back, decrypted, parsed and merged — both have already run by
 * the time anything becomes visible:
 *
 *   1. Durability — `stageWriteBatch` read every staged file back off disk and
 *      compared its decrypted plaintext byte-for-byte with what it was handed,
 *      before any of it became visible. Renaming does not touch the bytes, so
 *      checking before the rename is at least as strong as checking after it,
 *      and it means a mismatch never becomes visible in the first place.
 *      Shards this save skipped are covered by `unchangedPaths`, which proved
 *      they still hold previously verified content.
 *   2. Split integrity — `prepareUserDataWrite` compared the payload against
 *      the union of the shard buckets, the same id-set check the old full
 *      re-read performed, in memory and before the first byte was written.
 *
 * What is left here is the commit itself, which is why the only failure path
 * below is a rename that did not complete.
 */
function finishUserDataWrite(plan, staged) {
  const {
    userId,
    payload,
    file,
    baseBytes,
    shards,
    shardDocuments,
    writeGeneration,
    saveTimer,
    rollbackToPreSaveState,
  } = plan;

  if (!staged.ok) {
    const { failure } = staged;
    console.error('[cadence] workspace write failed', {
      userId,
      failedFile: failure.path ? path.basename(failure.path) : undefined,
      reason: failure.reason,
    });
    // No rollback: staging writes only tmp files, so a failure here leaves the
    // workspace byte-identical to before the save. Rewriting it from a
    // snapshot would be a real write done for no reason.
    return {
      ok: false,
      reason: failure.reason ?? 'io',
      error:
        failure.reason === 'verify-failed'
          ? t('Save verification failed: the bytes written did not read back as written, so nothing on disk was changed. Retry the save, or open Settings → Backups & Recovery if it keeps happening.')
          : persistFailureText(failure.error) || t('I/O error while writing data file.'),
    };
  }

  // Everything from the snapshot mark to here is the encrypt / write / fsync /
  // read-back-verify half, whichever process ran it.
  saveTimer?.stage('encrypt-write');

  bumpWriteEpoch(userId);
  const committed = commitWriteBatch(staged.staged, stagedWriter);
  if (!committed.ok) {
    console.error('[cadence] failed to commit workspace write', {
      userId,
      failedFile: path.basename(committed.failure.path),
    });
    rollbackToPreSaveState();
    return {
      ok: false,
      reason: committed.failure.reason ?? 'io',
      error: t('I/O error while writing data file.'),
    };
  }

  // A month that no longer holds any entity must stop contributing to the
  // merge. Unlink is the normal outcome; when the file cannot be removed — a
  // Windows share violation from a sync client or antivirus, a permission that
  // was revoked — it is emptied instead, because the read path treats shards as
  // canonical and a stale one would resurrect every item the user just deleted.
  // The old post-save re-read caught this by comparing the merged workspace
  // against the payload. Staged verification only sees the files this save
  // wrote, so the case is checked here explicitly.
  const strandedMonths = [];
  for (const { monthKey, path: shardPath } of listMonthlyShardPathsForUser(userId)) {
    if (Object.prototype.hasOwnProperty.call(shards, monthKey)) continue;
    try {
      fs.unlinkSync(shardPath);
      continue;
    } catch (err) {
      console.warn('[cadence] failed to remove empty monthly shard', shardPath, err);
    }
    const emptied = writeEncryptedObject(
      userId,
      shardPath,
      wrapShardPayload(monthKey, { notes: [], todoItems: [], items: [] }),
    );
    if (!emptied.ok) strandedMonths.push(monthKey);
  }

  if (strandedMonths.length) {
    console.error('[cadence] stale monthly shards left on disk', { userId, months: strandedMonths });
    rollbackToPreSaveState();
    return {
      ok: false,
      reason: 'verify-failed',
      error:
        t('Save verification failed: an archived month could not be cleared, so deleted items would come back on the next load. Your previous files were snapshotted — use Settings → Backups & Recovery to restore.'),
    };
  }

  saveTimer?.stage('commit');

  // Verified: record what is on disk so the next save can prove the files are
  // untouched with a stat instead of re-reading and decrypting all of them.
  //
  // Unless the session ended while this save was in flight — a logout or a
  // password change between staging and commit. The record holds a decrypted
  // workspace, which must not outlive the key that protects it, and a record
  // sealed under a key that is gone could never be trusted by a later save
  // anyway. Dropping it costs one full read on the next save and nothing else.
  if (plan.keyFingerprint === dataKeyFingerprint(userId)) {
    lastCommittedByUser.set(userId, {
      workspace: payload,
      writeGeneration,
      baseBytes,
      keyFingerprint: plan.keyFingerprint,
      fingerprints: captureFileFingerprints(fs, [
        file,
        ...shardDocuments.map(({ path: shardPath }) => shardPath),
      ]),
      shardDigests: new Map(shardDocuments.map((doc) => [doc.path, doc.digest])),
    });
  }

  setImmediate(() => {
    try {
      pruneOrphanAttachments(userId, payload);
    } catch (err) {
      console.warn('[cadence] deferred attachment GC failed', err);
    }
  });
  return { ok: true };
}

function readSessionFile() {
  const o = readJsonSafe(sessionPath(), null);
  if (!o || typeof o.userId !== 'string' || !o.userId) return null;
  return o.userId;
}

/**
 * The signed-in account. An account that only appeared in the session file while the app runs is nobody's
 * session until `account:session` or a sign-in makes it the current one, so nothing is read or written for it.
 */
function readSessionUserId() {
  const uid = readSessionFile();
  return uid && pinGuard.isBound() && !pinGuard.isBoundTo(uid) ? null : uid;
}

function writeSession(userId) {
  const wrote = writeJsonSafe(sessionPath(), { userId });
  // File mode is session-scoped: files another account had open end now, with their backups.
  if (wrote) externalFiles.onAccountChanged(userId);
  if (wrote) pinGuard.bind(userId);
  if (pinStatus().enabled) lockGate.onPinSet();
  // A session (re)started: with a PIN set the renderer shows its lock screen first, so the gate closes too.
  lockGate.onSessionOrRendererReset();
  return wrote;
}

function clearSession() {
  try {
    const p = sessionPath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    /* ignore */
  }
  // Signed out: every open file ends and its backups go (a folder whose write never verified stays).
  externalFiles.onAccountChanged(null);
  fileCopies.clearOpened();
  pinGuard.bind(null);
  lockGate.onSignedOut();
}

/**
 * Every account on this device. The file holds what nothing else gives back (the salt a password becomes the data key
 * with, the recovery envelope), so one that is there but cannot be read or parsed is `unreadable`, never "no accounts".
 * @returns {{ users: any[]; unreadable?: true }}
 */
function readAccounts() {
  try {
    const text = readTextIfPresent(accountsPath());
    if (text === null) return { users: [] };
    const { users } = JSON.parse(text);
    if (Array.isArray(users)) return { users };
    console.error('[cadence] the accounts file holds no list of accounts');
  } catch (err) {
    console.error('[cadence] the accounts file could not be read', err?.code || err?.message);
  }
  return { users: [], unreadable: true };
}

/** Refuses a list that came from a failed read: writing it would drop every account on the device. */
function writeAccounts(accounts) {
  if (accounts.unreadable) return false;
  return writeJsonSafe(accountsPath(), accounts);
}

/** The reply when an account was not found: `message`, unless the accounts could not be read at all. */
function accountNotFound(accounts, message) {
  return {
    ok: false,
    error: accounts.unreadable
      ? t('The list of accounts on this computer could not be read, so nothing was changed. Try again in a moment.')
      : message,
  };
}

/** Whether this account's files are encrypted. Unknown counts as yes, so nothing is written or exported in the clear. */
function isSealedAccount(uid) {
  const accounts = readAccounts();
  const account = accounts.users.find((x) => x.id === uid);
  return account ? typeof account.encSalt === 'string' && !!account.encSalt : !!accounts.unreadable;
}

function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

// ---------- Window -------------------------------------------------------------

/**
 * Open a URL in the user's default browser, but ONLY for protocols we trust.
 * `shell.openExternal` will happily hand off `file:`, custom app schemes, and
 * other handlers to the OS, which is a privilege-escalation surface if a URL
 * ever originates from untrusted content. We hard-allow http/https/mailto and
 * drop everything else.
 */
function openExternalSafe(url) {
  if (typeof url !== 'string' || !url) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'mailto:') {
    console.warn(LOG_TAG, 'blocked openExternal for disallowed protocol', parsed.protocol);
    return false;
  }
  shell.openExternal(url).catch((err) => {
    console.warn(LOG_TAG, 'openExternal failed', err);
  });
  return true;
}

function loadMainPage(win) {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

const windowRecovery = createWindowRecovery({
  getWindow: () => mainWindow,
  load: loadMainPage,
  isBusy: () => windowsClosing() || isBackgroundQuitting() || quitSave.isWaiting() || importsRunning > 0 || workspaceImportLockUid !== null,
  ask: (win, options) => dialog.showMessageBox(win, options),
  quit: () => requestQuitFromBackground(),
  onReloaded: (win) => {
    if (win.isVisible()) notify(t('Cadence reopened its window after an error'), t('What was saved is safe. The last few seconds of typing may be missing.'));
  },
});

/** A message from macOS or the desktop about Cadence itself; a click opens the window. Best effort. */
function notify(title, body) {
  try {
    if (!Notification.isSupported()) return null;
    const n = new Notification({ title, body });
    n.on('click', () => showMainWindow());
    n.show();
    return n;
  } catch (err) {
    console.warn('[cadence] notification failed', err);
    return null;
  }
}

/** After a start by an assistant: the one thing the user has to do, without taking them out of what they are doing. */
function askToUnlockForAgent() {
  if (lockGate.contentAllowed()) return;
  const asked = notify(t('Cadence is locked'), t('An assistant wants to use your notes and tasks. Click to unlock Cadence.'));
  if (!asked) return;
  const off = lockGate.subscribe((state) => {
    if (!state.contentAllowed) return;
    off();
    asked.close();
  });
}

/**
 * @param {{ startHidden?: boolean }} [options] startHidden: load the renderer without showing the window
 *   (launch at login into the menu bar, or a quick capture that needs the renderer while the window is closed).
 */
function createWindow(options = {}) {
  if (windowsClosing()) return;
  // In packaged builds electron-builder bakes the platform-specific icon
  // (`.icns` / `.ico`) into the bundle, so the OS uses it everywhere
  // automatically. In dev mode there's no bundle — Electron would fall
  // back to its default globe icon for the window's title-bar / taskbar
  // entry unless we point it at our PNG explicitly.
  const devIconPath = path.join(__dirname, '..', 'build', 'icon.png');
  const devIcon = fs.existsSync(devIconPath) ? devIconPath : undefined;

  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 880,
    minHeight: 560,
    title: 'Cadence',
    backgroundColor: '#0b0b10',
    show: false,
    autoHideMenuBar: false,
    icon: devIcon,
    // macOS only: no native title bar, the top bar carries the traffic lights. `{}` elsewhere.
    ...windowChromeOptions(process.platform),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  // Show only when the renderer has painted to avoid white flashes.
  mainWindow.once('ready-to-show', () => {
    if (options.startHidden) return;
    mainWindow.show();
  });
  mainWindow.once('show', () => (windowSeen = true));

  mainWindow.on('closed', () => {
    mainWindow = null;
    quitSave.setReady(false);
    captureRelay.setReady(false);
    captureRelay.failAll('unavailable');
    agentAccess.relay.setReady(false);
    agentAccess.relay.failAll('not_ready');
    stickies.onMainRendererReset('closed');
    externalFiles.onMainRendererReset('closed');
    lockGate.onSessionOrRendererReset();
  });

  // A new document (first load, reload) starts on the renderer's lock screen when a PIN is set; it must
  // also say again that it listens for quick capture.
  mainWindow.webContents.on('did-navigate', () => {
    quitSave.setReady(false);
    captureRelay.setReady(false);
    // The old document may have created what it was sent before it went away: never resend, never claim.
    captureRelay.failSent();
    agentAccess.relay.setReady(false);
    agentAccess.relay.failAll('not_ready');
    stickies.onMainRendererReset('navigated');
    externalFiles.onMainRendererReset('navigated');
    lockGate.onSessionOrRendererReset();
  });

  // A page's beforeunload (an unsaved Profile or sketch draft) kept the window open while quitting. Electron
  // then cancels the quit (app.quit docs). Not calling preventDefault keeps the page and its draft. Undo our
  // own quit state too, or the app would stay running with no window, no menu bar icon and (in "menu bar
  // only") no Dock icon, and every later Quit would be ignored by `before-quit`.
  mainWindow.webContents.on('will-prevent-unload', () => {
    if (!appQuittingConfirmed && !isBackgroundQuitting()) return; // a reload: Electron keeps the page
    console.warn(LOG_TAG, 'quit cancelled: the page has unsaved changes');
    cancelAppQuit();
    showMainWindow();
  });

  // Native fullscreen hides the traffic lights, so the renderer drops the space it reserves for them.
  // `win` is captured: the 'closed' handler above nulls `mainWindow`.
  const win = mainWindow;
  const sendFullScreen = (isFullScreen) => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send('window:fullScreenChanged', isFullScreen);
  };
  win.on('enter-full-screen', () => sendFullScreen(true));
  win.on('leave-full-screen', () => sendFullScreen(false));

  // Open any target=_blank / external link in the user's default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });

  // Block in-app navigations to anything other than our origin / dev URL.
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowed = process.env.VITE_DEV_SERVER_URL;
    if (allowed && targetUrl.startsWith(allowed)) return;
    // Production renders from dist/index.html (a file:// URL). Permit
    // navigations that stay inside the built app bundle (reload, hash routing)
    // but refuse arbitrary file:// targets — a renderer XSS must not be able to
    // pull `file:///etc/passwd` (or any local file) into the window.
    if (targetUrl.startsWith('file://')) {
      try {
        const distDir = path.join(__dirname, '..', 'dist');
        const target = path.resolve(decodeURIComponent(new URL(targetUrl).pathname));
        if (target === path.join(distDir, 'index.html') || isPathInside(distDir, target)) return;
      } catch {
        /* fall through to deny */
      }
    }
    event.preventDefault();
    openExternalSafe(targetUrl);
  });

  loadMainPage(mainWindow);
  if (process.env.VITE_DEV_SERVER_URL) {
    // Dev convenience: log every renderer load failure to the main-process
    // console so a "stuck on blank window" symptom always has a paper trail
    // visible in the terminal that started `npm run dev`. Without this the
    // user sees a black window and has to manually pop DevTools to figure
    // out whether Vite is even reachable.
    mainWindow.webContents.on('did-fail-load', (_e, errorCode, errorDesc, validatedURL) => {
      console.error(LOG_TAG, 'renderer failed to load', { errorCode, errorDesc, validatedURL });
    });
    mainWindow.webContents.on('render-process-gone', (_e, details) => {
      console.error(LOG_TAG, 'renderer process gone', details);
    });
  }

  mainWindow.webContents.once('did-finish-load', () => {
    flushPendingDeepLink();
  });

  // A crashed page took its open files with it: file mode forgets them. Their backups stay until the file's
  // next close, sign-out, quit or start-up (a 'recovered' copy may hold text nobody was asked about).
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    // The lock screen went with the page, so nothing outside it may show content either.
    lockGate.onSessionOrRendererReset();
    quitSave.setReady(false);
    // Nobody is there to answer an agent: say so at once, not after a wait for each request.
    agentAccess.relay.setReady(false);
    agentAccess.relay.failAll('not_ready');
    externalFiles.onMainRendererReset('crashed');
    windowRecovery.crashed(win, details?.reason);
  });

  attachWindowCloseHandler(mainWindow);
  // After the background handler: a close it turned into a hide keeps the renderer and is not asked about.
  externalFiles.guardWindowClose(mainWindow, () => appQuittingConfirmed || isBackgroundQuitting());
}

// ---------- Application menu ---------------------------------------------------

/**
 * A menu item that keeps its English label as it is (a `role` item: Electron's own label); in Turkish it gets the
 * label Turkish macOS uses. English menus stay exactly as they were.
 * @param {Record<string, unknown>} item @param {() => string} turkishLabel
 */
function roleItem(item, turkishLabel) {
  return i18n.getLanguage() === 'tr' ? { ...item, label: turkishLabel() } : item;
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const appName = app.name || 'Cadence';
  // App shortcuts (electron/shortcuts/menuItems.cjs): accelerators follow the user's bindings; the menu is
  // rebuilt when they change.
  const commands = buildAppCommandMenuItems((id) => shortcuts.appAccelerator(id), sendAppCommand);

  const template = [
    ...(isMac
      ? [
          {
            label: appName,
            submenu: [
              { role: 'about', label: t('About {app}', { app: appName }) },
              { type: 'separator' },
              {
                label: t('Check for Updates…'),
                click: () => {
                  // Funnel through `runUpdateCheck` so the policy guard
                  // applies here too — otherwise an enterprise build with
                  // `updateCheck=false` could still hit GitHub via the
                  // macOS app menu.
                  void runUpdateCheck('menu', { force: true });
                },
              },
              { type: 'separator' },
              commands.settings,
              { type: 'separator' },
              roleItem({ role: 'services' }, () => tc('menu', 'Services')),
              { type: 'separator' },
              { role: 'hide', label: t('Hide {app}', { app: appName }) },
              roleItem({ role: 'hideOthers' }, () => tc('menu', 'Hide Others')),
              roleItem({ role: 'unhide' }, () => tc('menu', 'Show All')),
              { type: 'separator' },
              { role: 'quit', label: t('Quit {app}', { app: appName }) },
            ],
          },
        ]
      : []),
    {
      label: tc('menu', 'File'),
      submenu: [
        ...commands.file,
        { type: 'separator' },
        ...(isMac ? [] : [commands.settings, { type: 'separator' }]),
        isMac ? { role: 'close', label: t('Close Window') } : roleItem({ role: 'quit' }, () => tc('menu', 'Exit')),
      ],
    },
    {
      label: tc('menu', 'Edit'),
      submenu: [
        roleItem({ role: 'undo' }, () => tc('menu', 'Undo')),
        roleItem({ role: 'redo' }, () => tc('menu', 'Redo')),
        { type: 'separator' },
        roleItem({ role: 'cut' }, () => tc('menu', 'Cut')),
        roleItem({ role: 'copy' }, () => tc('menu', 'Copy')),
        roleItem({ role: 'paste' }, () => tc('menu', 'Paste')),
        ...(isMac
          ? [
              roleItem({ role: 'pasteAndMatchStyle' }, () => tc('menu', 'Paste and Match Style')),
              roleItem({ role: 'delete' }, () => tc('menu', 'Delete')),
              roleItem({ role: 'selectAll' }, () => tc('menu', 'Select All')),
            ]
          : [
              roleItem({ role: 'delete' }, () => tc('menu', 'Delete')),
              { type: 'separator' },
              roleItem({ role: 'selectAll' }, () => tc('menu', 'Select All')),
            ]),
      ],
    },
    {
      label: tc('menu', 'View'),
      submenu: [
        ...commands.view,
        { type: 'separator' },
        roleItem({ role: 'reload' }, () => tc('menu', 'Reload')),
        roleItem({ role: 'forceReload' }, () => tc('menu', 'Force Reload')),
        ...(app.isPackaged ? [] : [roleItem({ role: 'toggleDevTools' }, () => tc('menu', 'Toggle Developer Tools'))]),
        { type: 'separator' },
        roleItem({ role: 'resetZoom' }, () => tc('menu', 'Actual Size')),
        roleItem({ role: 'zoomIn' }, () => tc('menu', 'Zoom In')),
        roleItem({ role: 'zoomOut' }, () => tc('menu', 'Zoom Out')),
        { type: 'separator' },
        roleItem({ role: 'togglefullscreen' }, () => tc('menu', 'Toggle Full Screen')),
      ],
    },
    {
      label: tc('menu', 'Window'),
      submenu: [
        roleItem({ role: 'minimize' }, () => tc('menu', 'Minimize')),
        roleItem({ role: 'zoom' }, () => tc('menu', 'Zoom')),
        ...(isMac
          ? [
              { type: 'separator' },
              roleItem({ role: 'front' }, () => tc('menu', 'Bring All to Front')),
              { type: 'separator' },
              roleItem({ role: 'window' }, () => tc('menu', 'Window')),
            ]
          : [roleItem({ role: 'close' }, () => tc('menu', 'Close'))]),
      ],
    },
    {
      ...roleItem({ role: 'help' }, () => tc('menu', 'Help')),
      submenu: [
        ...commands.help,
        roleItem(
          {
            label: 'User guide',
            click: () => {
              // The main window only: a focused sticky note (or the quick note window) must never load the app.
              const win = mainWindow;
              if (!win || win.isDestroyed()) return;
              const url = win.webContents.getURL();
              const base = url.split('#')[0];
              void win.loadURL(`${base}#/guide`);
            },
          },
          () => t('User guide'),
        ),
        {
          label: t('Project on GitHub'),
          click: () => {
            openExternalSafe('https://github.com/sercancelenk/cadence');
          },
        },
        {
          label: t('Report an Issue'),
          click: () => {
            openExternalSafe('https://github.com/sercancelenk/cadence/issues/new');
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- Auto-update --------------------------------------------------------

let updaterInstance = null;
let lastUpdaterEvent = null;
/** Settings → "betas too": read once, lazily, so a bad file never holds up the start. */
let betaChoiceInstance = null;
function getBetaChoice() {
  if (!betaChoiceInstance) {
    betaChoiceInstance = createBetaChoice({
      fs,
      userDataDir: app.getPath('userData'),
      appVersion: app.getVersion(),
      isChecking: () => updateCheckInFlight,
      recheck: () => runUpdateCheck('beta-choice', { minGapMs: 0 }),
    });
  }
  return betaChoiceInstance;
}

/** "What's new" after an update: which version this device has seen (electron/updates/whatsNewMark.cjs). */
let whatsNewMarkInstance = null;
function getWhatsNewMark() {
  if (!whatsNewMarkInstance) {
    whatsNewMarkInstance = createWhatsNewMark({
      fs,
      userDataDir: app.getPath('userData'),
      appVersion: app.getVersion(),
      hadAccounts: () => {
        const accounts = readAccounts();
        return !!accounts.unreadable || accounts.users.length > 0;
      },
    });
  }
  return whatsNewMarkInstance;
}

// ---- Auto-update scheduling --------------------------------------------
//
// We trigger an update probe in four situations:
//
//   1. ~15 s after app launch (first-paint settled).
//   2. Every 6 h while the app stays open (`PERIODIC_CHECK_INTERVAL_MS`).
//   3. When a window regains focus AND ≥ 2 h since the last successful
//      check (`FOCUS_CHECK_MIN_GAP_MS`). Catches "laptop was asleep for
//      8 h, user just came back" without spamming on every focus flip.
//   4. Settings → "Check for updates" button (manual, bypasses gates).
//
// Every automatic trigger goes through `runUpdateCheck(reason, opts)`,
// which applies:
//   - `THROTTLE_MIN_GAP_MS` (30 min) so no two automatic checks land
//     closer together than that, even across triggers.
//   - Online gate (`navigator.onLine`-equivalent via `net.isOnline()`).
//   - Persistent `lastCheckedAt` in the user-data dir, so a quit /
//     relaunch within 30 min doesn't re-check.
//
// The manual Settings button passes `{ force: true }` and is free of
// the throttle / interval logic — the user explicitly asked.

const STARTUP_CHECK_DELAY_MS = 15 * 1000;
const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FOCUS_CHECK_MIN_GAP_MS = 2 * 60 * 60 * 1000;
const THROTTLE_MIN_GAP_MS = 30 * 60 * 1000;

let updateCheckTimer = null;
let updateCheckInFlight = false;

function updateStateFilePath() {
  return path.join(app.getPath('userData'), UPDATE_STATE_FILENAME);
}

function readLastUpdateCheckAt() {
  try {
    const raw = fs.readFileSync(updateStateFilePath(), 'utf8');
    const parsed = JSON.parse(raw);
    const v = parsed && typeof parsed.lastCheckedAt === 'number' ? parsed.lastCheckedAt : 0;
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

function writeLastUpdateCheckAt(ts) {
  try {
    const dir = app.getPath('userData');
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* exists */ }
    fs.writeFileSync(updateStateFilePath(), JSON.stringify({ lastCheckedAt: ts }));
  } catch (err) {
    // Non-fatal: throttle just degrades to "ask every time" until next
    // successful write. We deliberately don't crash on a writable-FS
    // hiccup here.
    console.warn('[cadence] could not persist update-check state', err);
  }
}

function isOnlineForUpdateCheck() {
  try {
    // `net.isOnline()` (Electron 19+) consults the OS's network stack
    // rather than just inspecting whether an interface exists. We fall
    // through to `true` if the API isn't available so older builds keep
    // the old "try anyway" behaviour.
    const { net } = require('electron');
    if (net && typeof net.isOnline === 'function') return !!net.isOnline();
  } catch { /* ignore */ }
  return true;
}

function broadcastUpdaterEvent(event) {
  lastUpdaterEvent = event;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('updater:event', event);
    }
  }
}

/**
 * Single entry-point for all auto-update probes.
 *
 * @param {string} reason  short label for logs ("launch", "periodic",
 *                         "focus", "manual"). Helps when reading the
 *                         devtools console of a deployed build.
 * @param {{ force?: boolean, minGapMs?: number }} [opts]
 *        - `force: true`     skips the throttle. Used by the Settings
 *                            button so the user always sees a fresh
 *                            answer.
 *        - `minGapMs`        overrides `THROTTLE_MIN_GAP_MS` (focus
 *                            uses 2 h instead of 30 min so a focus
 *                            check that lands inside the throttle
 *                            window still no-ops).
 * @returns {Promise<{ ok: boolean, skipped?: string }>}
 */
async function runUpdateCheck(reason, opts = {}) {
  // Defence in depth: policy or enterprise build may forbid hitting the
  // GitHub Releases endpoint. The renderer hides the "Check for updates"
  // button when `features.updateCheck` is false, but the periodic
  // background timer below also calls this function — and so does the
  // OS-level "Check for Updates…" menu item — so we must refuse here
  // too. Air-gapped enterprise deployments rely on this.
  if (!isFeatureAllowed('updateCheck')) {
    console.log(`[cadence] skip update check (${reason}): disabled by policy`);
    return { ok: false, skipped: 'policy' };
  }
  const u = getAutoUpdater();
  if (!u) return { ok: false, skipped: 'no-updater' };
  if (updateCheckInFlight) return { ok: false, skipped: 'in-flight' };

  const now = Date.now();
  if (!opts.force) {
    if (!isOnlineForUpdateCheck()) {
      console.log(`[cadence] skip update check (${reason}): offline`);
      return { ok: false, skipped: 'offline' };
    }
    const last = readLastUpdateCheckAt();
    const gap = opts.minGapMs ?? THROTTLE_MIN_GAP_MS;
    if (last && now - last < gap) {
      const mins = Math.round((gap - (now - last)) / 60000);
      console.log(`[cadence] skip update check (${reason}): throttled (${mins} min remaining)`);
      return { ok: false, skipped: 'throttled' };
    }
  }

  updateCheckInFlight = true;
  console.log(`[cadence] update check (${reason})`);
  // Stamp BEFORE the await so a slow check still occupies its throttle
  // window. If the check throws we restore `prev` in the catch so the
  // next legitimate check isn't penalised by a failed one.
  const prev = readLastUpdateCheckAt();
  writeLastUpdateCheckAt(now);
  try {
    const { allowPrerelease } = await getBetaChoice().applyTo(u);
    const result = await u.checkForUpdatesAndNotify();
    getBetaChoice().noteCheckResult(result, allowPrerelease);
    return { ok: true };
  } catch (err) {
    console.error(`[cadence] update check (${reason}) failed`, err);
    try { writeLastUpdateCheckAt(prev); } catch { /* ignore */ }
    return { ok: false, skipped: 'error' };
  } finally {
    updateCheckInFlight = false;
    getBetaChoice().checkEnded();
  }
}

function getAutoUpdater() {
  if (updaterInstance) return updaterInstance;
  if (!app.isPackaged) return null;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => {
      broadcastUpdaterEvent({ status: 'checking' });
    });
    autoUpdater.on('update-available', (info) => {
      broadcastUpdaterEvent({
        status: 'available',
        version: info && typeof info.version === 'string' ? info.version : undefined,
        releaseDate: info && typeof info.releaseDate === 'string' ? info.releaseDate : undefined,
      });
    });
    autoUpdater.on('update-not-available', (info) => {
      // Something macOS already holds is installed on quit whatever this check found: say that, not "up to date".
      const staged = getBetaChoice().stagedVersion();
      if (staged) {
        broadcastUpdaterEvent({ status: 'downloaded', version: staged });
        return;
      }
      broadcastUpdaterEvent({
        status: 'not-available',
        version: (info && typeof info.version === 'string' ? info.version : undefined) || app.getVersion(),
      });
    });
    autoUpdater.on('download-progress', (p) => {
      broadcastUpdaterEvent({
        status: 'downloading',
        percent: typeof p?.percent === 'number' ? p.percent : 0,
        transferred: typeof p?.transferred === 'number' ? p.transferred : 0,
        total: typeof p?.total === 'number' ? p.total : 0,
        bytesPerSecond: typeof p?.bytesPerSecond === 'number' ? p.bytesPerSecond : 0,
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      getBetaChoice().noteDownloaded(info && typeof info.version === 'string' ? info.version : undefined);
      broadcastUpdaterEvent({
        status: 'downloaded',
        version: info && typeof info.version === 'string' ? info.version : undefined,
      });
    });
    // Betas were given up while one was coming in. A new check follows, unless there is no connection now.
    autoUpdater.on('update-cancelled', () => broadcastUpdaterEvent({ status: 'not-available', version: app.getVersion() }));
    autoUpdater.on('error', (err) => {
      console.error('[cadence] autoUpdater error', err);
      broadcastUpdaterEvent({
        status: 'error',
        message: err && typeof err.message === 'string' ? err.message : String(err),
      });
    });

    updaterInstance = autoUpdater;
    return autoUpdater;
  } catch (err) {
    console.error('[cadence] electron-updater unavailable', err);
    return null;
  }
}

function startPeriodicUpdateCheck() {
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  updateCheckTimer = setInterval(() => {
    runUpdateCheck('periodic').catch(() => { /* logged inside */ });
  }, PERIODIC_CHECK_INTERVAL_MS);
}

function setupAutoUpdater() {
  const u = getAutoUpdater();
  if (!u) return;

  // 1) Initial check, after a short delay so first paint and IPC handshake
  //    settle. 15 s is the "long enough to be invisible, short enough that
  //    a user who launched specifically to update still gets it before
  //    closing again" sweet spot used by VS Code / Notion.
  setTimeout(() => {
    runUpdateCheck('launch').catch(() => { /* logged inside */ });
  }, STARTUP_CHECK_DELAY_MS);

  // 2) Periodic check while the app stays open. 6 h covers a typical
  //    workday with a single morning + afternoon poll. Slack uses 24 h,
  //    Spotify ~4 h; 6 h sits in the middle and respects long-running
  //    macOS sessions where people never quit.
  startPeriodicUpdateCheck();

  // 3) Focus-based "came back from sleep / background" check. We use the
  //    raised gap (`FOCUS_CHECK_MIN_GAP_MS`, 2 h) instead of the default
  //    throttle here because focus events fire on every alt-tab — we
  //    only care about returning from a genuine away period.
  app.on('browser-window-focus', () => {
    runUpdateCheck('focus', { minGapMs: FOCUS_CHECK_MIN_GAP_MS }).catch(() => { /* logged inside */ });
  });
}

// Coordinated quit: ask renderer to flush debounced saves before teardown.
let appQuittingConfirmed = false;
/** While set, renderer saves are deferred (import/replace on main process). */
let workspaceImportLockUid = null;
/** Imports still bringing in images and history; they take a while and must not be cut off. */
let importsRunning = 0;
async function whileImporting(run) {
  importsRunning += 1;
  try {
    return await run();
  } finally {
    importsRunning -= 1;
    if (!importsRunning) quitSave.importEnded();
  }
}

const importJournal = createImportJournal({
  fs,
  fileFor: (uid) => path.join(app.getPath('userData'), `${DATA_FILE_PREFIX}-import-${uid}.json`),
  writeFile: (file, text) => writeJsonText(file, text),
});

const importNotNoted = () => ({
  ok: false,
  error: t('Could not prepare the import, so nothing was changed. Free some disk space and try again.'),
});

/** What identifies a backup on disk: the file, or the `data.json` of a folder. Null when it is not there. */
function importSource(kind, sourcePath) {
  try {
    const st = fs.statSync(kind === 'folder' ? path.join(sourcePath, 'data.json') : sourcePath);
    return { kind, path: sourcePath, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

/** Notes the import, right before the workspace is replaced. @returns {string | null} */
function beginImport(uid, kind, sourcePath) {
  const source = importSource(kind, sourcePath);
  return source && importJournal.begin(uid, { ...source, fromGeneration: currentWriteGeneration(uid) });
}

/** Images and note history of an exported folder. `keep`: leave an image alone when it is there and opens. */
function bringFolderSidecars(uid, folder, keep) {
  const attSrc = path.join(folder, 'attachments');
  const images = fs.existsSync(attSrc) ? importAttachmentsPortableFromDir(uid, attSrc, keep) : { restored: 0, skipped: 0 };
  const histSrc = path.join(folder, NOTE_HISTORY_DIRNAME);
  const history = fs.existsSync(histSrc) ? mergeNoteHistorySafely(uid, histSrc) : { incomplete: false };
  return { attachmentsRestored: images.restored, attachmentsSkipped: images.skipped ?? 0, historyIncomplete: history.incomplete };
}

/** Images and note history that belong to a snapshot. */
function bringSnapshotSidecars(uid, snapshotPath) {
  const attBackup = pairedAttachmentsBackupDir(snapshotPath);
  const images = attBackup ? restoreAttachmentsFromBackupDir(uid, attBackup) : { restored: 0, failed: 0 };
  const histBackup = pairedNoteHistoryBackupDir(snapshotPath);
  const history = histBackup ? mergeNoteHistorySafely(uid, histBackup) : { incomplete: false };
  return { attachmentsRestored: images.restored, attachmentsFailed: images.failed, historyIncomplete: history.incomplete };
}

/** Images and note history of a single-file backup. `signedOut`: some were left out because the account was. */
async function bringArchiveSidecars(uid, source, keep) {
  let signedOut = false;
  const gone = () => {
    if (canStillImport(uid)) return false;
    signedOut = true;
    return true;
  };
  const sidecars = await applyArchiveSidecars({
    filePath: source.path,
    tmpRoot: app.getPath('userData'),
    expectFile: { size: source.size, mtimeMs: source.mtimeMs },
    // Without the key an image or version would be stored unencrypted. What is left out here is offered at the next sign-in.
    importImage: (id, bytes) => {
      if (gone()) return 'skipped';
      return keep && attachmentOpens(uid, id) ? 'restored' : importPortableAttachmentBytes(uid, id, bytes);
    },
    mergeHistory: (src) => (gone() ? { incomplete: true } : mergeNoteHistorySafely(uid, src)),
  });
  return { sidecars, signedOut };
}

/** Whether this account can still be written to: a sign-out in the middle takes the key away. */
function canStillImport(uid) {
  return readSessionUserId() === uid && (dataKeys.has(uid) || !isSealedAccount(uid));
}
/** Set when finishAppQuit stopped reminder sync, so a cancelled quit can start it again. */
let reminderSyncStopped = false;

function finishAppQuit() {
  if (appQuittingConfirmed) return;
  appQuittingConfirmed = true;
  if (updateCheckTimer) {
    clearInterval(updateCheckTimer);
    updateCheckTimer = null;
  }
  markQuitting();
  destroyTray();
  stopReminderSync();
  reminderSyncStopped = true;
  // Anything the worker had staged is a tmp file nobody will ever commit; the
  // renderer's synchronous flush has already written the authoritative bytes.
  persistBridge?.dispose();
  app.quit();
}

function startReminderSync() {
  initReminderSync({
    readUserData,
    writeUserData: (uid, payload) => commitUserData(uid, payload),
    getSessionUserId: readSessionUserId,
    notifyRenderer: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.webContents.send('reminder:event', payload);
        } catch {
          /* ignore */
        }
      }
    },
    emitDeepLink: deliverDeepLink,
  });
}

/** Undo `finishAppQuit` / `markQuitting` after a cancelled quit, so the app keeps working in the background. */
function cancelAppQuit() {
  appQuittingConfirmed = false;
  quitSave.cancel();
  const tornDown = reminderSyncStopped;
  // A later save spawns a new bridge. Dispose first: when the quit came from an update install,
  // finishAppQuit never ran and the bridge is still live.
  persistBridge?.dispose();
  persistBridge = null;
  cancelBackgroundQuitting();
  // The quit may already have closed the sticky windows: bring back the ones that should be there.
  stickies.onGateChange(lockGate.getState());
  // finishAppQuit stopped reminders and update checks; the app keeps running, so start them again.
  if (tornDown) {
    reminderSyncStopped = false;
    startReminderSync();
    if (updaterInstance) startPeriodicUpdateCheck();
  }
}

const quitSave = createQuitSave({
  getWindow: () => mainWindow,
  showWindow: () => showMainWindow(),
  ask: async (options) => {
    const win = mainWindow;
    // Its window was closed while an import goes on: ask without one, or nothing would show why Cadence is still open.
    if (!win || win.isDestroyed()) return dialog.showMessageBox(options);
    if (!(await bringUpForQuestion(win))) throw new Error('the window did not come up');
    // The page may have answered while the window came up.
    return options.signal.aborted ? { response: options.cancelId } : dialog.showMessageBox(win, options);
  },
  importing: () => importsRunning > 0,
  // Text can have been typed there while the main window was saving. A page that hangs cannot be asked about its files.
  holdOthers: (forced) => holdQuitForQuickCapture() || (!forced && holdQuitForExternalFiles()),
  finish: () => finishAppQuit(),
  stay: () => {
    cancelBackgroundQuitting();
    showMainWindow();
  },
  isFinishing: () => appQuittingConfirmed,
});

/** The page answers `app:request-flush` from now on (true), or its app has been taken down (false). */
ipcMain.on('app:flush-ready', (event, ready) => {
  if (isMainWindowSender(event.sender)) quitSave.setReady(ready === true);
});

ipcMain.on('app:flush-done', (event, answer) => {
  if (isMainWindowSender(event.sender)) quitSave.answered(answer);
});

app.on('before-quit', (event) => {
  if (appQuittingConfirmed) return;
  // An open question is a sheet on the main window and would keep it from closing.
  agentAccess.cancelQuestions();
  // Before the flush (it needs the main renderer alive to save the capture), and never once it started.
  if (!quitSave.isWaiting() && holdQuitForQuickCapture()) {
    event.preventDefault();
    return;
  }
  if (!quitSave.isWaiting() && holdQuitForExternalFiles()) {
    event.preventDefault();
    return;
  }
  if ((mainWindow && !mainWindow.isDestroyed()) || importsRunning) {
    event.preventDefault();
    quitSave.request();
    return;
  }
  finishAppQuit();
});

// ---------- IPC: data ----------------------------------------------------------

function measurePayloadBytes(payload) {
  try {
    return Buffer.byteLength(JSON.stringify(payload ?? {}), 'utf8');
  } catch {
    return Infinity;
  }
}

/**
 * Shared save path for async IPC and synchronous flush-on-quit.
 * @returns {{ ok: true; writeGeneration?: number } | { ok: false; reason?: string; error?: string; writeGeneration?: number }}
 */
function executeDataSave(payload, expectedUid, expectedGeneration, options = {}) {
  const prepared = prepareDataSave(payload, expectedUid, expectedGeneration, options);
  if (!prepared.ok) return prepared.result;

  const { context } = prepared;
  return finishDataSave(
    context,
    payload,
    commitUserData(context.uid, payload, context.commitOptions),
  );
}

/**
 * `executeDataSave` with the write handed to the persistence worker.
 *
 * Only ever reached from the async `data:save` IPC handler, and only when
 * `CADENCE_ASYNC_PERSIST=1`. The synchronous flush on quit deliberately keeps
 * using `executeDataSave`: at exit there is no time left to wait on a child
 * process, and a save that has not returned yet is a save that can be lost.
 */
async function executeDataSaveAsync(payload, expectedUid, expectedGeneration, options = {}) {
  const prepared = prepareDataSave(payload, expectedUid, expectedGeneration, options);
  if (!prepared.ok) return prepared.result;

  const { context } = prepared;
  return finishDataSave(
    context,
    payload,
    await commitUserDataAsync(context.uid, payload, context.commitOptions),
  );
}

/**
 * Saves for one account run one at a time.
 *
 * The synchronous path got this for free from the main process being
 * single-threaded. Once a save can await a child process, two overlapping
 * saves would each read the workspace, each decide a write generation, and
 * each stage bytes against a workspace the other is about to change.
 */
const saveQueueByUser = new Map();

function enqueueUserSave(userId, run) {
  const previous = saveQueueByUser.get(userId) ?? Promise.resolve();
  const next = previous.then(run, run);
  // Keep the chain alive on failure, and drop the entry once it drains so a
  // long session does not retain one settled promise per account forever. Only
  // the tail clears itself: a save queued behind this one has already replaced
  // the entry and must stay there for the next caller to chain onto.
  const tail = next.then(
    () => undefined,
    () => undefined,
  );
  saveQueueByUser.set(userId, tail);
  void tail.then(() => {
    if (saveQueueByUser.get(userId) === tail) saveQueueByUser.delete(userId);
  });
  return next;
}

/** @returns {{ ok: false; result: object } | { ok: true; context: object }} */
function prepareDataSave(payload, expectedUid, expectedGeneration, { notifyRenderer = true, removedContent } = {}) {
  const reject = (result) => ({ ok: false, result });
  const uid = readSessionUserId();
  if (!uid) return reject({ ok: false, reason: 'no-session' });

  const saveTimer = createSaveTimer(notifyRenderer ? 'data:save' : 'data:flushSync');

  // Structural guard: never let a malformed payload (null, an array, a missing
  // version, or an object with none of the expected collections) overwrite a
  // healthy data file. A renderer bug that produced garbage here would
  // otherwise silently wipe the user's workspace. The existing on-disk file is
  // left untouched and the renderer is told to resync.
  if (!isValidSnapshotPayload(payload)) {
    console.warn('[cadence] refusing data:save — payload is not a valid workspace snapshot');
    return reject({
      ok: false,
      reason: 'invalid-payload',
      error:
        t('The workspace snapshot was malformed and was not saved. Your existing data on disk is unchanged.'),
    });
  }

  // The 25 MB cap is enforced by `writeUserData` via `enforcePayloadSizeCap`
  // below, measured on the exact JSON it is about to write. Measuring it here
  // would stringify the whole workspace a second time and throw the result
  // away.
  if (typeof expectedUid === 'string' && expectedUid && expectedUid !== uid) {
    console.warn(
      '[cadence] refusing data:save — session changed underneath the renderer',
      { expectedUid, currentUid: uid },
    );
    const rejected = {
      ok: false,
      reason: 'session-changed',
      error:
        t('Your save was discarded because the active session changed between when you typed and when the save was committed. The data was NOT written under the wrong account.'),
    };
    if (notifyRenderer && mainWindow) {
      try { mainWindow.webContents.send('data:saveError', rejected); } catch { /* ignore */ }
    }
    return reject(rejected);
  }

  // One stat-based check answers three questions that each used to cost a full
  // read + decrypt + parse of the workspace: the current write generation, the
  // content the empty-overwrite guard compares against, and whether the
  // on-disk file is readable at all. Null means "not provable" and every
  // consumer below falls back to reading disk.
  const committed = committedStateIfUnchanged(uid);

  const metaPath = writeMetaPathForUser(uid);
  const meta = readWriteMeta(metaPath, fs);
  const storedGeneration =
    committed && typeof committed.writeGeneration === 'number'
      ? committed.writeGeneration
      : readStoredWriteGeneration(uid);
  const resolvedGeneration = Math.max(meta.generation, storedGeneration);

  if (workspaceImportLockUid && workspaceImportLockUid === uid) {
    // Without the generation: a window that took it over could then save the workspace from before the import over it.
    return reject({ ok: false, reason: 'import-in-progress' });
  }

  if (!canCommitWriteGeneration(expectedGeneration, resolvedGeneration)) {
    console.warn('[cadence] refusing data:save — write generation conflict', {
      expectedGeneration,
      currentGeneration: resolvedGeneration,
      uid,
    });
    const conflict = {
      ok: false,
      reason: 'write-conflict',
      error:
        t('Another save updated your data file before this one finished (for example cloud sync or a second app instance). Reload from disk or pull the latest snapshot, then retry your edits.'),
      writeGeneration: resolvedGeneration,
    };
    // Stale renderer saves lose the race quietly — the IPC response carries
    // the current generation so the client can resync without alarming the user.
    return reject(conflict);
  }

  // Last line of defence: never let an empty scaffold overwrite a populated
  // workspace via normal autosave. Restore/import call commitUserData with
  // allowOverwriteUnreadable and bypass this path. Unreadable on-disk files
  // are refused by writeUserData; this guard must fail closed on exceptions.
  // The one empty save it lets through is the user deleting their last note or
  // task: the renderer then names everything the user removed, and that must
  // cover all that is on disk.
  //
  // The workspace read here is reused below: it tells the snapshot policy
  // whether this save shrinks anything, and it is the rollback source if the
  // write fails partway through.
  let existingWorkspace = null;
  try {
    const existingResult = committed
      ? { ok: true, data: committed.workspace }
      : readUserDataResult(uid);
    if (!existingResult.ok) {
      // writeUserData will also refuse; surface early with a clear reason.
      const rejected = {
        ok: false,
        reason: existingResult.reason ?? 'unreadable',
        error:
          t('Autosave refused: the on-disk workspace could not be read. Open Backups & Recovery to restore.'),
        writeGeneration: resolvedGeneration,
      };
      if (notifyRenderer && mainWindow) {
        try { mainWindow.webContents.send('data:saveError', rejected); } catch { /* ignore */ }
      }
      return reject(rejected);
    }
    existingWorkspace = existingResult.data ?? null;
    const existing = existingWorkspace;
    if (
      existing &&
      isCatastrophicEmptyOverwrite(existing, payload) &&
      !isEveryRemovalAccountedFor(existing, removedContent)
    ) {
      console.warn('[cadence] refusing data:save — catastrophic empty overwrite', {
        uid,
        previousNotes: Array.isArray(existing.notes) ? existing.notes.length : 0,
        previousTodos: Array.isArray(existing.todoItems) ? existing.todoItems.length : 0,
      });
      const rejected = {
        ok: false,
        reason: 'suspicious-empty-overwrite',
        error:
          t('Autosave refused: the in-memory workspace is empty but your on-disk file still has notes or tasks. Restart Cadence to continue from that file, or open Backups & Recovery to restore an earlier copy.'),
        writeGeneration: resolvedGeneration,
      };
      if (notifyRenderer && mainWindow) {
        try { mainWindow.webContents.send('data:saveError', rejected); } catch { /* ignore */ }
      }
      return reject(rejected);
    }
    saveTimer.stage('empty-guard');
  } catch (err) {
    console.error('[cadence] empty-overwrite guard failed closed', err);
    const rejected = {
      ok: false,
      reason: 'integrity-guard-failed',
      error:
        t('Autosave refused: the empty-overwrite integrity check failed. Your on-disk file was not modified. Try again or restore from Backups & Recovery.'),
      writeGeneration: resolvedGeneration,
    };
    if (notifyRenderer && mainWindow) {
      try { mainWindow.webContents.send('data:saveError', rejected); } catch { /* ignore */ }
    }
    return reject(rejected);
  }

  return {
    ok: true,
    context: {
      uid,
      saveTimer,
      notifyRenderer,
      // The on-disk file was just read (or proven untouched) above, so
      // `writeUserData` does not need to read it a second time to decide
      // whether it is safe to overwrite.
      commitOptions: {
        saveTimer,
        enforcePayloadSizeCap: true,
        throttlePreSaveSnapshot: true,
        previousWorkspace: existingWorkspace,
        onDiskAlreadyValidated: true,
      },
    },
  };
}

function finishDataSave({ uid, saveTimer, notifyRenderer }, payload, r) {
  saveTimer.done({
    ok: r.ok,
    reason: r.ok ? undefined : r.reason,
    notes: Array.isArray(payload?.notes) ? payload.notes.length : 0,
    todoItems: Array.isArray(payload?.todoItems) ? payload.todoItems.length : 0,
  });
  if (!r.ok && notifyRenderer && mainWindow) {
    try { mainWindow.webContents.send('data:saveError', r); } catch { /* ignore */ }
  }
  if (r.ok) {
    void syncRemindersFromAppData(payload, uid);
    // Optional off-app daily full export — never blocks / fails the save.
    scheduleDailyBackupMirror(uid, payload);
    return { ok: true, writeGeneration: r.writeGeneration };
  }
  return r;
}

/**
 * Machine-local daily full backup to a user-chosen folder (optional).
 * No-op when unset. Failures are recorded in prefs for Settings — never
 * thrown into the save path (zero disruption for users without the feature).
 */
function retentionDeps(userId) {
  return {
    fs,
    path,
    userDataDir: app.getPath('userData'),
    filePrefix: DATA_FILE_PREFIX,
    userId,
    appSlug: APP_SLUG,
    backupsDir: backupsDirForUser(userId),
    get protectSnapshots() {
      return snapshotsStillNeeded(userId);
    },
    writeJsonText,
  };
}

function dailyBackupMirrorDeps(userId) {
  return {
    fs,
    path,
    userDataDir: app.getPath('userData'),
    filePrefix: DATA_FILE_PREFIX,
    userId,
    appSlug: APP_SLUG,
    writeJsonText,
    // The daily backup runs in the background: both exporters give the event loop back between files.
    exportAttachments: (destDir) => exportAttachmentsPortableToDirAsync(userId, destDir),
    exportNoteHistory: (destFolder) => exportNoteHistoryToDirAsync(userId, destFolder),
    countNoteHistoryRevisions: () => countNoteHistoryRevisions(userId),
  };
}

function scheduleDailyBackupMirror(userId, workspacePayload, { force = false } = {}) {
  if (!userId || !workspacePayload || typeof workspacePayload !== 'object') return;
  // Same policy gate as manual export — never auto-dump when dataExport is off.
  if (!isFeatureAllowed('dataExport')) return;
  mirrorScheduled.add(userId);
  setImmediate(() => {
    void (async () => {
      try {
        const result = await maybeRunDailyBackupMirror({
          ...dailyBackupMirrorDeps(userId),
          workspacePayload,
          force,
        });
        if (result.ran && !result.ok) {
          console.warn('[cadence] daily backup mirror failed', result.error);
        }
      } catch (err) {
        console.warn('[cadence] daily backup mirror threw (ignored)', err);
      } finally {
        mirrorScheduled.delete(userId);
      }
    })();
  });
}

/** Accounts whose daily backup is queued or running, so repeated triggers do not pile up. */
const mirrorScheduled = new Set();

/**
 * Make today's backup if it is still missing. Safe to call as often as we like: it answers from a small
 * prefs file unless a backup is due, and the work itself runs in the background in small steps. Called when
 * the app starts or resumes a session, comes back to the foreground, wakes from sleep, and on a timer.
 *
 * @returns {{ ok: true, started: boolean }}
 */
function ensureDailyBackupToday() {
  const none = { ok: true, started: false };
  try {
    const uid = readSessionUserId();
    if (!uid || mirrorScheduled.has(uid)) return none;
    if (!isFeatureAllowed('dataExport')) return none;
    if (!dailyBackupDue(dailyBackupMirrorDeps(uid))) return none;
    // Images are sealed with the data key. Without it they would be skipped and the backup would
    // still look complete, so wait until the key is in memory.
    if (!dataKeys.has(uid) && isSealedAccount(uid)) return none;
    const workspace = readUserData(uid);
    if (!workspace || typeof workspace !== 'object') return none;
    scheduleDailyBackupMirror(uid, workspace);
    return { ok: true, started: true };
  } catch (err) {
    console.warn('[cadence] ensureDailyBackupToday failed (ignored)', err);
    return none;
  }
}

// Not exposed through the preload bridge on purpose: the app triggers this itself (see the callers above).
// The handler exists so the same entry point can be exercised end to end in electron/mainSavePath.test.ts.
ipcMain.handle('backupMirror:ensureToday', () => ensureDailyBackupToday());

function getDailyBackupMirrorStatus(userId) {
  if (!userId) {
    return { ok: false, error: t('Not signed in.'), prefs: normalizeDailyBackupPrefs(null) };
  }
  const prefs = readDailyBackupPrefs(dailyBackupMirrorDeps(userId));
  return {
    ok: true,
    prefs,
  };
}

ipcMain.handle('backupMirror:get', () => {
  const uid = readSessionUserId();
  return getDailyBackupMirrorStatus(uid);
});

ipcMain.handle('backupRetention:get', () => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  return { ok: true, state: getRetentionState(retentionDeps(uid)) };
});

// Saving a lower value trims existing backups, so it is answered with
// `needsConfirm` + the counts until the renderer repeats it with `confirmed: true`.
ipcMain.handle('backupRetention:set', (_evt, request) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  try {
    return changeRetention(retentionDeps(uid), request && typeof request === 'object' ? request : {});
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('backupMirror:chooseDir', async () => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const pick = await dialog.showOpenDialog(win, {
    title: t('Choose folder for daily full backups'),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (pick.canceled || !pick.filePaths?.[0]) return { ok: false, canceled: true };
  const mirrorDir = pick.filePaths[0];
  const deps = dailyBackupMirrorDeps(uid);
  const prefs = readDailyBackupPrefs(deps);
  // A first-time folder keeps today and yesterday; one already running keeps its size.
  let existingFolderCount = 0;
  try {
    existingFolderCount = listDailyMirrorFolders({ fs, path, mirrorDir, appSlug: APP_SLUG, userId: uid }).folders.length;
  } catch {
    // Cannot tell: assume there are backups, so no size is imposed.
    existingFolderCount = 1;
  }
  const next = prefsAfterChoosingMirrorDir(prefs, mirrorDir, existingFolderCount);
  const written = writeDailyBackupPrefs(deps, next);
  if (!written.ok) {
    return { ok: false, error: written.error || t('Could not save backup folder preference.') };
  }
  // The first backup is made now, not whenever the next window focus or timer tick happens to come.
  ensureDailyBackupToday();
  return { ok: true, prefs: normalizeDailyBackupPrefs(next) };
});

ipcMain.handle('backupMirror:clearDir', () => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const deps = dailyBackupMirrorDeps(uid);
  const prefs = readDailyBackupPrefs(deps);
  const next = {
    ...prefs,
    mirrorDir: null,
    // Keep lastOk* for transparency; clear errors so UI looks idle.
    lastError: null,
    lastErrorAt: null,
  };
  const written = writeDailyBackupPrefs(deps, next);
  if (!written.ok) {
    return { ok: false, error: written.error || t('Could not clear backup folder preference.') };
  }
  return { ok: true, prefs: normalizeDailyBackupPrefs(next) };
});

ipcMain.handle('backupMirror:runNow', async (_evt, { data: payload } = {}) => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  try {
    const deps = dailyBackupMirrorDeps(uid);
    const prefs = readDailyBackupPrefs(deps);
    if (!prefs.mirrorDir) {
      return { ok: false, error: t('Choose a daily backup folder first.') };
    }
    // Prefer on-disk workspace (post-flush) over the renderer snapshot so a
    // stale/empty client payload cannot clobber today's good daily folder.
    // A workspace file that exists but cannot be read is not "no data": the renderer payload is then
    // an empty scaffold and must never be written as a backup (it would also push good folders out
    // of the retention window).
    const diskRead = readUserDataResult(uid);
    if (!diskRead.ok) {
      return { ok: false, error: workspaceUnreadableExportError(), code: 'workspace-unreadable' };
    }
    const disk = diskRead.data;
    // A file that exists, reads, and decodes to something that is not a workspace (null, a string, a commit
    // envelope with no workspace) is not "no file yet" either. No release is known to write one, but the
    // safe side of a backup is to say so rather than to write the renderer's scaffold in its place.
    if (
      !(disk && typeof disk === 'object') &&
      (fs.existsSync(dataPathForUser(uid)) || listMonthlyShardPathsForUser(uid).length > 0)
    ) {
      return { ok: false, error: workspaceUnreadableExportError(), code: 'workspace-unreadable' };
    }
    const workspacePayload =
      disk && typeof disk === 'object'
        ? disk
        : payload && typeof payload === 'object'
          ? payload
          : null;
    if (!workspacePayload) {
      return { ok: false, error: t('No workspace data available to back up.') };
    }
    // Force rewrite via .partial → rename (never delete today's final first).
    const result = await maybeRunDailyBackupMirror({
      ...deps,
      workspacePayload,
      force: true,
    });
    const status = getDailyBackupMirrorStatus(uid);
    // Spread status first — getDailyBackupMirrorStatus always sets ok:true.
    if (!result.ran) {
      return {
        ...status,
        ok: false,
        error:
          result.skipped === 'in-flight'
            ? t('A daily backup is already running. Try again in a moment.')
            : t('Daily backup did not run.'),
      };
    }
    if (!result.ok) {
      return { ...status, ok: false, error: result.error || t('Daily backup failed.') };
    }
    return { ...status, ok: true, path: result.path };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('data:load', () => {
  const uid = readSessionUserId();
  if (!uid) return null;
  const data = readUserData(uid);
  if (data) flushPendingDeepLink();
  return data;
});

ipcMain.handle('data:save', (_evt, payload, expectedUid, expectedGeneration, removedContent) => {
  if (!isAsyncPersistEnabled(process.env)) {
    return executeDataSave(payload, expectedUid, expectedGeneration, { removedContent });
  }
  // The session may have gone by the time this runs; queueing per account
  // keeps two saves for the same user from staging against each other.
  const uid = readSessionUserId();
  if (!uid) return { ok: false, reason: 'no-session' };
  return enqueueUserSave(uid, () =>
    executeDataSaveAsync(payload, expectedUid, expectedGeneration, { removedContent }),
  );
});

/**
 * Synchronous flush used by renderer `pagehide` / update install (blocks until
 * fsync). Always takes the in-process path: at exit there is no time left to
 * wait on a child process. Any batch the worker is still staging is dropped
 * rather than committed — see the epoch check in `writeUserDataAsync`.
 */
ipcMain.on('data:flushSync', (event, { payload, expectedUid, expectedGeneration, removedContent } = {}) => {
  event.returnValue = executeDataSave(payload, expectedUid, expectedGeneration, { notifyRenderer: false, removedContent });
});

/**
 * Diagnostic load: same data as `data:load` but with metadata so the renderer
 * can distinguish "no file yet" from "file exists, can't decrypt". The legacy
 * `data:load` is kept for back-compat (returns null on any failure).
 */
ipcMain.handle('data:loadResult', () => {
  const uid = readSessionUserId();
  if (!uid) return { ok: true, data: null, reason: 'no-session', writeGeneration: 0 };
  const result = readUserDataResult(uid);
  const metaGen = readWriteMeta(writeMetaPathForUser(uid), fs).generation;
  const fileGen = typeof result.writeGeneration === 'number' ? result.writeGeneration : 0;
  const writeGeneration = Math.max(metaGen, fileGen);
  if (!workspaceImportLockUid) importJournal.settle(uid, writeGeneration);
  return { ...result, writeGeneration };
});

// ---------- IPC: Backups & Recovery -----------------------------------------
//
// The user's data lives in `userData/cadence-data-<userId>.json`. In the
// past, a single-user `leeadman-data.json` (no userId) was also written by
// the pre-accounts and pre-rename builds. We also continuously snapshot
// the live file into `userData/backups/<userId>/` before every save,
// after every login, and on demand.
//
// These three handlers expose a tiny recovery API so a user can:
//   1. See every candidate data source on this machine.
//   2. Peek at its contents (encrypted ones are previewed only when the
//      current session key happens to decrypt them).
//   3. Replace the live data file with any chosen candidate.

/**
 * Inspect a single on-disk file and return safe metadata. Never throws.
 */
const snapshotInspectCache = createInspectCache();

/**
 * @param {{ cache?: boolean }} [options] `cache`: the file is a snapshot, which is not edited after it is
 *   written, so what was learned about it last time still holds while its size and time are unchanged.
 */
function inspectDataFile(filePath, uid, { cache = false } = {}) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (cache) {
      const known = snapshotInspectCache.get(filePath, stat);
      if (known) return known;
    }
    const text = fs.readFileSync(filePath, 'utf8');
    const encrypted = isEncryptedFile(text);
    let decryptable = !encrypted;
    let counts = null;
    let parsedOk = false;
    if (!encrypted) {
      try {
        const obj = JSON.parse(text);
        parsedOk = true;
        counts = summarizeAppData(workspaceForSummary(obj));
      } catch { /* parse fail */ }
    } else if (uid) {
      const key = dataKeys.get(uid);
      if (key) {
        let plain = decryptPayload(text, key);
        if (plain == null) {
          for (const earlier of previousKeysFor(uid)) {
            plain = decryptPayload(text, earlier);
            if (plain != null) break;
          }
        }
        if (plain != null) {
          decryptable = true;
          try {
            const obj = JSON.parse(plain);
            parsedOk = true;
            counts = summarizeAppData(workspaceForSummary(obj));
          } catch { /* parse fail */ }
        }
      }
    }
    const info = {
      path: filePath,
      name: path.basename(filePath),
      bytes: stat.size,
      mtime: stat.mtime.toISOString(),
      encrypted,
      decryptable,
      parsedOk,
      counts,
    };
    if (cache) snapshotInspectCache.set(filePath, stat, info);
    return info;
  } catch (err) {
    return { path: filePath, name: path.basename(filePath), error: String(err) };
  }
}

/**
 * Inspect the merged live workspace (base + monthly shards) for Settings recovery UI.
 */
function inspectLiveUserData(uid) {
  const basePath = dataPathForUser(uid);
  const shardPaths = listMonthlyShardPathsForUser(uid);
  if (!fs.existsSync(basePath) && shardPaths.length === 0) return null;

  let mtime = '';
  try {
    let maxMtime = 0;
    if (fs.existsSync(basePath)) maxMtime = Math.max(maxMtime, fs.statSync(basePath).mtimeMs);
    for (const { path: shardPath } of shardPaths) {
      if (fs.existsSync(shardPath)) maxMtime = Math.max(maxMtime, fs.statSync(shardPath).mtimeMs);
    }
    if (maxMtime) mtime = new Date(maxMtime).toISOString();
  } catch {
    /* ignore */
  }

  const result = readUserDataResult(uid);
  if (!result.ok) {
    const fallback = inspectDataFile(basePath, uid);
    if (fallback) {
      fallback.bytes = userDataFilesBytes(uid);
      fallback.sharded = shardPaths.length > 0;
      fallback.shardCount = shardPaths.length;
    }
    return fallback;
  }

  const counts = result.data ? summarizeAppData(result.data) : null;
  return {
    path: basePath,
    name: path.basename(basePath),
    bytes: userDataFilesBytes(uid),
    mtime,
    encrypted: !!result.encrypted,
    decryptable: true,
    parsedOk: !!result.data,
    counts,
    sharded: shardPaths.length > 0,
    shardCount: shardPaths.length,
  };
}

/**
 * Load a workspace from a backup base file plus any sibling monthly shard backups.
 */
function loadWorkspaceFromBackupSet(uid, backupPath) {
  const resolved = resolveBackupSetBasePath(backupPath, (dir) => fs.readdirSync(dir));
  if (!resolved.ok) return { ok: false, reason: 'invalid-backup', error: resolved.error };

  const baseBackupPath = resolved.basePath;
  const r = readParsedFile(uid, baseBackupPath, { tryPreviousKeys: true });
  if (!r.ok) return r;

  const dir = path.dirname(baseBackupPath);
  const setKey = backupSnapshotKey(path.basename(baseBackupPath));
  /** @type {Array<{ notes: unknown[]; todoItems: unknown[]; items: unknown[] }>} */
  const shardPartials = [];

  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    return { ok: false, reason: 'io', error: String(err) };
  }

  for (const name of names) {
    if (name === path.basename(baseBackupPath)) continue;
    if (backupSnapshotKey(name) !== setKey) continue;
    if (!name.includes('-shard-')) continue;
    const sr = readParsedFile(uid, path.join(dir, name), { tryPreviousKeys: true });
    if (!sr.ok) {
      // The base file decrypted fine, so the key is correct — an unreadable
      // sibling shard means this backup set is genuinely incomplete/corrupt.
      // Silently skipping it would reconstruct a PARTIAL workspace and restore
      // it over the live data: exactly the silent data loss we must prevent.
      // Fail loud so the user can pick a different backup instead.
      console.error('[cadence] unreadable shard in backup set — refusing partial restore', name, sr.reason);
      return {
        ok: false,
        reason: 'incomplete-backup',
        error: t(
          'This backup is incomplete: a monthly data file ("{name}") could not be read ({reason}). Restoring it would silently drop part of your notes and tasks. Choose a different backup, or repair this one before restoring.',
          { name, reason: sr.reason || 'unknown error' },
        ),
      };
    }
    shardPartials.push(unwrapShardPayload(sr.parsed));
  }

  return mergeWorkspaceFromBackupParts(r.parsed, shardPartials, unwrapStoredWorkspace);
}

function summarizeAppData(obj) {
  if (!obj || typeof obj !== 'object') return null;
  obj = workspaceForSummary(obj);
  if (!obj || typeof obj !== 'object') return null;
  // Pre-compute "archived" splits for todo groups so the Backups & Recovery
  // viewer can flag a backup that's already in the failure mode the user
  // reported (everything archived → looks empty in TodosPage). Lets the
  // user pick a snapshot from BEFORE the accidental archive ran.
  let todoGroupsArchived = 0;
  if (Array.isArray(obj.todoGroups)) {
    for (const g of obj.todoGroups) {
      if (g && typeof g === 'object' && g.archived) todoGroupsArchived += 1;
    }
  }
  // Locked-vs-unlocked notes split has the same diagnostic value (notesLock
  // orphan = "I can't see my notes because the app keeps asking me for a
  // passphrase that no longer unlocks anything"). We surface both counts.
  let notesLocked = 0;
  if (Array.isArray(obj.notes)) {
    for (const n of obj.notes) {
      if (n && typeof n === 'object' && n.locked) notesLocked += 1;
    }
  }
  return {
    teams: Array.isArray(obj.teams) ? obj.teams.length : 0,
    people: Array.isArray(obj.people) ? obj.people.length : 0,
    items: Array.isArray(obj.items) ? obj.items.length : 0,
    todoGroups: Array.isArray(obj.todoGroups) ? obj.todoGroups.length : 0,
    todoGroupsArchived,
    todoItems: Array.isArray(obj.todoItems) ? obj.todoItems.length : 0,
    notes: Array.isArray(obj.notes) ? obj.notes.length : 0,
    notesLocked,
    hasNotesLock: obj.notesLock && typeof obj.notesLock === 'object' ? true : false,
    lastTeamId: typeof obj.lastTeamId === 'string' ? obj.lastTeamId : undefined,
    profileName: obj.profile && typeof obj.profile.displayName === 'string' ? obj.profile.displayName : undefined,
  };
}

/**
 * List candidate data sources: live, legacy, and all rolling backups for the
 * signed-in user. Designed for a recovery UI in Settings.
 */
ipcMain.handle('data:listSources', () => {
  const uid = readSessionUserId();
  const userData = app.getPath('userData');
  const out = {
    userDataPath: userData,
    uid,
    live: null,
    legacy: null,
    backups: [],
    otherUsers: [],
  };

  if (uid) {
    out.live = inspectLiveUserData(uid);
    const backupsDir = backupsDirForUser(uid);
    if (fs.existsSync(backupsDir)) {
      try {
        const entries = fs
          .readdirSync(backupsDir)
          .filter((n) => n.endsWith('.json') && !isMonthlyShardBackupFilename(n))
          .map((n) => inspectDataFile(path.join(backupsDir, n), uid, { cache: true }))
          .filter(Boolean)
          .sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
        out.backups = entries;
      } catch (err) {
        console.warn('[cadence] listSources backups failed', err);
      }
    }
  }

  out.legacy = inspectDataFile(legacyDataPath(), null);

  // Surface other per-user files so an admin/user can spot orphaned data files
  // from a previous account UUID (very common after registering twice). We
  // accept BOTH the new `cadence-data-*.json` filenames and the legacy
  // `leeadman-data-*.json` ones so a pre-migration file lying around in the
  // userData dir (e.g. a manually copied backup) still shows up here.
  const ORPHAN_RE = new RegExp(
    `^(?:${DATA_FILE_PREFIX}|${DATA_FILE_PREFIX_LEGACY})-data-([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\\.json$`,
    'i',
  );
  try {
    for (const name of fs.readdirSync(userData)) {
      const m = name.match(ORPHAN_RE);
      if (!m) continue;
      if (uid && m[1] === uid) continue;
      const info = inspectDataFile(path.join(userData, name), m[1]);
      if (info) out.otherUsers.push(info);
    }
  } catch (err) {
    console.warn(LOG_TAG, 'listSources otherUsers failed', err);
  }

  return out;
});

/**
 * True when `child` resolves to a path strictly inside `parent`. Uses
 * `path.relative` instead of string `startsWith`, which is unsafe for
 * containment: `startsWith('/data/cadence')` also matches a sibling like
 * `/data/cadence-evil/secret.json`. A non-empty relative path that neither
 * climbs out (`..`) nor jumps to another root (absolute, e.g. Windows drive)
 * is genuinely contained.
 */
function isPathInside(parent, child) {
  // Canonicalize BOTH ends through realpath so a symlink planted under
  // `parent` that points outside (or a symlinked `parent` such as macOS
  // /var → /private/var) can't defeat the containment check. `fs.readFileSync`
  // and friends follow symlinks, so we must compare the real targets. When a
  // path doesn't exist yet (e.g. a write destination) realpath throws and we
  // fall back to the lexically-resolved path — safe because a non-existent
  // symlink has nothing to dereference to.
  let p = path.resolve(parent);
  let c = path.resolve(child);
  try { p = fs.realpathSync(p); } catch { /* use resolved parent */ }
  try { c = fs.realpathSync(c); } catch { /* use resolved child */ }
  const rel = path.relative(p, c);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Decrypt-and-preview a specific file by absolute path, scoped to userData/.
 * Returns a tiny human-readable peek so the user can decide what to restore.
 */
ipcMain.handle('data:previewSource', (_evt, { filePath } = {}) => {
  if (typeof filePath !== 'string' || !filePath) return { ok: false, error: 'filePath required' };
  const userData = app.getPath('userData');
  const resolved = path.resolve(filePath);
  if (!isPathInside(userData, resolved)) {
    return { ok: false, error: t('Refusing to read outside userData.') };
  }
  const uid = readSessionUserId();
  const info = inspectDataFile(resolved, uid);
  if (!info) return { ok: false, error: t('File not found.') };
  return { ok: true, info };
});

/**
 * Replace the signed-in user's live data file with the contents of `filePath`.
 * Always snapshots the *current* live file first so the operation is itself
 * undoable through the backups list.
 *
 * Encryption rules:
 *   - If the source is plaintext → re-encrypt under the current key.
 *   - If the source is encrypted with the *current* key → copy bytes verbatim.
 *   - If the source is encrypted but undecipherable here → refuse (cross-
 *     account restore is not supported; the user would lose the data).
 */
ipcMain.handle('data:restoreFromSource', (_evt, { filePath } = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  if (typeof filePath !== 'string' || !filePath) return { ok: false, error: 'filePath required' };

  const userData = app.getPath('userData');
  const resolved = path.resolve(filePath);
  if (!isPathInside(userData, resolved)) {
    return { ok: false, error: t('Refusing to read outside userData.') };
  }
  if (!fs.existsSync(resolved)) return { ok: false, error: t('File no longer exists.') };

  let payload;
  const loaded = loadWorkspaceFromBackupSet(uid, resolved);
  if (!loaded.ok) {
    if (loaded.reason === 'no-key') {
      return { ok: false, error: t('Session key missing. Please sign in again and retry.') };
    }
    if (loaded.reason === 'bad-key') {
      return {
        ok: false,
        error: t('This backup is encrypted but cannot be decrypted with your current password. It probably belongs to a different account.'),
      };
    }
    return { ok: false, error: loaded.error || t('Could not read backup.') };
  }
  payload = loaded.workspace;

  // Snapshot the existing live file under a "pre-restore" label so the user
  // can undo the restore if they picked the wrong source.
  // The snapshot prunes, and the restore still has to read this set's attachments and note
  // history afterwards, so the set being restored is exempt.
  const safety = snapshotBeforeReplace(uid, 'pre-restore', null, { protectSetKey: backupSnapshotKey(path.basename(resolved)) });
  if (!safety.ok) return safety;
  const noted = beginImport(uid, 'snapshot', resolved);
  if (!noted) return importNotNoted();
  workspaceImportLockUid = uid;
  try {
    // Commit the workspace FIRST. `writeUserData` preflights the data version
    // (refusing a future-version backup) and durably writes atomically, so a
    // failed/refused commit leaves the live attachments + note history intact.
    // Only once the workspace is on disk do we swap the sidecars — otherwise a
    // commit failure would strand new attachments/history against the old
    // workspace (dangling refs / orphaned blobs).
    const w = commitUserData(uid, payload, { allowOverwriteUnreadable: true });
    if (!w.ok) {
      importJournal.end(uid, noted);
      return w;
    }
    importJournal.replaced(uid, noted, true);

    // The workspace is already replaced, so a problem past this point is a gap to report, not a failure.
    const sidecars = bringSnapshotSidecars(uid, resolved);
    importJournal.end(uid, noted);
    return { ok: true, restoredFrom: path.basename(resolved), writeGeneration: w.writeGeneration, ...sidecars };
  } finally {
    workspaceImportLockUid = null;
  }
});

/**
 * Open the userData folder in the OS file manager. Handy when the user wants
 * to copy a backup off to iCloud Drive / a USB stick.
 */
ipcMain.handle('data:openUserDataFolder', () => {
  shell.openPath(app.getPath('userData'));
  return { ok: true };
});

/**
 * Reveal a specific file (typically a backup) in Finder / Explorer / the
 * default file manager. Scoped to userData/ so a malicious renderer can't
 * use this to enumerate arbitrary disk paths. The user uses this when they
 * want to inspect a backup with a third-party tool (diff, jq, hex viewer)
 * before deciding to restore it.
 */
ipcMain.handle('data:revealInOS', (_evt, { filePath } = {}) => {
  if (typeof filePath !== 'string' || !filePath) return { ok: false, error: 'filePath required' };
  const userData = app.getPath('userData');
  const resolved = path.resolve(filePath);
  if (!isPathInside(userData, resolved)) {
    return { ok: false, error: t('Refusing to reveal paths outside the app data folder.') };
  }
  if (!fs.existsSync(resolved)) return { ok: false, error: t('File no longer exists.') };
  try {
    shell.showItemInFolder(resolved);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

// ─── Storage & cache diagnostics ─────────────────────────────────────────
//
// The renderer Settings → "Storage & cache" card calls these to show the
// user how big their on-disk footprint is and (optionally) wipe Chromium's
// internal caches (HTTP / Code / GPU / Shader). User data — the encrypted
// AppData file, the backups folder, AI settings, account list — is NEVER
// touched by `cache:clearChromium`.

function dirSizeBytes(dirPath) {
  let total = 0;
  let files = 0;
  try {
    if (!fs.existsSync(dirPath)) return { bytes: 0, files: 0 };
    const stack = [dirPath];
    while (stack.length) {
      const cur = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const p = path.join(cur, e.name);
        try {
          if (e.isDirectory()) {
            stack.push(p);
          } else if (e.isFile()) {
            const st = fs.statSync(p);
            total += st.size;
            files += 1;
          }
        } catch {
          // permission/race — skip
        }
      }
    }
  } catch {
    // best-effort; never crash the IPC
  }
  return { bytes: total, files };
}

function fileSizeBytes(filePath) {
  try {
    const st = fs.statSync(filePath);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

function chromiumCacheDirs() {
  // The exact set of Chromium-managed cache folders varies slightly across
  // platforms and Electron versions. We enumerate the common ones and let
  // the size calc silently skip what doesn't exist.
  const root = app.getPath('userData');
  return [
    'Cache',
    'Code Cache',
    'GPUCache',
    'DawnGraphiteCache',
    'DawnWebGPUCache',
    'ShaderCache',
    'GrShaderCache',
    'Service Worker',
    'Worker',
    'blob_storage',
  ].map((rel) => ({ label: rel, abs: path.join(root, rel) }));
}

/**
 * Save-path diagnostics. Off by default and never persisted: the user turns it
 * on in Settings, reproduces the slowness, reads the numbers, and turns it off.
 * Timings are stage durations only — no workspace content is exposed.
 */
ipcMain.handle('saveDiagnostics:get', () => ({
  ok: true,
  enabled: isSaveTimingsEnabled(),
  summary: summarizeSaveTimings(),
  samples: readSaveTimings(),
}));

ipcMain.handle('saveDiagnostics:setEnabled', (_evt, payload) => {
  const enabled = setSaveTimingsEnabled(payload?.enabled);
  return { ok: true, enabled, summary: summarizeSaveTimings(), samples: readSaveTimings() };
});

ipcMain.handle('saveDiagnostics:clear', () => {
  clearSaveTimings();
  return { ok: true, enabled: isSaveTimingsEnabled(), summary: summarizeSaveTimings(), samples: [] };
});

ipcMain.handle('cache:stats', () => {
  try {
    const userDataDir = app.getPath('userData');
    const userId = readSessionUserId();

    const dataFileBytes = userId ? userDataFilesBytes(userId) : 0;
    const legacyBytes = fileSizeBytes(legacyDataPath());

    const backupsRoot = path.join(userDataDir, BACKUPS_DIRNAME);
    const backupsSelf = userId ? dirSizeBytes(path.join(backupsRoot, userId)) : { bytes: 0, files: 0 };
    const backupsAll = dirSizeBytes(backupsRoot);
    const attachmentsSelf = userId ? dirSizeBytes(attachmentsDirForUser(userId)) : { bytes: 0, files: 0 };

    const chromiumDirs = chromiumCacheDirs();
    const chromium = chromiumDirs.map((d) => ({ label: d.label, ...dirSizeBytes(d.abs) }));
    const chromiumTotal = chromium.reduce((acc, x) => acc + x.bytes, 0);

    const totalUserData = dirSizeBytes(userDataDir);

    return {
      ok: true,
      userDataPath: userDataDir,
      dataFileBytes,
      legacyBytes,
      backupsSelfBytes: backupsSelf.bytes,
      backupsSelfCount: backupsSelf.files,
      backupsAllBytes: backupsAll.bytes,
      attachmentsSelfBytes: attachmentsSelf.bytes,
      attachmentsSelfCount: attachmentsSelf.files,
      chromiumBytes: chromiumTotal,
      chromiumBreakdown: chromium,
      totalBytes: totalUserData.bytes,
      totalFiles: totalUserData.files,
    };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
});

ipcMain.handle('cache:clearChromium', async () => {
  // We touch ONLY Chromium-managed caches via the documented session APIs.
  // No fs.unlink on app data, no localStorage wipe, no cookie purge — those
  // would silently sign the user out or destroy AI keys.
  try {
    const sess = session.defaultSession;
    await sess.clearCache(); // HTTP cache
    if (typeof sess.clearCodeCaches === 'function') {
      await sess.clearCodeCaches({}); // V8 code cache
    }
    await sess.clearStorageData({
      storages: ['cachestorage', 'shadercache'],
      quotas: ['temporary'],
    });

    // Re-measure so the UI can show "after" sizes.
    const after = chromiumCacheDirs().map((d) => ({ label: d.label, ...dirSizeBytes(d.abs) }));
    const afterTotal = after.reduce((acc, x) => acc + x.bytes, 0);
    return { ok: true, chromiumBytes: afterTotal, chromiumBreakdown: after };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
});

ipcMain.handle('app:showNotification', (_evt, { title, body } = {}) => {
  if (!Notification.isSupported()) return false;
  const n = new Notification({ title: title || 'Cadence', body: body || '' });
  n.show();
  return true;
});

ipcMain.handle('reminder:status', () => {
  const status = getReminderSyncStatus();
  if (process.platform === 'linux') {
    return { ...status, ...getBackgroundStatus() };
  }
  return status;
});
ipcMain.handle('reminder:requestPermission', () => requestReminderPermission());
ipcMain.handle('reminder:setBackgroundSettings', (_event, partial) => setBackgroundSettings(partial || {}));
ipcMain.handle('reminder:sync', (_evt, payload) => {
  const uid = readSessionUserId();
  if (!uid || !payload) return { ok: false };
  void syncRemindersFromAppData(payload, uid);
  return { ok: true };
});
ipcMain.handle('reminder:cancelItem', (_evt, { itemId } = {}) => {
  if (typeof itemId !== 'string' || !itemId) return { ok: false, error: 'bad-id' };
  return cancelReminderSlotsForItem(itemId);
});

ipcMain.handle('app:userDataPath', () => app.getPath('userData'));

ipcMain.handle('attachment:write', (_evt, payload = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  if (payload.userId && payload.userId !== uid) {
    return { ok: false, error: t('Session mismatch.') };
  }
  const attachmentId = sanitizeAttachmentId(payload.attachmentId);
  if (!attachmentId) return { ok: false, error: t('Invalid attachment id.') };
  const dataBase64 = typeof payload.dataBase64 === 'string' ? payload.dataBase64 : '';
  if (!dataBase64) return { ok: false, error: t('Empty attachment payload.') };
  let buffer;
  try {
    buffer = Buffer.from(dataBase64, 'base64');
  } catch {
    return { ok: false, error: t('Invalid attachment encoding.') };
  }
  if (!buffer.length) return { ok: false, error: t('Empty attachment payload.') };
  if (buffer.length > 3 * 1024 * 1024) {
    return { ok: false, error: t('Attachment exceeds size limit.') };
  }
  return writeAttachmentBytes(uid, attachmentId, buffer, payload.mimeType || 'image/webp');
});

ipcMain.handle('attachment:read', (_evt, payload = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const attachmentId = sanitizeAttachmentId(payload.attachmentId);
  if (!attachmentId) return { ok: false, error: t('Invalid attachment id.') };
  const bytes = readAttachmentBytes(uid, attachmentId);
  if (!bytes?.length) return { ok: false, error: t('Attachment not found.') };
  return {
    ok: true,
    dataBase64: bytes.toString('base64'),
    mimeType: detectAttachmentMime(bytes),
  };
});

/** Import one attachment from a portable backup (plaintext or legacy encrypted sidecar). */
ipcMain.handle('attachment:importPortable', (_evt, payload = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const attachmentId = sanitizeAttachmentId(payload.attachmentId);
  if (!attachmentId) return { ok: false, error: t('Invalid attachment id.') };
  const dataBase64 = typeof payload.dataBase64 === 'string' ? payload.dataBase64 : '';
  if (!dataBase64) return { ok: false, error: t('Empty attachment payload.') };
  let buffer;
  try {
    buffer = Buffer.from(dataBase64, 'base64');
  } catch {
    return { ok: false, error: t('Invalid attachment encoding.') };
  }
  if (!buffer.length) return { ok: false, error: t('Empty attachment payload.') };
  // A sealed copy is text (base64), so a third larger than the file inside it.
  if (buffer.length > (isFileAttachmentId(attachmentId) ? FILE_MAX_BYTES * 1.5 : 3 * 1024 * 1024)) {
    return { ok: false, error: t('Attachment exceeds size limit.') };
  }

  let plain = buffer;
  if (payload.encrypted === true) {
    const key = dataKeys.get(uid);
    if (!key) return { ok: false, error: t('Session expired. Sign in again and retry import.') };
    try {
      const text = buffer.toString('utf8');
      const decrypted = decryptBuffer(text, key);
      if (!decrypted?.length) return { ok: false, error: t('Could not decrypt attachment (wrong account key).') };
      plain = decrypted;
    } catch {
      return { ok: false, error: t('Could not decrypt attachment.') };
    }
  }

  return writeAttachmentBytes(uid, attachmentId, plain, detectAttachmentMime(plain));
});

const fileCopies = createFileCopies({
  fs,
  platform: process.platform,
  execFile: require('child_process').execFile,
  openedDir: () => path.join(app.getPath('userData'), 'opened-files'),
  writeAllSync,
});

/** Bytes the account's attached files take together, from their sizes on disk (a sealed file is base64 text). */
function attachedFilesBytes(userId) {
  let total = 0;
  for (const id of listAttachmentIdsOnDisk(userId)) {
    if (!isFileAttachmentId(id)) continue;
    for (const sealed of [true, false]) {
      try {
        const { size } = fs.statSync(attachmentPathForUser(userId, id, sealed));
        total += sealed ? size * 0.75 : size;
        break;
      } catch {
        /* not stored in this form */
      }
    }
  }
  return total;
}

/** The checks every attached-file request shares. A managed install that forbids exports has no file attachments. */
function attachedFileRequest(payload) {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return { refused: blocked };
  const uid = readSessionUserId();
  if (!uid) return { refused: { ok: false, error: t('Not signed in.') } };
  const attachmentId = sanitizeAttachmentId(payload?.attachmentId);
  if (!attachmentId || !isFileAttachmentId(attachmentId)) return { refused: { ok: false, error: t('Invalid attachment id.') } };
  return { uid, attachmentId, name: safeFileName(payload.name) };
}

const plainImageCopies = createPlainImageCopies({
  fs,
  keyFor: (uid) => dataKeys.get(uid) ?? null,
  rememberSalt: rememberKeySalt,
  earlierKeysFor: (uid) => previousKeysFor(uid),
  pathFor: attachmentPathForUser,
  recordPathFor: (uid, name) => path.join(attachmentsDirForUser(uid), name),
  isEnvelope: isEncryptedEnvelope,
  open: decryptBuffer,
  seal: encryptBuffer,
  writeFile: writeBinaryFile,
  usedIds: (uid) => {
    const r = readUserDataResult(uid);
    if (!r.ok || !r.data || isFutureDataVersion(r.data) || payloadHasUnscannableLockedNote(r.data)) return null;
    const history = collectReferencedAttachmentsFromNoteHistory(uid);
    return history.complete && !history.unknownLocked ? new Set([...collectReferencedAttachmentIdsFromPayload(r.data), ...history.ids]) : null;
  },
  usedBySnapshots: attachmentIdsInSnapshots,
});

/**
 * Which of `ids` the account's automatic snapshots mention. Hands the event loop back after every file. A snapshot
 * that opens under no key we hold cannot be restored either, so it holds nothing back; one that cannot be read does.
 */
async function attachmentIdsInSnapshots(uid, ids) {
  const dir = backupsDirForUser(uid);
  const found = new Set();
  if (!fs.existsSync(dir)) return found;
  for (const name of fs.readdirSync(dir)) {
    if (!/^data-.*\.json$/.test(name) || found.size === ids.length) continue;
    const r = readParsedFile(uid, path.join(dir, name), { tryPreviousKeys: true });
    if (r.reason === 'io' || r.reason === 'no-key') return new Set(ids);
    if (r.ok) {
      const text = JSON.stringify(r.parsed);
      for (const id of ids) if (text.includes(id)) found.add(id);
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return found;
}

/** The account must still be the one the window's copies belong to; after a switch the next pass picks them up. */
const isSignedInAs = (userId) => typeof userId === 'string' && !!userId && readSessionUserId() === userId;

ipcMain.handle('plainImageCopies:sort', async (_evt, { userId, ids } = {}) => {
  if (!isSignedInAs(userId) || !Array.isArray(ids)) return { ok: false, reason: 'session' };
  try {
    return await plainImageCopies.sort(userId, ids.filter((id) => typeof id === 'string' && sanitizeAttachmentId(id) === id), Date.now());
  } catch (err) {
    console.warn('[cadence] could not sort the unencrypted image copies', err?.code || err?.message);
    return { ok: false, reason: 'error' };
  }
});

ipcMain.handle('plainImageCopies:settle', (_evt, { userId, attachmentId, bytes } = {}) => {
  if (!isSignedInAs(userId) || sanitizeAttachmentId(attachmentId) !== attachmentId || !ArrayBuffer.isView(bytes)) {
    return { removable: false, reason: 'session' };
  }
  try {
    return plainImageCopies.settle(userId, attachmentId, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } catch (err) {
    console.warn('[cadence] kept an unencrypted image copy', err?.code || err?.message);
    return { removable: false, reason: 'error' };
  }
});

const fileNotOnDevice = () => t('This file is not on this device. A full backup from the device it was added on brings it back.');

ipcMain.handle('attachedFile:write', (_evt, payload = {}) => {
  const { refused, uid, attachmentId } = attachedFileRequest(payload);
  if (refused) return refused;
  if (!ArrayBuffer.isView(payload.bytes)) return { ok: false, error: t('Empty attachment payload.') };
  const bytes = Buffer.from(payload.bytes.buffer, payload.bytes.byteOffset, payload.bytes.byteLength);
  if (!bytes.length) return { ok: false, error: t('This file is empty, so it was not added.') };
  if (bytes.length > FILE_MAX_BYTES) return { ok: false, error: t('Files can be at most 25 MB.') };
  if (mayBeSealed(bytes) && isEncryptedEnvelope(bytes.toString('utf8'))) {
    return { ok: false, error: t('This is an encrypted Cadence data file. It cannot be attached to a note.') };
  }
  if (attachedFilesBytes(uid) + bytes.length > FILES_TOTAL_MAX_BYTES) {
    return { ok: false, error: t('Attached files can take 500 MB together. Remove some first; removed files free their space after about a week.') };
  }
  const written = writeAttachmentBytes(uid, attachmentId, bytes, 'application/octet-stream');
  return written.ok ? { ok: true } : { ok: false, error: t('The file could not be saved on this device, so it was not added.') };
});

ipcMain.handle('attachedFile:status', (_evt, payload = {}) => {
  const uid = readSessionUserId();
  const attachmentId = sanitizeAttachmentId(payload?.attachmentId);
  if (!uid || !attachmentId || !isFileAttachmentId(attachmentId)) return { ok: false };
  const onDevice = [true, false].some((sealed) => fs.existsSync(attachmentPathForUser(uid, attachmentId, sealed)));
  return { ok: true, onDevice, openable: isOpenable(payload.name) && isFeatureAllowed('dataExport') };
});

ipcMain.handle('attachedFile:open', async (_evt, payload = {}) => {
  const { refused, uid, attachmentId, name } = attachedFileRequest(payload);
  if (refused) return refused;
  if (!isOpenable(name)) return { ok: false, error: t('Cadence does not open this kind of file. Save a copy instead.') };
  const bytes = readAttachmentBytes(uid, attachmentId);
  if (!bytes?.length) return { ok: false, error: fileNotOnDevice() };
  try {
    const failed = await shell.openPath(await fileCopies.makeOpenedCopy(name, bytes));
    return failed ? { ok: false, error: t('No program on this computer could open it. Save a copy instead.') } : { ok: true };
  } catch (err) {
    console.warn('[cadence] could not open an attached file', err?.code || err?.message);
    return { ok: false, error: t('The file could not be opened. Save a copy instead.') };
  }
});

ipcMain.handle('attachedFile:save', async (_evt, payload = {}) => {
  const { refused, uid, attachmentId, name } = attachedFileRequest(payload);
  if (refused) return refused;
  // Before the dialog: nobody should pick a place for a file that is not here.
  if (!readAttachmentBytes(uid, attachmentId)?.length) return { ok: false, error: fileNotOnDevice() };
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const pick = await dialog.showSaveDialog(win, { title: t('Save a copy'), defaultPath: path.join(app.getPath('downloads'), name) });
  if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
  // The dialog can stay open across a sign-out.
  const bytes = readSessionUserId() === uid ? readAttachmentBytes(uid, attachmentId) : null;
  if (!bytes?.length) return { ok: false, error: fileNotOnDevice() };
  const saved = await fileCopies.saveTo(pick.filePath, bytes);
  return saved.ok ? { ok: true, path: pick.filePath } : saved;
});

ipcMain.handle('attachment:gc', (_evt, payload = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const data = readUserData(uid);
  if (!data) return { ok: false, error: t('No workspace loaded.') };
  return pruneOrphanAttachments(uid, data);
});

ipcMain.handle('noteHistory:list', (_evt, { noteId } = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.'), revisions: [] };
  return listNoteRevisions(uid, noteId);
});

ipcMain.handle('noteHistory:read', (_evt, { noteId, revisionId } = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  return readNoteRevision(uid, noteId, revisionId);
});

ipcMain.handle('noteHistory:append', (_evt, payload = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  return appendNoteRevision(uid, payload);
});

ipcMain.handle('noteHistory:purge', (_evt, { noteId } = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  // Erased for good, so only for a note that is gone from disk: a delete that was not saved brings the note back.
  const stored = (committedStateIfUnchanged(uid)?.workspace ?? readUserData(uid))?.notes;
  if (!Array.isArray(stored) || stored.some((note) => note?.id === noteId)) {
    return { ok: false, error: t('This note is still in your workspace, so its history was kept.') };
  }
  return purgeNoteHistory(uid, noteId);
});

/**
 * Export workspace JSON + attachment sidecars into a folder the user picks.
 * Folder layout: data.json, manifest.json, attachments/*, note-history/*
 */
ipcMain.handle('data:exportBundle', async (_evt, { data: payload } = {}) => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'data required' };
  const unreadable = refuseWhenWorkspaceUnreadable(uid);
  if (unreadable) return unreadable;
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const pick = await dialog.showOpenDialog(win, {
    title: t('Choose folder for full backup'),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (pick.canceled || !pick.filePaths?.[0]) return { ok: false, canceled: true };
  try {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const folder = path.join(pick.filePaths[0], `${APP_SLUG}-backup-${ts}`);
    fs.mkdirSync(folder, { recursive: true });
    // Durable (fsync) write so a backup the user just made to a USB stick /
    // external drive actually survives an unplug or crash. writeJsonText
    // refuses to leave a half-written file if fsync cannot be confirmed.
    const dataWrite = writeJsonText(path.join(folder, 'data.json'), JSON.stringify(payload, null, 2));
    if (!dataWrite.ok) {
      return { ok: false, error: dataWrite.error || t('Could not write backup durably.') };
    }
    const attDest = path.join(folder, 'attachments');
    const { count: attachmentCount, skipped: attachmentsSkipped } = exportAttachmentsPortableToDir(uid, attDest);
    const manifestWrite = writeJsonText(
      path.join(folder, 'manifest.json'),
      JSON.stringify(
        {
          format: 'cadence-bundle-v2',
          exportedAt: new Date().toISOString(),
          attachmentsPortable: true,
          attachmentCount,
          attachmentsSkipped,
          noteHistoryRevisionCount: countNoteHistoryRevisions(uid),
        },
        null,
        2,
      ),
    );
    if (!manifestWrite.ok) {
      return { ok: false, error: manifestWrite.error || t('Could not write backup manifest durably.') };
    }
    exportNoteHistoryToDir(uid, folder);
    if (!attachmentsSkipped) wayBack.exported(uid);
    return { ok: true, path: folder, attachmentsSkipped };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

/**
 * The single-file backup: one `.zip` with the workspace, every image on disk, note history and a manifest.
 * The destination is chosen here, never by the renderer.
 */
ipcMain.handle('backupArchive:export', async (_evt, { data: payload } = {}) => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'data required' };
  const unreadable = refuseWhenWorkspaceUnreadable(uid);
  if (unreadable) return unreadable;
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const stamp = new Date().toISOString().slice(0, 10);
  const pick = await dialog.showSaveDialog(win, {
    title: t('Save backup'),
    defaultPath: path.join(app.getPath('documents'), `${APP_SLUG}-backup-${stamp}.zip`),
    filters: [{ name: t('Cadence backup'), extensions: ['zip'] }],
  });
  if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
  const sealed = isSealedAccount(uid);
  const written = await writeBackupArchive({
    filePath: pick.filePath.toLowerCase().endsWith('.zip') ? pick.filePath : `${pick.filePath}.zip`,
    payload,
    tmpRoot: app.getPath('userData'),
    listAttachmentIds: () => listAttachmentIdsOnDisk(uid),
    readAttachmentBytes: (id) => readAttachmentBytes(uid, id),
    exportNoteHistory: (dest) => exportNoteHistoryToDirAsync(uid, dest),
    countNoteHistoryRevisions: () => countNoteHistoryRevisions(uid),
    assertStillSignedIn: () => {
      if (sealed && !dataKeys.has(uid)) throw new Error(t('Signed out during the backup.'));
    },
  });
  // Only a whole backup counts as a way back.
  if (written.ok && !written.attachmentsSkipped) wayBack.exported(uid);
  return written;
});

/**
 * Opened backups waiting to be applied. The user picked the file in a native dialog; the renderer only ever
 * holds a token. An opening is good for one apply, for the account that made it, while the file is unchanged.
 */
const openedBackups = new Map();
const OPENED_BACKUP_TTL_MS = 30 * 60 * 1000;

function rememberOpenedBackup(entry) {
  const now = Date.now();
  for (const [token, e] of openedBackups) if (e.expiresAt < now) openedBackups.delete(token);
  while (openedBackups.size >= 4) openedBackups.delete(openedBackups.keys().next().value);
  const token = crypto.randomUUID();
  openedBackups.set(token, { ...entry, expiresAt: now + OPENED_BACKUP_TTL_MS });
  return token;
}

/** Step one of an import: pick a file, look inside, change nothing. */
ipcMain.handle('backupArchive:open', async () => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const pick = await dialog.showOpenDialog(win, {
    title: t('Choose a backup to import'),
    properties: ['openFile'],
    filters: [
      { name: t('Cadence backup'), extensions: ['zip', 'json'] },
      { name: t('All files'), extensions: ['*'] },
    ],
  });
  if (pick.canceled || !pick.filePaths?.[0]) return { ok: false, canceled: true };
  const filePath = pick.filePaths[0];
  let stat;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) return { ok: false, error: t('Not a file.') };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
  const inspected = await inspectBackupFile({ filePath, summarize: summarizeAppData });
  if (!inspected.ok) return inspected;
  const token = rememberOpenedBackup({ uid, filePath, size: stat.size, mtimeMs: stat.mtimeMs, kind: inspected.kind });
  return { ...inspected, token };
});

/**
 * Step two: replace the workspace with `workspace` (which the renderer built: the backup as it is, or merged
 * with what is here) and bring the images and note history of the opened file.
 */
ipcMain.handle('backupArchive:apply', async (_evt, { token, workspace: payload, mode, expectedGeneration } = {}) => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const opened = typeof token === 'string' ? openedBackups.get(token) : undefined;
  if (!opened || opened.uid !== uid || opened.expiresAt < Date.now()) {
    return { ok: false, error: t('This backup was not opened (or the page was open too long). Choose the file again.') };
  }
  try {
    const stat = fs.statSync(opened.filePath);
    if (stat.size !== opened.size || stat.mtimeMs !== opened.mtimeMs) {
      return { ok: false, error: t('The backup file changed after it was opened. Choose it again.') };
    }
  } catch {
    return { ok: false, error: t('The backup file is no longer there.') };
  }
  if (mode !== 'merge' && mode !== 'replace') return { ok: false, error: t('Unknown import mode.') };
  // "Add" is built from the workspace as the renderer saw it. It is only safe if nothing was written since,
  // so the generation it was built on must be given, and must still be the current one (checked below).
  if (mode === 'merge' && typeof expectedGeneration !== 'number') {
    return { ok: false, error: t('The workspace changed or could not be checked while the import was open. Nothing was changed — try again.') };
  }
  if (!looksLikeWorkspace(payload)) {
    return { ok: false, error: t('The workspace to import does not look like a Cadence workspace (no recognised collections).') };
  }
  if (measurePayloadBytes(payload) > MAX_SAVE_PAYLOAD_BYTES) {
    return { ok: false, error: t('Workspace exceeds 25 MB. Compact attachments or archive old items before importing.') };
  }
  // From here to the commit nothing awaits, so no other save can slip in between the checks and the write.
  if (typeof expectedGeneration === 'number' && expectedGeneration !== currentWriteGeneration(uid)) {
    return {
      ok: false,
      reason: 'write-conflict',
      error: t('Your workspace changed while this import was open. Nothing was changed — try again.'),
    };
  }
  // Adding to data that cannot be read would replace it with the backup plus an empty scaffold.
  if (mode === 'merge' && !readUserDataResult(uid).ok) {
    return {
      ok: false,
      error: t('Your current data could not be read, so the backup cannot be added to it. Nothing was changed. Choose Replace, or restore a snapshot first.'),
    };
  }
  const safety = snapshotBeforeReplace(uid, 'pre-import');
  if (!safety.ok) return safety;
  const noted = beginImport(uid, 'zip', opened.filePath);
  if (!noted) return importNotNoted();
  workspaceImportLockUid = uid;
  try {
    const w = commitUserData(uid, payload, { allowOverwriteUnreadable: true });
    if (!w.ok) {
      importJournal.end(uid, noted);
      return w;
    }
    importJournal.replaced(uid, noted, mode === 'replace');
    openedBackups.delete(token);
    // The workspace is in; a problem past here is a gap to report, not a failure.
    const source = { path: opened.filePath, size: opened.size, mtimeMs: opened.mtimeMs };
    const { sidecars, signedOut } = await whileImporting(() => bringArchiveSidecars(uid, source, false));
    if (!signedOut) importJournal.end(uid, noted);
    return { ok: true, writeGeneration: w.writeGeneration, ...sidecars };
  } finally {
    workspaceImportLockUid = null;
  }
});

/** An import that did not get to its end, for the banner that offers to finish it. File names only, no paths. */
ipcMain.handle('backupImport:unfinished', () => {
  const uid = readSessionUserId();
  if (!uid || !lockGate.contentAllowed() || importsRunning) return { imports: [] };
  const allowed = !requirePolicyFeature('dataExport', isFeatureAllowed);
  return {
    imports: importJournal
      .unfinished(uid)
      .filter((e) => allowed || e.kind === 'snapshot')
      .map(({ id, kind, path: p, startedAt }) => ({ id, kind, name: path.basename(p), startedAt })),
  };
});

/**
 * Brings in what an interrupted import still misses. The workspace is not touched, and an image that is there and opens
 * is left alone, so it can be repeated any time. `choose`: the backup is no longer where it was; the user points to it.
 */
ipcMain.handle('backupImport:finish', async (_evt, { id, choose } = {}) => {
  const uid = readSessionUserId();
  if (!uid || !lockGate.contentAllowed()) return { ok: false, error: t('Unlock Cadence first.') };
  if (importsRunning) return { ok: false, error: t('Another import is still running.') };
  const entry = importJournal.unfinished(uid).find((e) => e.id === id);
  if (!entry) return { ok: false, error: t('There is nothing left to finish.') };
  const { kind } = entry;
  if (kind === 'snapshot') {
    if (!isPathInside(app.getPath('userData'), entry.path) || !fs.existsSync(entry.path)) {
      return { ok: false, reason: 'gone', error: t('The snapshot is no longer there. Choose another one under Settings → Backup & recovery.') };
    }
    const sidecars = bringSnapshotSidecars(uid, entry.path);
    importJournal.end(uid, id);
    return { ok: true, ...sidecars };
  }
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  let from = entry.path;
  if (choose === true) {
    const pick = await dialog.showOpenDialog(mainWindow, {
      title: t('Choose {name}', { name: path.basename(entry.path) }),
      properties: [kind === 'folder' ? 'openDirectory' : 'openFile'],
      ...(kind === 'zip' ? { filters: [{ name: t('Cadence backup'), extensions: ['zip'] }] } : {}),
    });
    if (pick.canceled || !pick.filePaths?.[0]) return { ok: false, canceled: true };
    from = pick.filePaths[0];
  }
  const source = importSource(kind, from);
  // A copy has another time, so for a file the user points to only the size is compared.
  const same = source && source.size === entry.size && (choose === true || source.mtimeMs === entry.mtimeMs);
  if (!same) {
    return {
      ok: false,
      reason: 'file',
      error: choose === true ? t('This is not the backup the import started from. Nothing was changed.') : t('The backup is no longer where it was, or it has changed.'),
    };
  }
  // The dialog was open for a while.
  if (!canStillImport(uid) || !lockGate.contentAllowed()) return { ok: false, error: t('Unlock Cadence first.') };
  const { sidecars, signedOut } = await whileImporting(async () =>
    kind === 'folder' ? { sidecars: bringFolderSidecars(uid, from, true), signedOut: false } : bringArchiveSidecars(uid, source, true),
  );
  if (!signedOut) importJournal.end(uid, id);
  return { ok: true, ...sidecars };
});

/** The user does not want the rest. */
ipcMain.handle('backupImport:forget', (_evt, { id } = {}) => {
  const uid = readSessionUserId();
  return { ok: !!uid && lockGate.contentAllowed() && importJournal.end(uid, id) };
});

/**
 * Save a Tools document (Document tab or JSON / YAML tab) or a note to a file. The
 * renderer sends every format it can produce and the extension the user types in
 * the system dialog decides which one is written.
 * The destination is chosen here, never by the renderer.
 */
ipcMain.handle('tools:saveAs', async (_evt, payload) => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  if (!readSessionUserId()) return { ok: false, error: t('Not signed in.') };
  const checked = validateToolSavePayload(payload);
  if (!checked.ok) return checked;
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const pick = await dialog.showSaveDialog(win, {
    title: t('Save document'),
    defaultPath: path.join(app.getPath('documents'), checked.suggestedName),
    filters: checked.filters,
  });
  if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
  const free = checkSaveTargetFree(pick.filePath, (p) => fs.existsSync(p));
  if (!free.ok) return free;
  const content = pickSaveVariant(checked.variants, pick.filePath, checked.defaultExt);
  const write = writeJsonText(pick.filePath, content);
  if (!write.ok) return { ok: false, error: write.error || t('Could not write the file.') };
  return { ok: true, path: pick.filePath };
});

/**
 * Read a text document the user picks and hand it to the renderer, which
 * imports it as a NEW note. Nothing existing is touched.
 */
ipcMain.handle('note:openFile', async () => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  if (!readSessionUserId()) return { ok: false, error: t('Not signed in.') };
  // The path comes only from the native dialog, never from the renderer.
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const pick = await dialog.showOpenDialog(win, {
    title: t('Open document as a new note'),
    properties: ['openFile'],
    filters: [
      { name: t('Documents'), extensions: ['md', 'markdown', 'txt', 'html', 'htm'] },
      { name: t('All files'), extensions: ['*'] },
    ],
  });
  if (pick.canceled || !pick.filePaths?.[0]) return { ok: false, canceled: true };
  const filePath = pick.filePaths[0];
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return { ok: false, error: t('Not a file.') };
    const name = path.basename(filePath);
    const checked = checkOpenableNoteFile(name, stat.size);
    if (!checked.ok) return checked;
    const text = decodeNoteFileText(fs.readFileSync(filePath));
    return { ok: true, name, ext: checked.ext, text };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

/**
 * Import a bundle folder (data.json + optional attachments/) over the live workspace.
 */
function plausibilityCheckWorkspacePayload(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const collections = ['teams', 'people', 'items', 'todoGroups', 'todoItems', 'notes'];
  return collections.some((k) => Array.isArray(/** @type {Record<string, unknown>} */ (payload)[k]));
}

ipcMain.handle('data:importBundle', async () => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const pick = await dialog.showOpenDialog(win, {
    title: t('Choose backup folder to import'),
    properties: ['openDirectory'],
  });
  if (pick.canceled || !pick.filePaths?.[0]) return { ok: false, canceled: true };
  const folder = pick.filePaths[0];
  const dataPath = path.join(folder, 'data.json');
  if (!fs.existsSync(dataPath)) {
    return { ok: false, error: t('No data.json found in that folder.') };
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  } catch (err) {
    return { ok: false, error: t('Invalid data.json: {reason}', { reason: err.message ?? err }) };
  }
  const { workspace } = unwrapStoredWorkspace(raw);
  const payload =
    workspace && typeof workspace === 'object' ? workspace : raw;
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: t('data.json does not contain a workspace object.') };
  }
  if (!plausibilityCheckWorkspacePayload(payload)) {
    return {
      ok: false,
      error: t('data.json does not look like a Cadence workspace export (no recognised collections).'),
    };
  }
  const safety = snapshotBeforeReplace(uid, 'pre-import');
  if (!safety.ok) return safety;
  const noted = beginImport(uid, 'folder', folder);
  if (!noted) return importNotNoted();
  workspaceImportLockUid = uid;
  try {
    // Commit the workspace FIRST (version-preflighted + atomic). Only after it
    // is durably on disk do we swap the attachment/history sidecars, so a
    // failed/refused commit can't leave new sidecars paired with the old
    // workspace.
    const w = commitUserData(uid, payload, { allowOverwriteUnreadable: true });
    if (!w.ok) {
      importJournal.end(uid, noted);
      return w;
    }
    importJournal.replaced(uid, noted, true);
    const sidecars = bringFolderSidecars(uid, folder, false);
    importJournal.end(uid, noted);
    return { ok: true, importedFrom: path.basename(folder), writeGeneration: w.writeGeneration, ...sidecars };
  } finally {
    workspaceImportLockUid = null;
  }
});

/**
 * Replace the live workspace from a parsed JSON import (renderer-side file picker).
 * Commits on the main process without optimistic-concurrency checks — same as
 * folder import — so a stale renderer writeGeneration cannot block the import.
 */
ipcMain.handle('data:importWorkspace', (_evt, payload) => {
  const blocked = requirePolicyFeature('dataExport', isFeatureAllowed);
  if (blocked) return blocked;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  if (!plausibilityCheckWorkspacePayload(payload)) {
    return {
      ok: false,
      error: t('The JSON does not look like a Cadence workspace export (no recognised collections).'),
    };
  }
  // Mirror the `data:save` ceiling so a malformed / hostile import can't OOM the
  // main process or force an unbounded durable write.
  if (measurePayloadBytes(payload) > MAX_SAVE_PAYLOAD_BYTES) {
    return {
      ok: false,
      error: t('Workspace exceeds 25 MB. Compact attachments or archive old items before importing.'),
    };
  }
  const safety = snapshotBeforeReplace(uid, 'pre-import');
  if (!safety.ok) return safety;
  workspaceImportLockUid = uid;
  try {
    const w = commitUserData(uid, payload, { allowOverwriteUnreadable: true });
    if (!w.ok) return w;
    // A JSON-only import carries no images. Another account's attachments are
    // never read here; use a portable ZIP or full backup folder to bring images.
    return {
      ...w,
      attachmentsRestored: 0,
    };
  } finally {
    workspaceImportLockUid = null;
  }
});

// Custom AI gateway (OpenAI-compatible). The renderer builds the request body
// and parses the reply; this process does the HTTP so the production CSP and
// browser CORS rules do not apply, and enforces the `ai` policy flag here too.
// Electron's `net.fetch` (Chromium network stack) honours the system proxy and the OS
// certificate store, which a corporate network may need; Node's global fetch does not.
// It supports abort signals and `redirect: 'error'`.
const aiGatewayClient = createGatewayClient({
  fetch: (...args) => require('electron').net.fetch(...args),
});

// Requests still running when their window goes away are cancelled, not left to run for minutes.
const aiGatewaySenders = new WeakSet();
function trackAiGatewaySender(sender) {
  if (aiGatewaySenders.has(sender)) return;
  aiGatewaySenders.add(sender);
  sender.once('destroyed', () => aiGatewayClient.abortAll());
}

ipcMain.handle('ai:gatewayChat', async (event, req) => {
  trackAiGatewaySender(event.sender);
  const blocked = guardAiGatewayRequest(req, {
    isFeatureAllowed,
    allowedHosts: getCachedPolicy()?.features?.aiAllowedHosts,
  });
  if (blocked) return blocked;
  return aiGatewayClient.chat(req);
});

// Same request and the same checks, but the reply is sent back in pieces as they arrive.
ipcMain.handle('ai:gatewayStream', async (event, req) => {
  trackAiGatewaySender(event.sender);
  const blocked = guardAiGatewayRequest(req, {
    isFeatureAllowed,
    allowedHosts: getCachedPolicy()?.features?.aiAllowedHosts,
  });
  if (blocked) return blocked;
  const requestId = typeof req?.requestId === 'string' ? req.requestId : '';
  return aiGatewayClient.chat(req, (piece) => {
    if (!event.sender.isDestroyed()) event.sender.send('ai:gatewayChunk', { requestId, piece });
  });
});

ipcMain.handle('ai:gatewayAbort', (_event, requestId) => aiGatewayClient.abort(requestId));

ipcMain.handle('app:getVersion', () => app.getVersion());

ipcMain.handle('window:isFullScreen', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return !!win && win.isFullScreen();
});

ipcMain.handle('app:checkUpdates', async () => {
  if (!app.isPackaged) return { ok: false, reason: 'dev' };
  const blocked = requirePolicyFeature('updateCheck', isFeatureAllowed);
  if (blocked) return blocked;
  const u = getAutoUpdater();
  if (!u) return { ok: false, error: t('updater unavailable') };

  // If a launch-time check already discovered an update, replay the latest
  // event so a freshly opened modal can render the right state instantly.
  if (
    lastUpdaterEvent &&
    (lastUpdaterEvent.status === 'downloaded' || lastUpdaterEvent.status === 'downloading')
  ) {
    broadcastUpdaterEvent(lastUpdaterEvent);
    return { ok: true };
  }

  // Manual button bypasses throttle & offline gate — the user explicitly
  // asked, so we honour that and surface the error if the network is down.
  const r = await runUpdateCheck('manual', { force: true });
  if (!r.ok) {
    const errorByCode = {
      'in-flight':  t('Another update check is already running. Please wait a moment and try again.'),
      'no-updater': t('Auto-updater is not available in this build.'),
      'error':      t('Update check failed. Please check your internet connection and try again.'),
    };
    return { ok: false, error: errorByCode[r.skipped] || t('Update check skipped: {reason}', { reason: r.skipped || 'unknown' }) };
  }
  return { ok: true };
});

ipcMain.handle('app:getBetaChoice', (event) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender', wantsBetas: false, stagedBeta: null };
  return { ok: true, ...getBetaChoice().describe() };
});

ipcMain.handle('app:getWhatsNew', (event) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender' };
  return getWhatsNewMark().describe();
});

ipcMain.handle('app:markWhatsNewSeen', (event) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender' };
  return getWhatsNewMark().markSeen();
});

ipcMain.handle('app:setBetaChoice', (event, wantsBetas) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender', ...getBetaChoice().describe() };
  const blocked = requirePolicyFeature('updateCheck', isFeatureAllowed);
  if (blocked) return { ...blocked, ...getBetaChoice().describe() };
  if (typeof wantsBetas !== 'boolean') return { ok: false, error: 'invalid', ...getBetaChoice().describe() };
  return getBetaChoice().choose(wantsBetas);
});

ipcMain.handle('app:installUpdate', async () => {
  if (!app.isPackaged) return { ok: false, reason: 'dev' };
  const blocked = requirePolicyFeature('updateCheck', isFeatureAllowed);
  if (blocked) return blocked;
  const u = getAutoUpdater();
  if (!u) return { ok: false, error: t('updater unavailable') };
  // quitAndInstall closes every window before `before-quit` (Electron autoUpdater docs), so nothing could be held or
  // asked there: an import would be cut off and the quick capture window's text lost. The user finishes them first.
  const unfinished = () => {
    if (importsRunning) return { ok: false, error: t('A backup is still being imported. Install the update when it is done.') };
    if (!quickCapture.hasUnsavedText()) return null;
    quickCapture.bringToFront();
    return {
      ok: false,
      error: t('The quick capture window has text that is not saved. Save or discard it, then install the update.'),
    };
  };
  const before = unfinished();
  if (before) return before;
  // Same for a file open in file mode: quitAndInstall would close the window before it could ask, so the
  // renderer is asked first (Save / Don't save / Cancel).
  if (!(await externalFiles.confirmBeforeExit())) {
    return {
      ok: false,
      error: t('A file open in Cadence has changes that are not saved. Nothing was installed yet; save or discard them, then install the update.'),
    };
  }
  // That question may have been open for a while.
  const after = unfinished();
  if (after) return after;
  // Defer so this IPC can return its result before the app quits.
  setImmediate(() => {
    try {
      u.quitAndInstall();
    } catch (err) {
      console.error('[cadence] quitAndInstall failed', err);
    }
  });
  return { ok: true };
});

// ---------- IPC: policy (enterprise / shared-device gating) -------------------
//
// Cadence ships a single binary that can target both public users and
// enterprise/work-device deployments. Enterprise admins (or self-install
// scripts on smaller teams) drop a `policy.json` onto the machine; the
// renderer's `useFeatures()` hook reads it via `policy:get` and gates UI
// (Cloud sync, AI provider, backup export, update checks) based on what
// the policy permits.
//
// We deliberately don't enforce policy in IPC handlers themselves — gating
// at IPC level would mean every existing handler grows a "is this feature
// permitted right now?" branch, which is both invasive and easy to get
// wrong. Instead we:
//   - Hide the entry points in the renderer when policy disables a feature.
//   - Forbid the cloud-sync OAuth handshake (`gdrive:beginAuth`) here when
//     policy says so (defence in depth: even a buggy renderer can't start it).
// AI calls go directly from renderer to the LLM provider (no IPC), so the
// renderer-side gate is sufficient for that path.
//
// Path precedence (first hit wins; an empty file or invalid JSON is logged
// and the next path is tried):
//   1. App bundle resources (immutable; signed into the .app/.exe).
//      macOS: `Cadence.app/Contents/Resources/policy.json`
//      Linux: `<asar root>/extraResources/policy.json` (when packaged).
//   2. OS-managed location (MDM-friendly).
//      macOS: `/Library/Managed Preferences/<appId>.policy.json`
//      Windows: `%ProgramFiles%\Cadence\policy.json`
//      Linux:  `/etc/cadence/policy.json`
//   3. Shared admin location (self-install scripts).
//      macOS: `/Library/Application Support/Cadence/policy.json`
//      Windows: `%ProgramData%\Cadence\policy.json`
//      Linux:  `/etc/cadence/policy.json` (already covered above; deduped)
//   4. User-writable location (developer override / power user).
//      `<userData>/policy.json`

function candidatePolicyPaths() {
  const candidates = [];

  // The packaged app's display name. For the public build this is
  // `Cadence`; for the enterprise build flavor it's `Cadence for Work`
  // (set by electron-builder.enterprise.json). We deploy enterprise
  // policies under the productName-derived directory because that's
  // what electron's `app.getPath('userData')` already uses, but we
  // ALSO check the canonical `APP_NAME` path so an IT team that ships
  // a single policy.json file for a mixed fleet doesn't have to deploy
  // twice. The dedup pass at the bottom collapses the duplicates on
  // public-build machines where the two names are identical.
  const productName = (() => {
    try {
      return typeof app.getName === 'function' ? app.getName() : APP_NAME;
    } catch { return APP_NAME; }
  })();
  // Strip any dev-mode suffix (`Cadence (Dev)` → `Cadence`) when looking
  // for an installed policy. Developers running with `npm run dev`
  // already have ProductName="Cadence (Dev)" in `app.setName` (see top
  // of this file); their machines should pick up the same policy as
  // the packaged build for testing purposes.
  const productNameClean = productName.replace(/\s+\(Dev\)$/i, '');

  // 1. App bundle resources — read-only after install.
  try {
    const resourcesPath = process.resourcesPath || path.join(app.getAppPath(), '..');
    candidates.push({
      path: path.join(resourcesPath, 'policy.json'),
      managedBy: 'app-bundle',
    });
  } catch (_e) { void _e; }

  // 2. OS-managed (MDM) location.
  if (process.platform === 'darwin') {
    // Both `<appId>.policy.json` (preferred) and `policy.json` (legacy
    // / older docs) are checked — MDM tools write the former, but a
    // hand-edited deployment often produces the latter.
    candidates.push({
      path: `/Library/Managed Preferences/${APP_SLUG}.policy.json`,
      managedBy: 'mdm',
    });
    candidates.push({
      path: '/Library/Managed Preferences/cadence.policy.json',
      managedBy: 'mdm',
    });
  } else if (process.platform === 'win32') {
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
    candidates.push({ path: path.join(pf, productNameClean, 'policy.json'), managedBy: 'admin' });
    if (productNameClean !== APP_NAME) {
      candidates.push({ path: path.join(pf, APP_NAME, 'policy.json'), managedBy: 'admin' });
    }
  } else {
    candidates.push({
      path: `/etc/${APP_SLUG}/policy.json`,
      managedBy: 'admin',
    });
  }

  // 3. Shared admin location. Check the productName-derived directory
  //    first (enterprise build) and fall back to the canonical APP_NAME
  //    directory (public build / mixed-fleet single-file deploys).
  if (process.platform === 'darwin') {
    candidates.push({ path: `/Library/Application Support/${productNameClean}/policy.json`, managedBy: 'admin' });
    if (productNameClean !== APP_NAME) {
      candidates.push({ path: `/Library/Application Support/${APP_NAME}/policy.json`, managedBy: 'admin' });
    }
  } else if (process.platform === 'win32') {
    const pd = process.env['ProgramData'] || 'C:\\ProgramData';
    candidates.push({ path: path.join(pd, productNameClean, 'policy.json'), managedBy: 'admin' });
    if (productNameClean !== APP_NAME) {
      candidates.push({ path: path.join(pd, APP_NAME, 'policy.json'), managedBy: 'admin' });
    }
  }

  // 4. User-writable location — last resort, lowest precedence.
  try {
    candidates.push({
      path: path.join(app.getPath('userData'), 'policy.json'),
      managedBy: 'user',
    });
  } catch (_e) { void _e; }

  // Dedup while preserving order: in the unusual case of two candidates
  // resolving to the same absolute path, keep the higher-precedence one.
  const seen = new Set();
  return candidates.filter((c) => {
    if (!c.path) return false;
    if (seen.has(c.path)) return false;
    seen.add(c.path);
    return true;
  });
}

/**
 * Attempt to load a policy file from the first existing candidate path.
 * Validates the JSON, normalises the payload to the shape the renderer
 * expects (see `parsePolicy` in `src/lib/features.tsx`), and returns
 * `null` when no candidate yields a valid policy.
 *
 * IMPORTANT: this MUST NOT throw — a malformed admin-supplied file should
 * cause us to fall back to the user's preset (or default), not lock the
 * user out of the app.
 */
function loadPolicy() {
  const candidates = candidatePolicyPaths();
  for (const cand of candidates) {
    try {
      if (!fs.existsSync(cand.path)) continue;
      const text = fs.readFileSync(cand.path, 'utf8');
      if (!text.trim()) continue;
      let raw;
      try {
        raw = JSON.parse(text);
      } catch (parseErr) {
        console.warn(LOG_TAG, 'policy.json at', cand.path, 'is not valid JSON; skipping', parseErr);
        continue;
      }
      if (!raw || typeof raw !== 'object') continue;

      // Build the renderer-facing payload. Validation happens both here
      // AND in `parsePolicy()` on the renderer side — defence in depth,
      // and it keeps the IPC contract obvious.
      const out = { path: cand.path, managedBy: typeof raw.managedBy === 'string' ? raw.managedBy : cand.managedBy };
      if (typeof raw.preset === 'string' && (raw.preset === 'personal' || raw.preset === 'work-standard' || raw.preset === 'work-strict')) {
        out.preset = raw.preset;
      }
      if (raw.features && typeof raw.features === 'object') {
        const f = raw.features;
        const features = {};
        if (f.sync && typeof f.sync === 'object') {
          const sync = {};
          if (typeof f.sync.lan === 'boolean') sync.lan = f.sync.lan;
          if (typeof f.sync.cloud === 'boolean') sync.cloud = f.sync.cloud;
          if (Object.keys(sync).length) features.sync = sync;
        }
        if (typeof f.ai === 'boolean') features.ai = f.ai;
        Object.assign(features, parseAiPolicyFlags(f));
        Object.assign(features, parseGamesPolicyFlag(f));
        // Present-but-invalid must stay a restriction (an empty list allows
        // nothing), never silently become "no restriction".
        const aiAllowedHosts = parseAllowedHosts(f.aiAllowedHosts);
        if (aiAllowedHosts !== undefined) {
          features.aiAllowedHosts = aiAllowedHosts;
          const given = Array.isArray(f.aiAllowedHosts) ? f.aiAllowedHosts.length : 1;
          if (aiAllowedHosts.length < given) {
            console.warn(
              LOG_TAG,
              'policy.json features.aiAllowedHosts has entries that are not plain host names (no scheme, port or path); they were ignored. Valid entries kept:',
              aiAllowedHosts.length,
            );
          }
        }
        if (typeof f.dataExport === 'boolean') features.dataExport = f.dataExport;
        if (typeof f.updateCheck === 'boolean') features.updateCheck = f.updateCheck;
        if (typeof f.agentAccess === 'boolean') features.agentAccess = f.agentAccess;
        if (Object.keys(features).length) out.features = features;
      }
      if (!out.preset && !out.features) {
        console.warn(LOG_TAG, 'policy.json at', cand.path, 'has neither preset nor features; skipping');
        continue;
      }
      console.log(LOG_TAG, 'policy loaded from', cand.path);
      return out;
    } catch (err) {
      console.warn(LOG_TAG, 'policy load failed for', cand.path, err);
    }
  }
  return null;
}

// Cache the result for the lifetime of the process. Policy is immutable
// during a session by design — re-reading it on every renderer call would
// invite a race where the UI flickers between gated/ungated states. Admins
// who change policy.json need the user to restart the app, which is also
// how Chrome / Edge enterprise policies behave.
let _cachedPolicy = undefined;
function getCachedPolicy() {
  if (_cachedPolicy === undefined) _cachedPolicy = loadPolicy();
  return _cachedPolicy;
}

/**
 * Is this running on the locked enterprise build flavor (`Cadence for Work`)?
 *
 * The renderer learns its flavor at compile time via Vite's
 * `import.meta.env.CADENCE_DISTRIBUTION` literal substitution; the main
 * process has no such build-time hook because `main.cjs` is shipped
 * verbatim by electron-builder. We instead infer the flavor from the
 * `productName` set by `electron-builder.enterprise.json` (which is also
 * what end-users see in their Applications folder), and additionally
 * honour an explicit `CADENCE_DISTRIBUTION=enterprise` env var so a
 * developer running `npm run dev` with that flag set still gets the
 * defence-in-depth behaviour.
 *
 * This is the "policy is implied by the build" backstop — without it, a
 * `Cadence for Work` install with NO policy.json on disk would allow
 * a policy-gated feature (e.g. cloud sync) even though the renderer
 * (correctly) keeps the UI hidden.
 */
function isEnterpriseBuild() {
  try {
    if (process.env.CADENCE_DISTRIBUTION === 'enterprise') return true;
    if (typeof app.getName === 'function' && app.getName() === 'Cadence for Work') return true;
  } catch { /* ignore */ }
  return false;
}

/**
 * Resolve the "is feature X allowed by policy" decision for a single
 * binary flag (lan, cloud, ai, dataExport, updateCheck). Mirrors the
 * renderer's `resolveFeatures()` precedence but does NOT use any
 * renderer code (main.cjs is plain Node, no Vite). Keep the rules in
 * sync if you change them in `src/lib/features.tsx`.
 *
 * Order of precedence (highest wins):
 *   1. Sidecar policy.json explicit flag value
 *   2. Sidecar policy.json preset's value
 *   3. Enterprise build → `work-strict` defaults (sync/cloud/ai/export = false, updates = true)
 *   4. Public build → `personal` defaults (everything = true)
 */
function isFeatureAllowed(featurePath) {
  const policy = getCachedPolicy();
  const enterprise = isEnterpriseBuild();

  const presetDefaults = {
    personal:        { 'sync.lan': true,  'sync.cloud': true,  ai: true,  dataExport: true,  updateCheck: true },
    'work-standard': { 'sync.lan': false, 'sync.cloud': false, ai: true,  dataExport: true,  updateCheck: true },
    'work-strict':   { 'sync.lan': false, 'sync.cloud': false, ai: false, dataExport: false, updateCheck: true },
  };

  // 1. Explicit policy flag.
  if (policy?.features) {
    if (featurePath === 'sync.lan'    && typeof policy.features.sync?.lan    === 'boolean') return policy.features.sync.lan;
    if (featurePath === 'sync.cloud'  && typeof policy.features.sync?.cloud  === 'boolean') return policy.features.sync.cloud;
    if (featurePath === 'ai'          && typeof policy.features.ai          === 'boolean') return policy.features.ai;
    if (featurePath === 'aiPeople'    && typeof policy.features.aiPeople    === 'boolean') return policy.features.aiPeople;
    if (featurePath === 'aiFocusNote' && typeof policy.features.aiFocusNote === 'boolean') return policy.features.aiFocusNote;
    if (featurePath === 'dataExport'  && typeof policy.features.dataExport  === 'boolean') return policy.features.dataExport;
    if (featurePath === 'updateCheck' && typeof policy.features.updateCheck === 'boolean') return policy.features.updateCheck;
  }

  // What an agent reads goes to a model provider, so this needs `ai` as well. A managed install gets it only when
  // the policy says true.
  if (featurePath === 'agentAccess') {
    const granted = policy || enterprise ? policy?.features?.agentAccess === true : true;
    return granted && isFeatureAllowed('ai') === true;
  }

  // Policy, else the value shipped with the app, whatever the preset or build.
  if (featurePath === 'aiHostedProviders') {
    return isFeatureAllowed('ai') === true && resolveHostedProviders(policy?.features?.aiHostedProviders);
  }

  // The AI sub-flags have no preset of their own: unless the policy sets them above, they
  // follow the resolved `ai` flag.
  if (featurePath === 'aiPeople' || featurePath === 'aiFocusNote') {
    return resolveAiSubFlag(undefined, isFeatureAllowed('ai'));
  }

  // 2. Policy preset.
  if (policy?.preset && presetDefaults[policy.preset]) {
    return presetDefaults[policy.preset][featurePath];
  }

  // 3 / 4. Build-implied baseline.
  const base = enterprise ? presetDefaults['work-strict'] : presetDefaults.personal;
  return base[featurePath];
}

ipcMain.handle('policy:get', () => getCachedPolicy());

// ---------- IPC: auth (PIN) ---------------------------------------------------

ipcMain.handle('auth:status', () => {
  const status = refuseIfSessionMoved() ? { ...pinGuard.status(), enabled: true } : pinStatus();
  lockGate.onAuthStatus(status.enabled);
  return status;
});

ipcMain.handle('auth:setPin', (_evt, { pin, currentPin, accountPassword } = {}) => {
  const safe = normalizePin(pin);
  if (safe.length < 4) {
    return { ok: false, error: t('PIN must be at least 4 characters.') };
  }
  const moved = refuseIfSessionMoved();
  if (moved) return moved;
  // Replacing a PIN is as sensitive as removing one: it needs the current PIN.
  const existing = pinGuard.currentPin();
  if (existing === PIN_UNREADABLE) return pinUnreadableReply();
  if (existing) {
    const gate = checkAuthThrottle('pin');
    if (!gate.allowed) return { ok: false, lockedOut: true, retryAfterMs: gate.retryAfterMs, error: authLockoutMessage(gate.retryAfterMs) };
    const current = normalizePin(currentPin);
    let matches = false;
    try {
      const got = hashWithSalt(current, existing.salt);
      const exp = Buffer.from(existing.hash, 'hex');
      matches = !!current && got.length === exp.length && crypto.timingSafeEqual(got, exp);
    } catch {
      matches = false;
    }
    if (!matches) {
      recordAuthFailure('pin');
      return { ok: false, error: t('The current PIN is required to set a new one.') };
    }
    clearAuthFailures('pin');
  } else {
    // The PIN is what opens lists to AI agents. A program that controls the screen must not be able to choose one.
    const known = checkAccountPassword(accountPassword, sessionPasswordBucket);
    if (!known.ok) return known;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashWithSalt(safe, salt).toString('hex');
  // Self-verify before anything is stored: re-hash with the exact same plaintext. The guard then reads back
  // every file it writes. If either fails the previous state is restored, so the user is not locked out by a
  // half-baked PIN. Better to fail loudly here than to greet them with "incorrect PIN" on the first unlock.
  if (hashWithSalt(safe, salt).toString('hex') !== hash || !pinGuard.setPin({ salt, hash })) {
    console.error('[cadence] auth:setPin could not be saved and read back');
    return { ok: false, error: t('PIN could not be saved reliably on this device. Please try again.') };
  }
  // A new PIN starts with a clean slate; failures against the old one say nothing about it.
  clearAuthFailures('pin');
  lockGate.onPinSet();
  return { ok: true };
});

ipcMain.handle('auth:verify', (_evt, { pin } = {}) => {
  const moved = refuseIfSessionMoved();
  if (moved) return moved;
  const d = pinGuard.currentPin();
  if (d === PIN_UNREADABLE) return pinUnreadableReply();
  if (!d) {
    lockGate.onPinRemoved();
    return { ok: true };
  }
  const gate = checkAuthThrottle('pin');
  if (!gate.allowed) {
    return { ok: false, lockedOut: true, retryAfterMs: gate.retryAfterMs, error: authLockoutMessage(gate.retryAfterMs) };
  }
  const safe = normalizePin(pin);
  if (!safe) {
    recordAuthFailure('pin');
    return { ok: false };
  }
  try {
    const got = hashWithSalt(safe, d.salt);
    const exp = Buffer.from(d.hash, 'hex');
    if (got.length !== exp.length) {
      console.warn('[cadence] auth:verify length mismatch — got', got.length, 'expected', exp.length);
      recordAuthFailure('pin');
      return { ok: false };
    }
    const matched = crypto.timingSafeEqual(got, exp);
    if (!matched) {
      recordAuthFailure('pin');
      return { ok: false };
    }
    clearAuthFailures('pin');
    pinGuard.onPinVerified();
    lockGate.onPinVerified();
    return { ok: true };
  } catch (err) {
    console.error('[cadence] auth:verify threw', err);
    return { ok: false };
  }
});

ipcMain.handle('auth:clear', (_evt, { pin } = {}) => {
  const moved = refuseIfSessionMoved();
  if (moved) return moved;
  const d = pinGuard.currentPin();
  if (d === PIN_UNREADABLE) return pinUnreadableReply();
  if (!d) {
    lockGate.onPinRemoved();
    return { ok: true };
  }
  // Same budget as unlocking: removal must not be a way around the PIN lockout.
  const gate = checkAuthThrottle('pin');
  if (!gate.allowed) {
    return { ok: false, lockedOut: true, retryAfterMs: gate.retryAfterMs, error: authLockoutMessage(gate.retryAfterMs) };
  }
  const safe = normalizePin(pin);
  if (!safe) return { ok: false, error: t('PIN required.') };
  try {
    const got = hashWithSalt(safe, d.salt);
    const exp = Buffer.from(d.hash, 'hex');
    if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp)) {
      recordAuthFailure('pin');
      return { ok: false, error: t('Incorrect PIN.') };
    }
    clearAuthFailures('pin');
    if (!pinGuard.removePin()) return { ok: false, error: t('Could not remove the PIN from this device. It is still set.') };
    lockGate.onPinRemoved();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

// Emergency unlock: if the user gets locked out (forgotten PIN, bug, paste
// glitch on initial set), they can wipe the PIN by re-authenticating with
// their account password — the same credential that owns the encryption key
// for their data, so this doesn't grant any new capability.
//
// The brute-force surface here is identical to login (scrypt-hashed account
// password). We still add a small in-memory rate limit so an unattended
// machine doesn't let an attacker test thousands of passwords by mashing
// "Reset PIN".
// Every check that takes the signed-in account password shares this one persisted
// budget, so none of them is a way around the others and a restart does not reset it.
function sessionPasswordBucket(uid) {
  return `session-password:${uid}`;
}

// The lock screen's "Forgot PIN" gets its own budget so typos elsewhere (Notes recovery setup, say)
// can never leave a user without a way past a forgotten PIN.
function pinResetBucket(uid) {
  return `pin-reset:${uid}`;
}

/**
 * Whether `password` really is the one the account's data is sealed under. The hash in `accounts.json` alone
 * does not say so: that file can be edited. With no key known (no data yet, or an account from before
 * encryption) there is nothing more to compare.
 */
function passwordOpensAccountData(u, password) {
  const inMemory = dataKeys.get(u.id);
  const keys = inMemory ? [inMemory] : loadPersistedDataKeys(u.id);
  if (!keys.length) return true;
  if (typeof u.encSalt !== 'string' || !u.encSalt) return false;
  const derived = deriveDataKey(password, u.encSalt);
  return keys.some((key) => key.length === derived.length && crypto.timingSafeEqual(key, derived));
}

/**
 * Whether this is the password of the signed-in account.
 * @param {(uid: string) => string} bucketOf which attempt budget a wrong one counts towards
 * @returns {{ ok: true } | { ok: false; error: string; lockedOut?: boolean; retryAfterMs?: number }}
 */
function checkAccountPassword(password, bucketOf) {
  const uid = readSessionUserId();
  if (uid) {
    const gate = checkAuthThrottle(bucketOf(uid));
    if (!gate.allowed) return { ok: false, lockedOut: true, retryAfterMs: gate.retryAfterMs, error: authLockoutMessage(gate.retryAfterMs) };
  }
  if (typeof password !== 'string' || !password) return { ok: false, error: t('Account password is required.') };
  if (!uid) return { ok: false, error: t('No active account session on this device.') };
  const accounts = readAccounts();
  const u = accounts.users.find((x) => x.id === uid);
  if (!u || typeof u.salt !== 'string' || typeof u.hash !== 'string') {
    return accountNotFound(accounts, t('Account record is missing or corrupt.'));
  }
  try {
    const got = hashWithSalt(password, u.salt);
    const exp = Buffer.from(u.hash, 'hex');
    if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp) || !passwordOpensAccountData(u, password)) {
      recordAuthFailure(bucketOf(uid));
      return { ok: false, error: t('Incorrect account password.') };
    }
  } catch (e) {
    return { ok: false, error: String(e) };
  }
  clearAuthFailures(bucketOf(uid));
  return { ok: true };
}

ipcMain.handle('auth:resetWithAccountPassword', (_evt, { password } = {}) => {
  const moved = refuseIfSessionMoved();
  if (moved) return moved;
  const known = checkAccountPassword(password, pinResetBucket);
  if (!known.ok) return known;
  try {
    // Proving the account password also lifts a PIN lockout: the old PIN is being thrown away.
    clearAuthFailures('pin');
    if (!pinGuard.removePin({ passwordKnown: true })) {
      return { ok: false, error: t('Could not remove the PIN from this device. It is still set.') };
    }
    lockGate.onPinRemoved();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

// Renderer → main: its lock screen is up (boot included). Trusted to lower the gate only.
ipcMain.on('auth:reportLocked', () => {
  lockGate.reportLocked();
  fileCopies.clearOpened();
});

// ---------- IPC: background, menu bar, quick capture --------------------------

// Today's focus for the menu bar menu: memory only, validated, dropped while locked or signed out.
ipcMain.on('tray:focusSummary', (event, items) => {
  if (!isMainWindowSender(event.sender)) return;
  trayFocusSummary.set(items);
});

// The main renderer says whether it listens for `quick-capture:create` (sent by its preload on subscribe).
ipcMain.on('quick-capture:listening', (event, listening) => {
  if (!isMainWindowSender(event.sender)) return;
  captureRelay.setReady(listening === true);
});

// Agent access: the settings screen's calls, and the main window's answers to what agents ask.
for (const [name, call] of Object.entries(agentAccess.calls)) {
  ipcMain.handle(`agentAccess:${name}`, (event, payload) =>
    isMainWindowSender(event.sender) ? call(payload) : { ok: false, error: t('Not available here.') },
  );
}
ipcMain.on('agent-access:listening', (event, listening) => {
  if (!isMainWindowSender(event.sender)) return;
  agentAccess.relay.setReady(listening === true);
  if (listening === true) agentAccess.tellRestamped();
});
ipcMain.on('agent-access:answer', (event, answer) => {
  if (isMainWindowSender(event.sender)) agentAccess.relay.handleAnswer(answer);
});

ipcMain.on('quick-capture:notesEncrypted', (event, encrypted) => {
  if (!isMainWindowSender(event.sender)) return;
  quickCaptureNotesEncrypted = lockGate.contentAllowed() && encrypted === true;
});

ipcMain.on('quick-capture:result', (event, result) => {
  if (!isMainWindowSender(event.sender)) return;
  const checked = validateQuickCaptureResult(result);
  if (checked) captureRelay.handleResult(checked);
});

quickCapture.registerIpc(ipcMain);
// Sticky notes: the main window's pin / unpin / content / tick answers, and each sticky window's own calls.
stickies.registerIpc(ipcMain, isMainWindowSender);
externalFiles.registerIpc(ipcMain);

/** The switch for assistants is there only while one can use it. */
const backgroundSettings = () => ({ ...getBackgroundSettings(), ...(agentAccess.isOn() ? { openForAgents: getBackgroundPrefs().openForAgents } : {}) });

ipcMain.handle('background:get', () => backgroundSettings());

// ---------- IPC: keyboard shortcuts ---------------------------------------------

ipcMain.handle('shortcuts:get', (event) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender', ...shortcuts.getState() };
  return shortcuts.getState();
});
ipcMain.handle('shortcuts:set', (event, patch) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender', ...shortcuts.getState() };
  return shortcuts.set(patch);
});
ipcMain.handle('shortcuts:reset', (event) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender', ...shortcuts.getState() };
  return shortcuts.reset();
});
ipcMain.handle('background:set', (event, partial) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender', ...backgroundSettings() };
  const done = setBackgroundSettingsV2(partial || {});
  agentAccess.keepStartPermit();
  return { ...done, ...backgroundSettings() };
});

/**
 * The window reports its interface language on every load (its own storage is the source of truth); menus, dialogs and
 * the small windows follow it.
 */
ipcMain.handle('ui:setLanguage', (event, language) => {
  if (!isMainWindowSender(event.sender)) return { ok: false, error: 'invalid-sender' };
  if (i18n.setLanguage(language)) {
    i18n.saveLanguage(app.getPath('userData'));
    buildMenu();
    stickies.onLanguageChanged();
  }
  return { ok: true };
});

// ---------- IPC: accounts ------------------------------------------------------

ipcMain.handle('account:session', () => {
  const uid = readSessionFile();
  if (!uid) return { user: null, ...(readAccounts().unreadable ? { accountsUnreadable: true } : {}) };
  const { users, unreadable } = readAccounts();
  // Nobody is signed out over a file that could not be read; the login page offers to try again.
  if (unreadable) return { user: null, accountsUnreadable: true };
  const u = users.find((x) => x.id === uid);
  if (!u || typeof u.email !== 'string') {
    if (!startedUnseen()) clearSession();
    return { user: null };
  }
  // A different account than the one the app was open with: its own PIN applies from here, starting locked.
  // Nothing the previous account had open stays in memory.
  if (!pinGuard.isBoundTo(uid)) {
    dataKeys.clear();
    lastCommittedByUser.clear();
    pendingRecoveryEnvelopes.clear();
    pinGuard.bind(uid);
    lockGate.boot();
  }

  // CRITICAL: a "resumed" session does NOT carry an in-memory data key —
  // those only exist after `account:login` / `account:register` /
  // `account:changePassword` (because deriving them requires the
  // plaintext password, which we never persist). On Electron restart
  // we have a session ID on disk but no key in memory.
  //
  // If the on-disk data file is encrypted, we MUST NOT pretend the
  // session is fully resumed. Doing so causes two compounding bugs:
  //   (a) `readUserDataResult` returns `{ ok:false, reason:'no-key' }`,
  //       the renderer treats that as "no data", and the user boots
  //       into an empty workspace.
  //   (b) the very next `data:save` falls through `writeUserData` with
  //       no key in memory — until this commit, that path silently
  //       wrote PLAINTEXT, both overwriting the encrypted file AND
  //       leaking decrypted bytes to disk.
  //
  // Both are fixed below. Here, we surface "needs-re-auth" so the
  // renderer can route the user to the Login screen instead of an
  // empty workspace.
  const accountIsEncrypted = typeof u.encSalt === 'string' && !!u.encSalt;
  if (accountIsEncrypted && !dataKeys.has(uid)) {
    const file = dataPathForUser(u.id);
    let dataFileIsEncrypted = false;
    let encryptedHead = null;
    if (workspaceFileMayExist(file)) {
      try {
        encryptedHead = fs.readFileSync(file, 'utf8');
        dataFileIsEncrypted = isEncryptedFile(encryptedHead);
      } catch (err) {
        console.warn('[cadence] account:session could not probe data file', err);
        // Conservative: if we can't tell, assume encrypted → require re-auth.
        dataFileIsEncrypted = true;
      }
    } else {
      // No data file yet (first launch after register, account purge, etc).
      // No key required — let the session resume so the user sees an empty
      // workspace they can populate.
      dataFileIsEncrypted = false;
    }

    // "Stay signed in": try to rehydrate the in-memory data key from the
    // OS-protected key cache. This is the entire point of that feature —
    // without it, every Electron restart routes the user back to the
    // login screen even though their PIN already gates the workspace.
    //
    // We deliberately VALIDATE the cached key against the actual data
    // file before declaring success. A stale cache (e.g. password was
    // rotated on another device) must surface as re-auth, not as silent
    // data corruption.
    if (dataFileIsEncrypted && getUserRememberMe(u)) {
      const candidates = loadPersistedDataKeys(u.id);
      const cached = candidates.find((key) => encryptedHead && decryptPayload(encryptedHead, key) != null);
      if (cached) {
        dataKeys.set(u.id, cached);
        pinGuard.settleKey(u.id, cached);
        dataFileIsEncrypted = false; // Resumed — no re-auth needed.
        finalizeUserSidecars(u.id, cached);
        // Opened after days away (or just today's first open): make today's backup in the background.
        setImmediate(() => ensureDailyBackupToday());
        void upgradeNoteHistoryToEncryptedAsync(u.id).catch((err) => {
          console.warn('[cadence] note-history upgrade failed (continuing)', err);
        });
      } else if (candidates.length && encryptedHead && !startedUnseen()) {
        // The cache is unusable for this file. Drop it so the next
        // successful login can rewrite a valid one. A file that could not be read says nothing about
        // the key: dropping it then could lock out someone who has forgotten the password.
        clearPersistedDataKey(u.id);
      }
    }

    if (dataFileIsEncrypted) {
      return {
        user: null,
        requiresAuth: true,
        email: u.email,
        displayName: typeof u.displayName === 'string' ? u.displayName : undefined,
      };
    }
  }

  return {
    user: {
      id: u.id,
      email: u.email,
      displayName: typeof u.displayName === 'string' ? u.displayName : undefined,
    },
  };
});

ipcMain.handle('account:register', (_evt, { email, password, migrateLegacy, displayName } = {}) => {
  const em = normalizeEmail(email);
  if (!em || !em.includes('@')) return { ok: false, error: t('Please enter a valid email.') };
  if (typeof password !== 'string' || password.length < 8) {
    return { ok: false, error: t('Password must be at least 8 characters.') };
  }

  const accounts = readAccounts();
  if (accounts.unreadable) return accountNotFound(accounts);
  if (accounts.users.some((u) => u.email === em)) {
    return { ok: false, error: t('An account already exists for this email.') };
  }

  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashWithSalt(password, salt).toString('hex');
  const encSalt = crypto.randomBytes(16).toString('hex');
  accounts.users.push({
    id,
    email: em,
    salt,
    hash,
    encSalt,
    // Default ON: new accounts opt into "stay signed in across restarts"
    // until the user explicitly disables it from Settings. See
    // `getUserRememberMe` for why this matches user expectations.
    rememberMe: true,
    createdAt: new Date().toISOString(),
    displayName: typeof displayName === 'string' && displayName.trim() ? displayName.trim() : undefined,
  });
  if (!writeAccounts(accounts)) {
    return { ok: false, error: t('Could not save account to disk.') };
  }
  if (!writeSession(id)) {
    return { ok: false, error: t('Account was created but the session could not start. Try signing in.') };
  }
  flushPendingDeepLink();
  pinGuard.onAccountPasswordAccepted(id);
  const newKey = deriveDataKey(password, encSalt);
  dataKeys.set(id, newKey);
  // Persist the freshly derived key so the next launch can resume without
  // asking for the password again. Silently no-ops if `safeStorage` is
  // unavailable (Linux without libsecret) — that user falls back to the
  // pre-existing "re-login on restart" behaviour.
  persistDataKey(id, newKey);

  // Recovery codes (optional field — older builds ignore `recoveryEnvelope`).
  let recoveryCodes = null;
  try {
    const codes = generateRecoveryCodes();
    const envelope = wrapRecoverySecret(newKey, codes);
    const created = accounts.users.find((x) => x.id === id);
    if (created) {
      created.recoveryEnvelope = envelope;
      created.recoveryConfiguredAt = new Date().toISOString();
      if (writeAccounts(accounts)) {
        recoveryCodes = codes;
        // On record before anyone has seen the codes; the welcome tour reports when the user saved them.
        wayBack.codesShown(id, envelope);
      } else {
        console.warn('[cadence] recovery envelope not persisted at register');
      }
    }
  } catch (err) {
    console.warn('[cadence] recovery envelope setup failed at register', err);
  }
  rememberKeySalt(id);

  const userPath = dataPathForUser(id);
  if (migrateLegacy === true) {
    try {
      const leg = legacyDataPath();
      if (fs.existsSync(leg) && !fs.existsSync(userPath)) {
        // Read legacy plaintext, immediately rewrite encrypted under the new key.
        const legacyText = fs.readFileSync(leg, 'utf8');
        try {
          const obj = JSON.parse(legacyText);
          commitUserData(id, obj);
        } catch {
          fs.copyFileSync(leg, userPath, fs.constants.COPYFILE_EXCL);
          writeWriteMeta(id, 1);
        }
      }
    } catch (e) {
      return {
        ok: true,
        user: { id, email: em, displayName: typeof displayName === 'string' && displayName.trim() ? displayName.trim() : undefined },
        warn: String(e),
        recoveryCodes,
      };
    }
  }

  return {
    ok: true,
    user: { id, email: em, displayName: typeof displayName === 'string' && displayName.trim() ? displayName.trim() : undefined },
    recoveryCodes,
  };
});

ipcMain.handle('account:login', (_evt, { email, password } = {}) => {
  const em = normalizeEmail(email);
  if (!em || typeof password !== 'string') return { ok: false, error: t('Email and password are required.') };
  const bucket = `acct:${em}`;
  const gate = checkAuthThrottle(bucket);
  if (!gate.allowed) {
    return { ok: false, lockedOut: true, retryAfterMs: gate.retryAfterMs, error: authLockoutMessage(gate.retryAfterMs) };
  }
  const accounts = readAccounts();
  // Not a wrong guess, so it is not counted as one.
  if (accounts.unreadable) return accountNotFound(accounts);
  const u = accounts.users.find((x) => x.email === em);
  if (!u || typeof u.salt !== 'string' || typeof u.hash !== 'string') {
    // Pay for one hash anyway so an unknown email takes as long as a wrong password.
    try {
      hashWithSalt(password, '00'.repeat(16));
    } catch {
      /* timing only */
    }
    recordAuthFailure(bucket);
    return { ok: false, error: t('Incorrect email or password.') };
  }
  try {
    const got = hashWithSalt(password, u.salt);
    const exp = Buffer.from(u.hash, 'hex');
    if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp)) {
      recordAuthFailure(bucket);
      return { ok: false, error: t('Incorrect email or password.') };
    }
    clearAuthFailures(bucket);
    // Backfill encSalt + encrypt-on-first-save for accounts created before encryption support.
    let mutated = false;
    const firstSalt = typeof u.encSalt !== 'string' || !u.encSalt;
    if (firstSalt) {
      u.encSalt = crypto.randomBytes(16).toString('hex');
      mutated = true;
    }
    // Backfill the `rememberMe` flag for legacy accounts that pre-date the
    // OS-keychain feature. Default ON matches the new-account behaviour.
    if (typeof u.rememberMe !== 'boolean') {
      u.rememberMe = true;
      mutated = true;
    }
    const saved = !mutated || writeAccounts(accounts);
    // Nothing may be sealed under a key whose salt is not on disk.
    if (firstSalt && !saved) return { ok: false, error: t('Could not save account to disk.') };
    const derivedKey = deriveDataKey(password, u.encSalt);
    dataKeys.set(u.id, derivedKey);
    pinGuard.onAccountPasswordAccepted(u.id);
    // Refresh the OS-keychain cache on every successful login so a future
    // restart can skip the password prompt. Honours the user's opt-out.
    if (getUserRememberMe(u)) {
      persistDataKey(u.id, derivedKey);
    } else {
      clearPersistedDataKey(u.id);
    }

    // Auto-migrate legacy single-user file (`leeadman-data.json`) into this
    // account if the per-user file is missing. This is the most common cause
    // of "I updated and my data disappeared" — the legacy file is still on
    // disk but nobody links it to the account that was created post-update.
    const file = dataPathForUser(u.id);
    if (!workspaceFileMayExist(file) && listMonthlyShardPathsForUser(u.id).length === 0) {
      const leg = legacyDataPath();
      if (fs.existsSync(leg)) {
        try {
          const legacyText = fs.readFileSync(leg, 'utf8');
          try {
            const obj = JSON.parse(legacyText);
            commitUserData(u.id, obj);
            console.log('[cadence] auto-migrated legacy data into', u.email);
          } catch {
            fs.copyFileSync(leg, file, fs.constants.COPYFILE_EXCL);
            writeWriteMeta(u.id, 1);
          }
        } catch (err) {
          console.warn('[cadence] legacy auto-migrate failed', err);
        }
      }
    }

    // Finish a password change that a crash cut short, then seal version history that an
    // older version left as plaintext.
    finalizeUserSidecars(u.id, derivedKey);
    void upgradeNoteHistoryToEncryptedAsync(u.id).catch((err) => {
      console.warn('[cadence] note-history upgrade failed (continuing)', err);
    });

    // Take a snapshot right after we successfully derived the key, so even
    // a buggy in-session save can never destroy this known-good baseline.
    snapshotCurrentDataFile(u.id, 'post-login');

    // Optional daily off-app full export (no-op unless user chose a folder).
    try {
      const workspace = readUserData(u.id);
      if (workspace) scheduleDailyBackupMirror(u.id, workspace);
    } catch (err) {
      console.warn('[cadence] post-login daily backup schedule failed', err);
    }

    // If the data file is currently plaintext (legacy in-place), upgrade it transparently now.
    try {
      const text = readTextIfPresent(file);
      // Through the normal reader: the file can be in its commit envelope already, with months beside it.
      const loaded = text !== null && !isEncryptedFile(text) ? readUserDataResult(u.id) : null;
      if (loaded?.ok && loaded.data) commitUserData(u.id, loaded.data);
    } catch {
      /* best effort; a file that cannot be read right now does not make the password wrong */
    }

    writeSession(u.id);
    flushPendingDeepLink();
    return {
      ok: true,
      user: { id: u.id, email: u.email, displayName: typeof u.displayName === 'string' ? u.displayName : undefined },
    };
  } catch {
    return { ok: false, error: t('Incorrect email or password.') };
  }
});

ipcMain.handle('account:logout', () => {
  const uid = readSessionUserId();
  if (uid) {
    dataKeys.delete(uid);
    // Holds a decrypted workspace; it must not outlive the key.
    lastCommittedByUser.delete(uid);
    pendingRecoveryEnvelopes.delete(uid);
    // Explicit logout means "don't auto-resume next time". Clearing the
    // cached key here is what makes Logout actually feel like a logout
    // even with "Stay signed in" turned on for the next session — the
    // user has to enter their password again at next launch. The
    // rememberMe preference itself is preserved for the NEXT login.
    clearPersistedDataKey(uid);
  }
  clearSession();
  return { ok: true };
});

/**
 * Verify the current password and rotate the user's password (and on-disk
 * encryption key). The data file is decrypted with the old key, then
 * re-encrypted under the new key in a single atomic swap.
 */
ipcMain.handle('account:changePassword', (_evt, { oldPassword, newPassword } = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  if (typeof oldPassword !== 'string' || typeof newPassword !== 'string') {
    return { ok: false, error: t('Both passwords are required.') };
  }
  if (newPassword.length < 8) {
    return { ok: false, error: t('New password must be at least 8 characters.') };
  }
  if (oldPassword === newPassword) {
    return { ok: false, error: t('New password must be different from the current one.') };
  }

  const accounts = readAccounts();
  const u = accounts.users.find((x) => x.id === uid);
  if (!u || typeof u.salt !== 'string' || typeof u.hash !== 'string') {
    return accountNotFound(accounts, t('Account not found.'));
  }

  const changeGate = checkAuthThrottle(sessionPasswordBucket(uid));
  if (!changeGate.allowed) {
    return { ok: false, lockedOut: true, retryAfterMs: changeGate.retryAfterMs, error: authLockoutMessage(changeGate.retryAfterMs) };
  }
  try {
    const got = hashWithSalt(oldPassword, u.salt);
    const exp = Buffer.from(u.hash, 'hex');
    if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp)) {
      recordAuthFailure(sessionPasswordBucket(uid));
      return { ok: false, error: t('Current password is incorrect.') };
    }
  } catch {
    return { ok: false, error: t('Current password is incorrect.') };
  }
  clearAuthFailures(sessionPasswordBucket(uid));

  // Read merged workspace (base + monthly shards, CDNC1 envelope unwrapped) under the current key.
  const previousKey = dataKeys.get(uid);
  const loaded = readUserDataResult(uid);
  if (!loaded.ok) {
    if (loaded.reason === 'no-key') {
      return { ok: false, error: t('Session expired. Please sign in again.') };
    }
    if (loaded.reason === 'bad-key') {
      return { ok: false, error: t('Could not decrypt your data with the current password.') };
    }
    return { ok: false, error: loaded.error ?? t('Could not read workspace.') };
  }
  const workspacePayload = loaded.data;

  const newSalt = crypto.randomBytes(16).toString('hex');
  const newHash = hashWithSalt(newPassword, newSalt).toString('hex');
  const newEncSalt = crypto.randomBytes(16).toString('hex');
  const newKey = deriveDataKey(newPassword, newEncSalt);

  // The workspace is about to be re-sealed. Without a safety copy a failure halfway could leave it unreadable.
  const safetyBeforeChange = snapshotBeforeReplace(uid, 'pre-pwchange');
  if (!safetyBeforeChange.ok) return { ok: false, error: safetyBeforeChange.error };
  const preChangeSnapshot = safetyBeforeChange.path;
  // Images and note history are carried to the new key as copies first; the live files are not
  // touched until the new password is safely on disk.
  let staged = null;
  if (previousKey) {
    staged = stageUserSidecars(uid, previousKey, newKey);
    if (!staged.ok) {
      discardUserSidecars(uid);
      return {
        ok: false,
        error: t('Could not prepare your images and note history for the new password. Nothing was changed.'),
      };
    }
  }
  const keyHistory = stageKeyHistory(uid, previousKey, newKey);
  if (!keyHistory.ok) {
    discardUserSidecars(uid);
    return {
      ok: false,
      error: t('Could not prepare your older backups for the new password. Nothing was changed.'),
    };
  }
  dataKeys.set(uid, newKey);
  if (workspacePayload != null) {
    const commitResult = commitUserData(uid, workspacePayload, { allowOverwriteUnreadable: true });
    if (!commitResult?.ok) {
      discardUserSidecars(uid);
      discardKeyHistory(uid);
      if (previousKey) dataKeys.set(uid, previousKey);
      else dataKeys.delete(uid);
      return {
        ok: false,
        error: commitResult?.error ?? t('Could not re-encrypt workspace with the new password.'),
      };
    }
  }

  u.salt = newSalt;
  u.hash = newHash;
  recordSaltChange(uid, u.encSalt, newEncSalt, staged);
  u.encSalt = newEncSalt;
  u.passwordChangedAt = new Date().toISOString();
  if (u.recoveryEnvelope) {
    delete u.recoveryEnvelope;
    delete u.recoveryConfiguredAt;
  }
  if (!writeAccounts(accounts)) {
    keySalts.forgetUnused(uid, newEncSalt);
    discardUserSidecars(uid);
    discardKeyHistory(uid);
    if (previousKey) dataKeys.set(uid, previousKey);
    else dataKeys.delete(uid);
    const restoredOk = restoreWorkspaceAfterFailedKeyChange(uid, preChangeSnapshot, workspacePayload);
    return {
      ok: false,
      error: restoredOk
        ? t('Could not save your new password to disk. Your workspace was restored to the previous password — try again.')
        : t('Could not save your new password to disk and automatic restore failed. Use Settings → Backups & Recovery to restore from a snapshot.'),
    };
  }

  commitKeyHistory(uid);
  // The new password is on disk: now the copies replace the live files.
  if (commitUserSidecars(uid, newKey)) keySalts.dropReplaced(uid, newEncSalt);
  // Codes for the old password open nothing any more.
  codeSafe.remove(uid);

  if (getUserRememberMe(u)) {
    persistDataKey(uid, newKey);
  } else {
    clearPersistedDataKey(uid);
  }

  return { ok: true };
});

ipcMain.handle('account:hasLegacyData', () => {
  try {
    return { has: fs.existsSync(legacyDataPath()) };
  } catch {
    return { has: false };
  }
});

// Verify the current session's account password without performing any state
// change. Used by features (e.g. Notes recovery setup) that need to bind
// data to the account password and want to catch a typo at setup time rather
// than at recovery time. Rate-limited identically to `auth:resetWithAccountPassword`
// since the brute-force surface is the same.
ipcMain.handle('account:verifyPassword', (_evt, { password } = {}) => {
  if (typeof password !== 'string' || !password) {
    return { ok: false, error: t('Account password is required.') };
  }
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('No active account session on this device.') };
  const gate = checkAuthThrottle(sessionPasswordBucket(uid));
  if (!gate.allowed) return { ok: false, lockedOut: true, retryAfterMs: gate.retryAfterMs, error: authLockoutMessage(gate.retryAfterMs) };
  const accounts = readAccounts();
  const u = accounts.users.find((x) => x.id === uid);
  if (!u || typeof u.salt !== 'string' || typeof u.hash !== 'string') {
    return accountNotFound(accounts, t('Account record is missing or corrupt.'));
  }
  try {
    const got = hashWithSalt(password, u.salt);
    const exp = Buffer.from(u.hash, 'hex');
    if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp)) {
      recordAuthFailure(sessionPasswordBucket(uid));
      return { ok: false, error: t('Incorrect account password.') };
    }
    clearAuthFailures(sessionPasswordBucket(uid));
    return { ok: true };
  } catch {
    return { ok: false, error: t('Could not verify account password.') };
  }
});

function recoverBucket(email) {
  return `recover:${String(email || '').toLowerCase()}`;
}

/** Pending recovery envelopes — not persisted until user confirms they saved codes. */
const pendingRecoveryEnvelopes = new Map();

/** The waiting envelope of this account, or null when its password was changed since: that one opens an old key only. */
function pendingRecoveryEnvelope(account) {
  const pending = pendingRecoveryEnvelopes.get(account?.id);
  return pending && pending.encSalt === account.encSalt ? pending.envelope : null;
}

ipcMain.handle('account:recoverWithCodes', (_evt, request) => recoverAccountWithCodes(request));

function recoverAccountWithCodes({ email, codes, newPassword } = {}) {
  const recoverGate = checkAuthThrottle(recoverBucket(normalizeEmail(email)));
  if (!recoverGate.allowed) {
    return { ok: false, lockedOut: true, retryAfterMs: recoverGate.retryAfterMs, error: authLockoutMessage(recoverGate.retryAfterMs) };
  }

  const em = normalizeEmail(email);
  if (!em || !Array.isArray(codes) || codes.length !== RECOVERY_CODE_COUNT) {
    return { ok: false, error: t('Email and all recovery codes are required.') };
  }
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    return { ok: false, error: t('New password must be at least 8 characters.') };
  }

  const accounts = readAccounts();
  if (accounts.unreadable) return accountNotFound(accounts);
  const u = accounts.users.find((x) => x.email === em);
  if (!u || !isRecoveryEnvelope(u.recoveryEnvelope)) {
    // Counted like a wrong guess, so asking which emails have recovery set up is limited the same way.
    recordAuthFailure(recoverBucket(em));
    return { ok: false, error: t('Recovery is not available for this account on this device.') };
  }

  let dataKey;
  try {
    dataKey = unwrapRecoverySecret(u.recoveryEnvelope, codes);
  } catch {
    dataKey = null;
  }
  if (!dataKey) {
    recordAuthFailure(recoverBucket(em));
    return { ok: false, error: t('Recovery codes are incorrect.') };
  }
  clearAuthFailures(recoverBucket(em));

  // Reached from the lock screen the account is open and has its key: a recovery that stops gives it back.
  const openKey = dataKeys.get(u.id);
  const abandonRecoveryKey = () => {
    if (openKey) dataKeys.set(u.id, openKey);
    else dataKeys.delete(u.id);
    // Holds a decrypted workspace; it must not outlive the key.
    lastCommittedByUser.delete(u.id);
  };
  dataKeys.set(u.id, dataKey);
  const loaded = readUserDataResult(u.id);
  if (!loaded.ok) {
    abandonRecoveryKey();
    if (loaded.reason === 'bad-key') {
      return {
        ok: false,
        error:
          t('Recovery codes no longer match your data (for example after a password change). Restore from a backup export or sign in with your current password.'),
      };
    }
    return { ok: false, error: loaded.error ?? t('Could not read workspace.') };
  }
  const workspacePayload = loaded.data;

  const newSalt = crypto.randomBytes(16).toString('hex');
  const newHash = hashWithSalt(newPassword, newSalt).toString('hex');
  const newEncSalt = crypto.randomBytes(16).toString('hex');
  const newKey = deriveDataKey(newPassword, newEncSalt);

  const safetyBeforeRecovery = snapshotBeforeReplace(u.id, 'pre-recovery');
  if (!safetyBeforeRecovery.ok) {
    abandonRecoveryKey();
    return { ok: false, error: safetyBeforeRecovery.error };
  }
  const preRecoverySnapshot = safetyBeforeRecovery.path;
  const stagedForRecovery = stageUserSidecars(u.id, dataKey, newKey);
  if (!stagedForRecovery.ok) {
    discardUserSidecars(u.id);
    abandonRecoveryKey();
    return {
      ok: false,
      error: t('Could not prepare your images and note history for the new password. Nothing was changed.'),
    };
  }
  const recoveryKeyHistory = stageKeyHistory(u.id, dataKey, newKey);
  if (!recoveryKeyHistory.ok) {
    discardUserSidecars(u.id);
    abandonRecoveryKey();
    return {
      ok: false,
      error: t('Could not prepare your older backups for the new password. Nothing was changed.'),
    };
  }
  dataKeys.set(u.id, newKey);
  if (workspacePayload != null) {
    const commitResult = commitUserData(u.id, workspacePayload, { allowOverwriteUnreadable: true });
    if (!commitResult?.ok) {
      discardUserSidecars(u.id);
      discardKeyHistory(u.id);
      dataKeys.set(u.id, dataKey);
      return {
        ok: false,
        error: commitResult?.error ?? t('Could not re-encrypt workspace with the new password.'),
      };
    }
  }

  u.salt = newSalt;
  u.hash = newHash;
  recordSaltChange(u.id, u.encSalt, newEncSalt, stagedForRecovery);
  u.encSalt = newEncSalt;
  u.passwordChangedAt = new Date().toISOString();
  delete u.recoveryEnvelope;
  delete u.recoveryConfiguredAt;
  if (!writeAccounts(accounts)) {
    keySalts.forgetUnused(u.id, newEncSalt);
    discardUserSidecars(u.id);
    discardKeyHistory(u.id);
    dataKeys.set(u.id, dataKey);
    const restoredOk = restoreWorkspaceAfterFailedKeyChange(u.id, preRecoverySnapshot, workspacePayload);
    return {
      ok: false,
      error: restoredOk
        ? t('Could not save your new password to disk. Your workspace was restored — try again or restore from backup.')
        : t('Could not save your new password to disk and automatic restore failed. Use Settings → Backups & Recovery to restore from a snapshot.'),
    };
  }

  dataKeys.set(u.id, newKey);
  commitKeyHistory(u.id);
  // The new password is on disk: now the copies replace the live files.
  if (commitUserSidecars(u.id, newKey)) keySalts.dropReplaced(u.id, newEncSalt);
  codeSafe.remove(u.id);

  pinGuard.onAccountPasswordAccepted(u.id);
  if (getUserRememberMe(u)) {
    persistDataKey(u.id, newKey);
  } else {
    clearPersistedDataKey(u.id);
  }

  if (!writeSession(u.id)) {
    return {
      ok: false,
      error: t('Password was reset but the session could not be saved. Sign in with your new password.'),
    };
  }
  flushPendingDeepLink();

  return {
    ok: true,
    user: { id: u.id, email: u.email, displayName: typeof u.displayName === 'string' ? u.displayName : undefined },
    needsRecoverySetup: true,
  };
}

/** One reply for "no such account", "no codes kept" and "kept codes are out of date", so it tells nobody which. */
const noKeptCodes = () => t('This Mac keeps no recovery codes for this account.');

/** What to say when macOS did not hand the codes over. `nothing`: what stays as it was. */
function keptCodesError(reason, nothing) {
  if (reason === 'busy') return t('This Mac is already asking. Answer that question first.');
  if (reason === 'unavailable') return t('This Mac cannot keep recovery codes behind Touch ID or its password.');
  return t('Touch ID or your Mac password was not confirmed. {nothing}', { nothing });
}

/** The same reset as with typed codes. The codes go from the Secure Enclave to the reset, never to the renderer. */
ipcMain.handle('account:recoverWithKeptCodes', async (_evt, { email, newPassword } = {}) => {
  const em = normalizeEmail(email);
  const gate = checkAuthThrottle(recoverBucket(em));
  if (!gate.allowed) {
    return { ok: false, lockedOut: true, retryAfterMs: gate.retryAfterMs, error: authLockoutMessage(gate.retryAfterMs) };
  }
  // Checked before macOS asks anything, so nobody confirms for a reset that then fails.
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    return { ok: false, error: t('New password must be at least 8 characters.') };
  }
  const accounts = readAccounts();
  if (accounts.unreadable) return accountNotFound(accounts);
  const u = accounts.users.find((x) => x.email === em);
  if (!u || !isRecoveryEnvelope(u.recoveryEnvelope) || !codeSafe.has(u.id, u.recoveryEnvelope)) {
    recordAuthFailure(recoverBucket(em));
    return { ok: false, error: noKeptCodes() };
  }
  // Cadence stays usable while macOS asks. A reset replaces the open session and re-seals the workspace, so it goes
  // ahead only if nobody signed in, unlocked or saved meanwhile: their newer edits would be refused afterwards.
  const situation = () =>
    JSON.stringify([readSessionFile(), dataKeys.has(u.id), lockGate.getState().unlocked, readWriteMeta(writeMetaPathForUser(u.id), fs).generation]);
  const before = situation();
  const kept = await codeSafe.open(u.id, u.recoveryEnvelope, t('reset the Cadence password of {email}', { email: em }));
  if (!kept.ok) return { ok: false, error: keptCodesError(kept.reason, t('Nothing was changed.')) };
  if (situation() !== before) {
    return { ok: false, error: t('Cadence was used while this Mac was asking, so nothing was changed. Try again.') };
  }
  return recoverAccountWithCodes({ email: em, codes: kept.codes, newPassword });
});

/** For the signed-out recovery page: does this Mac keep codes for any account? */
ipcMain.handle('account:hasKeptCodes', async () => {
  if (!(await codeSafe.available())) return { kept: false };
  return { kept: readAccounts().users.some((u) => isRecoveryEnvelope(u.recoveryEnvelope) && codeSafe.has(u.id, u.recoveryEnvelope)) };
});

/**
 * Keep the codes on screen on this Mac too. The renderer still has them from `account:register` or
 * `account:setupRecovery`; they are accepted only when they open an envelope of the signed-in account. For codes the
 * user has not confirmed yet, the sealed copy waits in memory next to their envelope and `confirmRecoverySetup`
 * writes it, so the codes that work until then keep their own copy.
 */
const keptForPending = new WeakMap();

ipcMain.handle('account:keepCodes', async (_evt, { codes } = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  if (!Array.isArray(codes) || codes.length !== RECOVERY_CODE_COUNT || codes.some((c) => typeof c !== 'string')) {
    return { ok: false, error: t('All recovery codes are required.') };
  }
  const accounts = readAccounts();
  if (accounts.unreadable) return accountNotFound(accounts);
  const account = () => readAccounts().users.find((x) => x.id === uid);
  const envelope = [pendingRecoveryEnvelope(account()), account()?.recoveryEnvelope].find((e) => isRecoveryEnvelope(e) && unwrapRecoverySecret(e, codes));
  if (!envelope) return { ok: false, error: t('These are not the current recovery codes. Create a new set and try again.') };

  const sealed = await codeSafe.prepare(uid, codes, envelope);
  if (!sealed.ok) return { ok: false, error: keptCodesError(sealed.reason, t('The codes were not kept on this Mac.')) };
  // macOS may have asked for a while: the account and its codes can have changed meanwhile.
  if (pendingRecoveryEnvelope(account()) === envelope) {
    keptForPending.set(envelope, sealed.record);
    return { ok: true };
  }
  // Codes that were waiting and got confirmed while macOS asked are the current ones now.
  if (readSessionUserId() !== uid || account()?.recoveryEnvelope?.ctB64 !== envelope.ctB64) {
    return { ok: false, error: t('These codes were replaced meanwhile.') };
  }
  return codeSafe.store(uid, sealed.record) ? { ok: true } : { ok: false, error: t('Could not save to this Mac. Try again.') };
});

/** Stop keeping them here. The codes themselves go on working. */
ipcMain.handle('account:forgetKeptCodes', () => {
  const uid = readSessionUserId();
  if (!uid || !lockGate.contentAllowed()) return { ok: false, error: t('Unlock Cadence first.') };
  return codeSafe.remove(uid) ? { ok: true } : { ok: false, error: t('Could not remove the codes from this Mac. Try again.') };
});

/** The user confirmed that the codes shown at sign-up are saved. */
ipcMain.handle('account:recoveryCodesSaved', () => {
  const uid = readSessionUserId();
  return { ok: !!uid && wayBack.codesSaved(uid) };
});

/** What an earlier password left closed, when it can still be opened. Null for nearly everyone, without reading a file. */
ipcMain.handle('account:earlierPassword', async () => {
  const uid = readSessionUserId();
  if (!uid || !lockGate.contentAllowed()) return { closed: null };
  try {
    return { closed: await earlierPassword.status(uid) };
  } catch (err) {
    console.warn('[cadence] could not look for files under an earlier password', err?.code || err?.message);
    return { closed: null };
  }
});

let earlierAnswers = Promise.resolve();
ipcMain.handle('account:openWithEarlierPassword', async (_evt, { password, codes } = {}) => {
  const uid = readSessionUserId();
  if (!uid || !lockGate.contentAllowed()) return { ok: false, error: t('Unlock Cadence first.') };
  const withCodes = Array.isArray(codes);
  if (withCodes ? codes.length !== RECOVERY_CODE_COUNT || !codes.every((c) => typeof c === 'string') : typeof password !== 'string' || !password) {
    return { ok: false, error: withCodes ? t('All recovery codes are required.') : t('The earlier password is required.') };
  }
  // One after the other, the count included: guesses sent together must not all pass the same check.
  const answer = earlierAnswers.then(async () => {
    const bucket = `earlier:${uid}`;
    const gate = checkAuthThrottle(bucket);
    if (!gate.allowed) return { ok: false, lockedOut: true, retryAfterMs: gate.retryAfterMs, error: authLockoutMessage(gate.retryAfterMs) };
    try {
      const r = await earlierPassword.open(uid, withCodes ? { codes } : { password });
      if (r.ok) clearAuthFailures(bucket);
      else if (r.reason === 'wrong') recordAuthFailure(bucket);
      return r;
    } catch (err) {
      console.error('[cadence] opening with an earlier password failed', err?.code || err?.message);
      return { ok: false, reason: 'error' };
    }
  });
  earlierAnswers = answer;
  const r = await answer;
  if (r.ok || r.lockedOut) return r;
  const error = {
    wrong: withCodes ? t('These codes do not open them. Nothing was changed.') : t('This password does not open them. Nothing was changed.'),
    session: t('The account changed meanwhile. Nothing was lost; please try again.'),
  }[r.reason];
  return { ok: false, error: error ?? t('Could not save on this computer. Nothing was lost; please try again.') };
});

/** See electron/wayBack.cjs. Reads small files only; no notes, tasks or codes are in the answer. */
ipcMain.handle('account:wayBack', () => {
  const uid = readSessionUserId();
  const u = uid ? readAccounts().users.find((x) => x.id === uid) : null;
  if (!u) return { ok: false };
  const envelope = isRecoveryEnvelope(u.recoveryEnvelope) ? u.recoveryEnvelope : null;
  return {
    ok: true,
    ...wayBack.evaluate(uid, {
      sealed: typeof u.encSalt === 'string' && !!u.encSalt,
      envelope,
      keptOnThisMac: !!envelope && codeSafe.has(uid, envelope),
      dailyBackup: readDailyBackupPrefs(dailyBackupMirrorDeps(uid)),
      dailyBackupRunning: mirrorScheduled.has(uid),
    }),
  };
});

ipcMain.handle('account:setupRecovery', (_evt, { password } = {}) => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  if (typeof password !== 'string' || !password) {
    return { ok: false, error: t('Account password is required.') };
  }

  const accounts = readAccounts();
  const u = accounts.users.find((x) => x.id === uid);
  if (!u || typeof u.salt !== 'string' || typeof u.hash !== 'string') {
    return accountNotFound(accounts, t('Account not found.'));
  }

  const setupGate = checkAuthThrottle(sessionPasswordBucket(uid));
  if (!setupGate.allowed) {
    return { ok: false, lockedOut: true, retryAfterMs: setupGate.retryAfterMs, error: authLockoutMessage(setupGate.retryAfterMs) };
  }
  try {
    const got = hashWithSalt(password, u.salt);
    const exp = Buffer.from(u.hash, 'hex');
    if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp)) {
      recordAuthFailure(sessionPasswordBucket(uid));
      return { ok: false, error: t('Incorrect account password.') };
    }
  } catch {
    return { ok: false, error: t('Incorrect account password.') };
  }
  clearAuthFailures(sessionPasswordBucket(uid));

  let dataKey = dataKeys.get(uid);
  if (!dataKey) {
    if (typeof u.encSalt !== 'string' || !u.encSalt) {
      return { ok: false, error: t('Session expired. Please sign in again.') };
    }
    dataKey = deriveDataKey(password, u.encSalt);
    dataKeys.set(uid, dataKey);
  }

  try {
    const codes = generateRecoveryCodes();
    const envelope = wrapRecoverySecret(dataKey, codes);
    pendingRecoveryEnvelopes.set(uid, { envelope, encSalt: u.encSalt });
    return { ok: true, recoveryCodes: codes };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('Could not create recovery codes.') };
  }
});

ipcMain.handle('account:confirmRecoverySetup', () => {
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.') };
  const accounts = readAccounts();
  const u = accounts.users.find((x) => x.id === uid);
  if (!u) return accountNotFound(accounts, t('Account not found.'));
  const envelope = pendingRecoveryEnvelope(u);
  if (!envelope && pendingRecoveryEnvelopes.delete(uid)) {
    return { ok: false, outdated: true, error: t('Your password changed after these codes were made, so they do not work. Create a new set.') };
  }
  if (!envelope || !isRecoveryEnvelope(envelope)) {
    return { ok: false, error: t('No pending recovery setup. Generate codes again.') };
  }

  u.recoveryEnvelope = envelope;
  u.recoveryConfiguredAt = new Date().toISOString();
  if (!writeAccounts(accounts)) {
    return { ok: false, error: t('Could not save recovery codes to disk. Try again.') };
  }
  pendingRecoveryEnvelopes.delete(uid);
  // The codes before these must not open anything any more, in the key salt record either.
  rememberKeySalt(uid);
  wayBack.codesSaved(uid);
  // The old codes stopped working just now; so does their copy on this Mac.
  const kept = keptForPending.get(envelope);
  if (!kept) codeSafe.remove(uid);
  const keptOnThisMac = !!kept && codeSafe.store(uid, kept);
  return { ok: true, keptOnThisMac, keepFailed: !!kept && !keptOnThisMac };
});

ipcMain.handle('account:getRecoveryStatus', async () => {
  const canKeep = await codeSafe.available();
  const uid = readSessionUserId();
  if (!uid) return { configured: false, signedIn: false };
  const { users } = readAccounts();
  const u = users.find((x) => x.id === uid);
  if (!u) return { configured: false, signedIn: false };
  return {
    signedIn: true,
    configured: isRecoveryEnvelope(u.recoveryEnvelope),
    configuredAt: typeof u.recoveryConfiguredAt === 'string' ? u.recoveryConfiguredAt : undefined,
    canKeep,
    keptOnThisMac: isRecoveryEnvelope(u.recoveryEnvelope) && codeSafe.has(uid, u.recoveryEnvelope),
  };
});

/**
 * Report whether the OS-keychain "stay signed in" cache is available on
 * this machine AND whether the currently signed-in user has opted into
 * using it. The renderer uses this to render the Settings toggle and
 * decide whether to hint "not available on Linux without libsecret".
 *
 * Defaults to `enabled: true` when the user record exists but pre-dates
 * the feature flag — matching the backfill in `account:login`.
 */
ipcMain.handle('account:getRememberMe', () => {
  const available = isKeyCacheAvailable();
  const uid = readSessionUserId();
  if (!uid) return { available, enabled: false, signedIn: false };
  const { users } = readAccounts();
  const u = users.find((x) => x.id === uid);
  if (!u) return { available, enabled: false, signedIn: false };
  return { available, enabled: getUserRememberMe(u), signedIn: true };
});

/**
 * Toggle the per-user "stay signed in" preference.
 *
 * Enabling: persist the current in-memory data key under the OS keychain
 * so the next launch can resume without a password prompt. If the key
 * cannot be persisted (no `safeStorage`, fs error) we DO NOT flip the
 * preference — better to keep the user's mental model accurate than to
 * silently leave them with a toggle that says "on" but doesn't work.
 *
 * Disabling: clear the cached key and flip the flag. The current session
 * stays unlocked (we don't kick the user out of their open workspace),
 * but the next restart will require their password again.
 */
ipcMain.handle('account:setRememberMe', (_evt, { value } = {}) => {
  const desired = value !== false;
  const uid = readSessionUserId();
  if (!uid) return { ok: false, error: t('Not signed in.'), available: isKeyCacheAvailable() };
  const accounts = readAccounts();
  const u = accounts.users.find((x) => x.id === uid);
  if (!u) return { ...accountNotFound(accounts, t('Account not found.')), available: isKeyCacheAvailable() };

  const available = isKeyCacheAvailable();
  if (desired) {
    if (!available) {
      return {
        ok: false,
        available: false,
        enabled: false,
        error: t('This system does not provide a secure keychain. Cadence will keep asking for your password on every launch.'),
      };
    }
    const key = dataKeys.get(uid);
    if (!key) {
      // Defence-in-depth: we should only get here if `account:session`
      // somehow handed control back without populating the key map. In
      // practice that means the user is in the "needs re-auth" branch
      // already, so we surface a clear error instead of writing a
      // preference that points at nothing.
      return { ok: false, available, enabled: false, error: t('Session expired. Please sign in again.') };
    }
    if (!persistDataKey(uid, key)) {
      return {
        ok: false,
        available,
        enabled: false,
        error: t('Could not store the session key in your OS keychain. Try unlocking your login keyring and retry.'),
      };
    }
    if (u.rememberMe !== true) {
      u.rememberMe = true;
      writeAccounts(accounts);
    }
    return { ok: true, available, enabled: true };
  }

  clearPersistedDataKey(uid);
  if (u.rememberMe !== false) {
    u.rememberMe = false;
    writeAccounts(accounts);
  }
  return { ok: true, available, enabled: false };
});

// ---------- Google Drive OAuth (loopback) ---------------------------------------
//
// The PWA path uses a popup + same-origin redirect (`gdriveAuth.ts`). That
// can't work in Electron because the renderer doesn't have an `https://...`
// origin to redirect back to — `file://` URLs aren't accepted by Google as
// redirect targets, and we don't ship a hosted callback page.
//
// The standard alternative for desktop apps (recommended by Google's own
// guides for installed apps) is the **loopback redirect**: spin up a tiny
// localhost HTTP server, set the redirect URI to `http://127.0.0.1:<port>/oauth`,
// and capture the `?code=…` query when the user finishes the consent flow.
//
// Security notes
// --------------
//
// - PKCE is mandatory. We compute `code_verifier` + `code_challenge` here in
//   the main process, return the verifier to the renderer alongside the code,
//   and let the renderer exchange both with Google for tokens. The renderer
//   then stores tokens the same way the PWA does — single code path for
//   refresh, revoke and snapshot fetch.
//
// - The loopback server binds to 127.0.0.1 (not 0.0.0.0). Other devices on
//   the LAN can't reach it.
//
// - The server runs for at most 5 minutes and only accepts a single
//   callback. We don't keep a long-lived listener; any leftover socket is
//   closed with the response.
//
// - The redirect URI Google needs is registered against a *Desktop App*
//   OAuth client (Google Cloud Console → Credentials → OAuth client ID →
//   Application type: Desktop app). On a Desktop client, Google accepts any
//   loopback port — no need to pre-register a specific port number.

const GDRIVE_AUTH_TIMEOUT_MS = 5 * 60 * 1000;

ipcMain.handle('gdrive:beginAuth', async (_evt, payload = {}) => {
  // Defence in depth: the renderer hides the "Connect Drive" button when
  // policy disables cloud sync, but a manually-issued IPC must still
  // refuse to open a browser window for the OAuth handshake.
  if (!isFeatureAllowed('sync.cloud')) {
    return {
      ok: false,
      reason: 'policy-disabled',
      detail:
        t('Cloud sync is disabled by your organization policy. Contact your IT administrator if you need this enabled.'),
    };
  }
  const { clientId, scopes } = payload;
  if (typeof clientId !== 'string' || !clientId) {
    return { ok: false, reason: 'no-client-id', detail: t('Client ID is required.') };
  }
  if (!Array.isArray(scopes) || scopes.length === 0) {
    return { ok: false, reason: 'unexpected', detail: t('At least one scope is required.') };
  }

  // PKCE helpers — equivalent to the renderer-side versions in
  // `gdriveAuth.ts`, but mirrored here so the main process never trusts
  // a renderer-supplied verifier (which would defeat PKCE).
  const codeVerifier = base64url(crypto.randomBytes(64));
  const codeChallenge = base64url(
    crypto.createHash('sha256').update(codeVerifier).digest(),
  );
  const state = base64url(crypto.randomBytes(16));

  try {
    const http = require('http');
    const result = await new Promise((resolve) => {
      let server;
      let timer;
      let settled = false;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        try {
          if (server) server.close();
        } catch {
          /* swallow */
        }
      };
      const settle = (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      };

      server = http.createServer((req, res) => {
        try {
          const url = new URL(req.url, 'http://127.0.0.1');
          if (url.pathname !== '/oauth') {
            res.writeHead(404).end('not found');
            return;
          }
          const incomingState = url.searchParams.get('state');
          const code = url.searchParams.get('code');
          const error = url.searchParams.get('error');
          // Always respond with a friendly HTML page so the user sees a
          // confirmation in their browser before flipping back to the app.
          if (error || !code || incomingState !== state) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(buildLoopbackResponseHtml(false, error || 'cancelled'));
            settle({ ok: false, reason: 'user-cancelled', detail: error || 'cancelled' });
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(buildLoopbackResponseHtml(true));
          settle({ ok: true, code, codeVerifier, redirectUri: getRedirectUri(server.address().port) });
        } catch (err) {
          try {
            res.writeHead(500).end('error');
          } catch {
            /* swallow */
          }
          settle({ ok: false, reason: 'unexpected', detail: String(err) });
        }
      });

      server.on('error', (err) => {
        settle({ ok: false, reason: 'network-error', detail: String(err) });
      });

      // Bind to 127.0.0.1 with an OS-picked free port. Avoiding 0.0.0.0
      // keeps the listener invisible to anything off this machine.
      server.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        const redirectUri = getRedirectUri(port);
        const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        authUrl.searchParams.set('client_id', clientId);
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', scopes.join(' '));
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('state', state);
        authUrl.searchParams.set('access_type', 'offline');
        // `prompt=consent` forces re-emission of the refresh token on
        // repeated sign-ins. Same rationale as the PWA path.
        authUrl.searchParams.set('prompt', 'consent');
        authUrl.searchParams.set('include_granted_scopes', 'true');

        shell.openExternal(authUrl.toString()).catch((err) => {
          settle({ ok: false, reason: 'unexpected', detail: String(err) });
        });

        timer = setTimeout(() => {
          settle({
            ok: false,
            reason: 'user-cancelled',
            detail: t('OAuth flow timed out — no callback received in 5 minutes.'),
          });
        }, GDRIVE_AUTH_TIMEOUT_MS);
      });
    });
    return result;
  } catch (err) {
    return { ok: false, reason: 'unexpected', detail: err instanceof Error ? err.message : String(err) };
  }
});

function getRedirectUri(port) {
  return `http://127.0.0.1:${port}/oauth`;
}

function base64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildLoopbackResponseHtml(success, errorDetail) {
  const title = success ? t('Cadence — Signed in') : t('Cadence — Sign-in failed');
  const body = success
    ? t("You're signed in. You can close this tab and return to Cadence.")
    : errorDetail
      ? t('Sign-in did not complete ({reason}). You can close this tab and try again from Cadence.', { reason: errorDetail })
      : t('Sign-in did not complete. You can close this tab and try again from Cadence.');
  return `<!doctype html>
<html lang="${i18n.getLanguage()}"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
         color: #1d1d1f; background: #f5f5f7; margin: 0;
         min-height: 100vh; display: flex; align-items: center; justify-content: center;
         padding: 24px; box-sizing: border-box; }
  .card { max-width: 480px; background: #fff; border-radius: 14px; padding: 32px;
          box-shadow: 0 16px 40px rgba(0,0,0,.06); text-align: center; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p  { font-size: 15px; color: #4a4a4f; line-height: 1.5; margin: 0; }
  .ok { color: #1f8a3b; }
  .err { color: #c0392b; }
</style></head>
<body><div class="card">
  <h1 class="${success ? 'ok' : 'err'}">${escapeHtml(title)}</h1>
  <p>${escapeHtml(body)}</p>
</div></body></html>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]),
  );
}

// ---------- App lifecycle ------------------------------------------------------

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
});

app.whenReady().then(() => {
  initCrashReporting(app.getPath('userData'));
  // Before any window exists, so no account made in this run can count as one the device already had.
  try {
    getWhatsNewMark().start();
  } catch (err) {
    console.warn(LOG_TAG, "what's new mark could not be read", err?.code || err?.message);
  }
  void sweepStaleScratch(app.getPath('userData'));
  // Daily backup: besides sign-in and every save, check again when the window comes back, after the
  // computer wakes, and every half hour while the app (or its tray icon) is running.
  app.on('browser-window-focus', () => ensureDailyBackupToday());
  try {
    powerMonitor.on('resume', () => ensureDailyBackupToday());
  } catch {
    /* powerMonitor is not available everywhere; the other triggers still run */
  }
  const dailyBackupTimer = setInterval(() => ensureDailyBackupToday(), 30 * 60 * 1000);
  if (typeof dailyBackupTimer.unref === 'function') dailyBackupTimer.unref();
  if (!process.defaultApp) {
    app.setAsDefaultProtocolClient('cadence');
  }

  // macOS dock icon override. The packaged DMG ships with a proper `.icns`
  // baked in, so the OS picks the right icon for both Finder and the dock
  // automatically. In dev (`npm run dev`) Electron defaults to its grey
  // globe — this points the dock at our PNG so the running app feels like
  // the real product even before it's been signed and shipped.
  if (process.platform === 'darwin' && app.dock?.setIcon) {
    const dockIconPath = path.join(__dirname, '..', 'build', 'icon.png');
    if (fs.existsSync(dockIconPath)) {
      try {
        app.dock.setIcon(dockIconPath);
      } catch (err) {
        console.warn('[cadence] app.dock.setIcon failed (continuing)', err);
      }
    }
  }

  // Install a baseline Content-Security-Policy for the renderer.
  //
  // Dev vs prod split: in production the bundle is a fixed set of `self`
  // assets, so we can be strict. In dev, Vite injects:
  //   - an inline `<script type="module">` with the React-Refresh preamble
  //     (would be blocked by `script-src 'self'` without `'unsafe-inline'`)
  //   - inline `eval`-ish module wrappers for HMR (need `'unsafe-eval'`)
  //   - a websocket back to the dev server (need `ws:` in `connect-src`)
  // Locking those down in dev produces a black/blank window because the
  // first inline script in `index.html` is refused, so React never mounts.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = (IS_DEV
      ? [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' data: https://fonts.gstatic.com",
          "img-src 'self' data: blob: cadence-attachment:",
          "connect-src 'self' ws: wss: http://localhost:* cadence-attachment: https://api.github.com https://github.com",
          "object-src 'none'",
          "base-uri 'self'",
          "frame-ancestors 'none'",
        ]
      : [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' data: https://fonts.gstatic.com",
          "img-src 'self' data: blob: cadence-attachment:",
          "connect-src 'self' cadence-attachment: https://api.github.com https://github.com",
          "object-src 'none'",
          "base-uri 'self'",
          "frame-ancestors 'none'",
        ]
    ).join('; ');

    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });

  i18n.loadLanguage(app.getPath('userData'));
  buildMenu();

  // Electron 25+ — `registerBufferProtocol` is deprecated; `protocol.handle` serves
  // `<img src="cadence-attachment://…">` in the editor (and fetch previews).
  protocol.handle('cadence-attachment', (request) => {
    try {
      const attachmentId = parseAttachmentUrl(request.url);
      const uid = readSessionUserId();
      // Attached files are never shown by address, only opened or saved by the user.
      if (!attachmentId || !uid || isFileAttachmentId(attachmentId)) {
        return new Response('Not found', { status: 404 });
      }
      const bytes = readAttachmentBytes(uid, attachmentId);
      if (!bytes?.length) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(bytes, {
        headers: { 'Content-Type': detectAttachmentMime(bytes), 'Cache-Control': 'private' },
      });
    } catch (err) {
      console.warn('[cadence] cadence-attachment protocol failed', err);
      return new Response('Error', { status: 500 });
    }
  });

  lockGate.boot();
  // Before the window: on macOS a launch at login with the menu bar icon starts with the window hidden.
  initBackground({
    showMainWindow,
    requestQuit: requestQuitFromBackground,
    onTrayAction: handleTrayAction,
    getMenuState: getTrayMenuState,
    isMainWindowVisible: () => !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible(),
  });
  // Global shortcuts work before unlock; each action checks the lock gate when pressed (shortcuts/actions.cjs).
  shortcuts.start();
  // Sticky notes listen for unplugged displays (screen is usable from here on).
  stickies.start();
  agentAccess.clearLeftovers();
  const startHidden = OPENED_FOR_AGENT || shouldStartHidden();
  applyInitialDock(!startHidden);
  createWindow({ startHidden });
  if (OPENED_FOR_AGENT) {
    askToUnlockForAgent();
    agentAccess.markWaiting();
  }
  // Started in any other way and not unlocked yet (an update restarts the app): say so once an assistant asks.
  else agentAccess.watchForWaiting(askToUnlockForAgent);
  // Whoever may no longer open Cadence is taken off the list now, not only once the user has unlocked it.
  agentAccess.keepStartPermit();
  const launchUrl = process.argv.find((arg) => typeof arg === 'string' && arg.startsWith('cadence://'));
  if (launchUrl) deliverDeepLink(launchUrl);
  // Files the app was launched with: on Windows / Linux on the command line (macOS sends `open-file`).
  if (process.platform !== 'darwin') {
    for (const filePath of filePathsFromArgv(process.argv, fs)) externalFiles.openPath(filePath);
  }
  // Whatever a crash or a force quit left in the file-mode backups goes before any file opens (a folder whose
  // write never verified stays). Paths that arrived earlier are still only queued.
  externalFileBackups.sweepAll();
  // Readable copies of attached files that a crash left behind.
  fileCopies.clearOpened();
  // After the window exists, so a queued file does not create a second one.
  externalFiles.markReady();
  startReminderSync();
  setupAutoUpdater();

  // Take a "known good at launch" snapshot of every per-user data file we can
  // find, unless the newest snapshot already holds exactly these bytes: starts alone
  // must not push older versions out. This runs before the renderer even loads, so even if a buggy save
  // later in this session destroys live state, the user can recover.
  try {
    const userData = app.getPath('userData');
    const LAUNCH_DATA_RE = new RegExp(
      `^(?:${DATA_FILE_PREFIX}|${DATA_FILE_PREFIX_LEGACY})-data-([0-9a-fA-F-]{8,})\\.json$`,
    );
    for (const name of fs.readdirSync(userData)) {
      const m = name.match(LAUNCH_DATA_RE);
      if (!m) continue;
      if (newestSnapshotIsCurrent(m[1])) lastSnapshotAtByUser.set(m[1], Date.now());
      else snapshotCurrentDataFile(m[1], 'launch');
    }
  } catch (err) {
    console.warn('[cadence] launch snapshot failed', err);
  }

  sweepOrphanStagedWrites();

  // Dock click / relaunch. A window hidden by close-to-menu-bar comes back; with no window, one is created.
  // When a window is already visible (the main one, or the quick capture window) nothing changes.
  app.on('activate', () => {
    // Dock click: bring the main window back even when only the quick capture
    // window is visible (hasVisibleWindows would be true then).
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) return;
    showMainWindow();
  });
});

// Electron's globalShortcut example unregisters every shortcut on `will-quit`.
app.on('will-quit', () => {
  shortcuts.stop();
  agentAccess.stop();
  agentAccess.onQuit(isClosingForUpdate() || getBetaChoice().stagedVersion() ? 'update' : startedUnseen() ? 'declined' : 'quit');
  // Sticky positions still waiting for their debounce are written now.
  stickies.stop();
  // The quit went ahead: file mode leaves nothing behind but a backup whose write never verified.
  externalFiles.onQuit();
  fileCopies.clearOpened();
});

app.on('window-all-closed', () => {
  if (process.platform === 'darwin') return;
  if (isLinuxBackgroundActive()) return;
  app.quit();
});

process.on('uncaughtException', (err) => {
  console.error('[cadence] uncaught exception', err);
});

// A rejected promise with no `.catch` would otherwise crash the main process
// on newer Node/Electron (the default unhandledRejection mode is "throw").
// The renderer's data lives behind atomic, individually-guarded writes, so a
// stray rejection (e.g. a background reminder sync) must never take the whole
// app down. Log it and keep running.
process.on('unhandledRejection', (reason) => {
  console.error('[cadence] unhandled promise rejection', reason);
});
