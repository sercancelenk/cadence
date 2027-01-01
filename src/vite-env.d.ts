/// <reference types="vite/client" />

declare module '*.md?raw' {
  const content: string;
  export default content;
}

export {};

type AccountUser = { id: string; email: string; displayName?: string };

type BetaChoiceState = { ok: boolean; error?: string; reason?: string; wantsBetas: boolean; stagedBeta: string | null };

type UpdaterEvent =
  | { status: 'checking' }
  | { status: 'available'; version?: string; releaseDate?: string }
  | { status: 'not-available'; version?: string }
  | { status: 'downloading'; percent: number; transferred: number; total: number; bytesPerSecond: number }
  | { status: 'downloaded'; version?: string }
  | { status: 'error'; message?: string };

export type DataFileInfo = {
  path: string;
  name: string;
  bytes?: number;
  mtime?: string;
  encrypted?: boolean;
  decryptable?: boolean;
  parsedOk?: boolean;
  counts?: {
    teams?: number;
    people?: number;
    items?: number;
    todoGroups?: number;
    /** Subset of todoGroups that have `archived: true`. */
    todoGroupsArchived?: number;
    todoItems?: number;
    notes?: number;
    /** Subset of notes that have `locked: true`. */
    notesLocked?: number;
    /**
     * Whether the file carries a `notesLock` object. Useful for spotting
     * orphan lock state (file has lock metadata but no locked notes →
     * the lock prompt would never unlock anything). New `normalizeData`
     * auto-cleans this on load, but older files may still have it.
     */
    hasNotesLock?: boolean;
    lastTeamId?: string;
    profileName?: string;
  } | null;
  error?: string;
};

export type DataSources = {
  userDataPath: string;
  uid: string | null;
  live: DataFileInfo | null;
  legacy: DataFileInfo | null;
  backups: DataFileInfo[];
  otherUsers: DataFileInfo[];
};

/** Optional daily full-backup mirror prefs (machine-local; not in workspace JSON). */
export type DailyBackupMirrorPrefs = {
  version: number;
  mirrorDir: string | null;
  /** Newest complete daily folders to keep; null = the default (30). */
  keepFolders: number | null;
  lastDailyDate: string | null;
  lastOkPath: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
};

export type DailyBackupMirrorStatus = {
  ok: boolean;
  error?: string;
  canceled?: boolean;
  prefs?: DailyBackupMirrorPrefs;
  path?: string;
};

export type BackupRetentionState = {
  mirrorKeep: number;
  /** The size nobody chose: today and yesterday for a folder not set up yet, the long-standing 30 for one already running. */
  mirrorKeepDefault?: number;
  mirrorKeepChoices: number[];
  snapshotRoutineKeep: number;
  snapshotRoutineKeepChoices: number[];
  /** Restore points (import / restore / password change / recovery) kept apart from routine snapshots. */
  snapshotLifecycleKeep: number;
  mirrorDirConfigured: boolean;
  mirrorDirAvailable: boolean;
};

export type BackupRetentionDeleteCounts = { mirrorFolders: number; snapshotSets: number };

/** What the single-file backup wrote (desktop). */
export type BackupArchiveExportResult = {
  ok: boolean;
  canceled?: boolean;
  error?: string;
  path?: string;
  bytes?: number;
  attachmentCount?: number;
  /** Images that could not be read and are not in the file. */
  attachmentsSkipped?: number;
  noteHistoryRevisionCount?: number;
};

/** What is inside a backup the user picked, before anything is changed. */
export type BackupArchiveOpenResult = {
  ok: boolean;
  canceled?: boolean;
  error?: string;
  token?: string;
  kind?: 'zip' | 'json';
  fileName?: string;
  exportedAt?: string;
  source?: string;
  workspace?: unknown;
  counts?: {
    teams?: number;
    people?: number;
    items?: number;
    todoItems?: number;
    notes?: number;
    notesLocked?: number;
  } | null;
  attachments?: { count: number; skippedAtExport: number };
  history?: { notes: number; revisions: number };
};

export type BackupArchiveApplyResult = {
  ok: boolean;
  error?: string;
  writeGeneration?: number;
  attachmentsRestored?: number;
  attachmentsSkipped?: number;
  attachmentsFailed?: number;
  historyIncomplete?: boolean;
};

export type BackupRetentionRequest = {
  mirrorKeep?: number;
  snapshotRoutineKeep?: number;
  /** Must be `true`, together with `expectedWillDelete`, to apply a change that deletes existing backups. */
  confirmed?: boolean;
  /** The counts the user was shown; if more would be deleted now, the main process asks again. */
  expectedWillDelete?: BackupRetentionDeleteCounts;
};

export type BackupRetentionGetResult =
  | { ok: true; state: BackupRetentionState }
  | { ok: false; error: string };

export type BackupRetentionSetResult =
  | { ok: true; state: BackupRetentionState; deleted: BackupRetentionDeleteCounts; mirrorDeferred: boolean }
  | { ok: false; needsConfirm: true; willDelete: BackupRetentionDeleteCounts }
  | { ok: false; needsConfirm?: undefined; error: string };

export type LoadResult =
  | { ok: true; data: unknown; encrypted: boolean; reason?: string; writeGeneration?: number }
  | {
      ok: false;
      reason: 'no-key' | 'bad-key' | 'parse' | 'io' | 'no-session';
      encrypted?: boolean;
      error?: string;
      writeGeneration?: number;
    };

export type SaveDataResult =
  | boolean
  | { ok: true; writeGeneration?: number }
  | { ok: false; reason?: string; error?: string; writeGeneration?: number };

export type SaveError = { ok: false; reason?: string; error?: string; writeGeneration?: number };

export type CacheBreakdownEntry = { label: string; bytes: number; files: number };

export type CacheStats =
  | { ok: false; error: string }
  | {
      ok: true;
      userDataPath: string;
      dataFileBytes: number;
      legacyBytes: number;
      backupsSelfBytes: number;
      backupsSelfCount: number;
      backupsAllBytes: number;
      attachmentsSelfBytes: number;
      attachmentsSelfCount: number;
      chromiumBytes: number;
      chromiumBreakdown: CacheBreakdownEntry[];
      totalBytes: number;
      totalFiles: number;
    };

export type CacheClearResult =
  | { ok: false; error: string }
  | { ok: true; chromiumBytes: number; chromiumBreakdown: CacheBreakdownEntry[] };

/** One stage of the main-process save path, in milliseconds. */
export type SaveTimingStage = { stage: string; ms: number };

export type SaveTimingSample = {
  label: string;
  at: string;
  totalMs: number;
  stages: SaveTimingStage[];
  meta?: Record<string, unknown>;
};

export type SaveTimingPercentiles = { p50: number; p95: number; max: number };

export type SaveTimingSummary = {
  enabled: boolean;
  sampleCount: number;
  totalMs: SaveTimingPercentiles;
  stages: ({ stage: string } & SaveTimingPercentiles)[];
};

/** One Today focus row shown in the macOS menu bar menu (only while the app is unlocked). */
export type TrayFocusItem = { id: string; title: string; done: boolean };

/**
 * Main -> main renderer: text typed in the quick capture window, to be created as a note or a task.
 * `requestId` is new for every attempt; `captureId` is the same on every retry of one text, so a retry
 * after an unconfirmed attempt is answered without creating it twice.
 */
export type QuickCaptureCreateRequest = { requestId: string; captureId: string; mode: 'note' | 'task'; text: string };

/** Main renderer -> main: outcome of a {@link QuickCaptureCreateRequest}. */
export type QuickCaptureResult = { requestId: string; ok: boolean; error?: string };

/** Text run of a sticky note's display model (src/features/stickies/stickyDisplayModel.ts). */
export type StickyModelRun = { text: string; bold?: true; italic?: true; code?: true; strike?: true };

/** Read-only content a desktop sticky note draws; main checks it again before a sticky window gets it. */
export type StickyModel = {
  title: string;
  blocks: Array<{
    type: 'heading' | 'paragraph' | 'bullet' | 'ordered' | 'task';
    runs: StickyModelRun[];
    level?: number;
    depth?: number;
    checked?: boolean;
    taskIndex?: number;
  }>;
  truncated: boolean;
};

/** Main renderer -> main (`stickies:content`): a pinned note's display model at a revision. */
export type StickyContentPush = { noteId: string; model: StickyModel; revision: string };

/** Main -> main renderer (`stickies:request-content`): send these pinned notes' content now. */
export type StickyContentRequest = { noteIds: string[] };

/** Main -> main renderer (`stickies:toggle-task`): a task box ticked on a sticky note. */
export type StickyToggleTaskRequest = {
  requestId: string;
  noteId: string;
  taskIndex: number;
  checked: boolean;
  baseRevision: string;
};

/** Main renderer -> main (`stickies:toggle-result`). */
export type StickyToggleTaskResult = { requestId: string; ok: boolean; error?: string };

/** `stickies:list` answer; pin / unpin add `ok` (and `error`: 'unsupported' | 'invalid' | 'locked' | 'limit' | 'save-failed'). */
export type StickiesState = { supported: boolean; pinned: string[]; max: number; visible: boolean };
export type StickyPinResult = Partial<StickiesState> & { ok: boolean; error?: string };

export type BackgroundDockMode = 'dockAndMenuBar' | 'menuBarOnly' | 'dockOnly';

/** `background:get` / `background:set` (macOS menu bar + background running; Linux tray). */
export type BackgroundSettings = {
  platform: string;
  supported: boolean;
  trayActive: boolean;
  keepRunningOnClose: boolean;
  launchAtLogin: boolean;
  dockMode: BackgroundDockMode;
  showFocusInMenu: boolean;
  /** macOS, while agent access is on: an assistant's question may open Cadence in the background. */
  openForAgents?: boolean;
  /** macOS: the login item is registered but waits for the user's approval in System Settings. */
  loginItemNeedsApproval?: boolean;
};

export type BackgroundSettingsPatch = Partial<
  Pick<BackgroundSettings, 'keepRunningOnClose' | 'launchAtLogin' | 'dockMode' | 'showFocusInMenu' | 'openForAgents'>
>;

/**
 * `shortcuts:get` entry. `status` matters for global shortcuts: 'unavailable' means macOS refused the
 * registration (another app holds the keys), 'invalid' a binding main would not register.
 */
export type ShortcutStatus = 'registered' | 'off' | 'unavailable' | 'invalid';

export type ShortcutState = {
  id: string;
  accelerator: string;
  enabled: boolean;
  status?: ShortcutStatus;
};

export type ShortcutsState = { platform: string; entries: ShortcutState[] };

/** `shortcuts:set`: `accelerator: null` resets that shortcut to its default. */
export type ShortcutPatch = { id: string; accelerator?: string | null; enabled?: boolean };

export type ShortcutsSetResult = (ShortcutsState & { ok?: true }) | { ok: false; error: string };

/**
 * File mode (phase 3): a .md / .markdown / .txt file opened from Finder, edited in place. Main keeps the
 * path; the renderer only ever holds the opaque `id` and never sends a path.
 */
export type ExternalFileEol = 'lf' | 'crlf' | 'mixed' | 'none';
export type ExternalFileEncoding = 'utf8' | 'utf16le';

export type ExternalFileDoc = {
  id: string;
  /** File name shown in the top bar ("notes.md"). */
  name: string;
  /** Folder label for the top bar (not a path the renderer may send back). */
  dirLabel: string;
  /** Decoded text with line endings normalised to "\n"; main writes the original `eol` / `bom` back. */
  text: string;
  eol: ExternalFileEol;
  bom: boolean;
  encoding: ExternalFileEncoding;
  readOnly: boolean;
  /** Set with `readOnly` (e.g. 'hard-link', 'not-writable', 'immutable', 'mixed-eol', 'not-utf8', 'too-large'). */
  readOnlyReason?: string;
  /** sha256 of the bytes read; sent back as `baseHash` so main refuses to overwrite a file changed on disk. */
  hash: string;
  /**
   * An earlier save of this file was cut short; the copy from before it is kept in Backups until the user
   * discards it (`dismissExternalFileRecovery`). Missing = false (older main).
   */
  interruptedSave?: boolean;
  /** A save in this session also did not finish since: main refuses to discard the copies until a save verifies. */
  damagedSince?: boolean;
};

export type ExternalFileOpenResult = { ok: boolean; file?: ExternalFileDoc; error?: string };

/** `error: 'changed-on-disk'` means nothing was written. */
export type ExternalFileSaveResult = {
  ok: boolean;
  hash?: string;
  error?: string;
  /** After a write, on success and on failure: whether the file's interrupted-save state holds now. */
  interruptedSave?: boolean;
  damagedSince?: boolean;
};

export type ExternalFileConflictChoice = 'reload-from-disk' | 'save-as' | 'disk-text';

export type ExternalFileConflictResult = {
  ok: boolean;
  canceled?: boolean;
  error?: string;
  /** reload-from-disk: the disk version; save-as: the newly written file. */
  file?: ExternalFileDoc;
  /** reload-from-disk: the backup that keeps the editor's text (deleted when the file closes). */
  recoveredBackupId?: string;
  /** disk-text: what the file holds on disk now (normalised like `ExternalFileDoc.text`). */
  diskText?: string;
};

export type ExternalFileImportResult = { ok: boolean; name?: string; ext?: string; text?: string; error?: string };

/** Main → main renderer: before quit / window close, may it go on with files that have unsaved edits? */
export type ExternalFileQuitCheck = {
  requestId: string;
  reason?: 'quit' | 'close';
  /** Cadence is locked: main refuses saves now, so the dialog offers Don't save / Cancel only. */
  locked?: boolean;
};

export type ExternalFileBackupKind = 'original' | 'recovered';

/** Answer to `closeExternalFile`: main forgot the file (and deleted its backups), or why not. */
export type ExternalFileCloseResult = { ok: true } | { ok: false; error: string };

/** Answer to `dismissExternalFileRecovery`: main dropped the copy kept from an interrupted save, or why not. */
export type ExternalFileDismissRecoveryResult = { ok: true } | { ok: false; error: string };

/** Main → main window: an app menu item (File › New Note, View › Go to Planning, …) was chosen. */
export type AppCommandEvent = { id: string };

export type SaveDiagnostics = {
  ok: true;
  enabled: boolean;
  summary: SaveTimingSummary;
  samples: SaveTimingSample[];
};

interface ImportMetaEnv {
  /** "1" when the bundle is built for the PWA (GitHub Pages) target. */
  readonly CADENCE_PWA?: string;
  /** @deprecated Old name retained during the Leeadman → Cadence rename. */
  readonly LEEADMAN_PWA?: string;
  /**
   * Build flavor, controlling which feature surface is exposed at runtime.
   *
   * - `""` (default, public build) — full feature surface; user / policy
   *   picks the active preset.
   * - `"enterprise"` — locked build for shared / company devices. The
   *   renderer treats the workspace as if a `work-strict` policy were in
   *   effect at all times; the in-app preset picker is hidden and the
   *   onboarding welcome tour skips its "where will you use Cadence?"
   *   step. A real policy.json on disk may still selectively re-enable
   *   individual flags (e.g. internal Azure OpenAI), but the baseline
   *   stays locked.
   *
   * Set via `CADENCE_DISTRIBUTION=enterprise` in the build environment
   * (see `package.json` → `build:enterprise`).
   */
  readonly CADENCE_DISTRIBUTION?: '' | 'enterprise';
  /**
   * Test-only. A positive number of milliseconds shortens the break reminder's interval so a browser
   * test can see the card. It is baked in at build time and no shipped build sets it.
   */
  readonly VITE_BREAK_REMINDER_TEST_MS?: string;
  /** Release version stamped into the web (Pages) build, e.g. `2026.12.93`; `''` in every other build. */
  readonly CADENCE_WEB_VERSION?: string;
}

export type AgentAccessClient = {
  id: string;
  kind: string;
  name: string;
  createdAt: string;
  paused: boolean;
  connected: boolean;
  /** Cadence's entry in the agent's own settings; null when the user added it. */
  entry: 'pending' | 'added' | null;
  entryName: string | null;
};
export type AgentAccessStatus = {
  supported: boolean;
  allowed: boolean;
  pinSet: boolean;
  unreadable: boolean;
  noKey: boolean;
  enabled: boolean;
  paused: boolean;
  /** Must equal `AppData.agentAccessStamp`, or agents get nothing. */
  stamp: string | null;
  grants: import('./lib/agentAccess/scope').AgentGrants | null;
  problem: string | null;
  clients: AgentAccessClient[];
  helperMissing: boolean;
  /** Cadence runs from a disk image or a temporary copy. */
  misplaced: boolean;
  command: { name: string; installed: boolean; path: string };
};
export type UnfinishedImport = { id: string; kind: 'zip' | 'folder' | 'snapshot'; name: string; startedAt: string };
/** What "Refresh connection" found; `ok` when an assistant can reach Cadence now. */
export type AgentAccessCheck = {
  ok: boolean;
  result: 'works' | 'paused' | 'off' | 'locked' | 'helper_missing' | 'misplaced' | 'not_listening' | 'no_answer';
  status: AgentAccessStatus;
};

export type AgentAccessResult =
  /** `byHand`: entries the user has to delete from an agent's settings. */
  | { ok: true; status: AgentAccessStatus; clientId?: string; byHand?: { agent: string; where: string; text: string }[] }
  /** `status` comes along when part of the change was made. `reason`: why `addEntry` added nothing. */
  | { ok: false; error: string; needsPin?: boolean; reason?: string; status?: AgentAccessStatus };
export type AgentEntryPlan = {
  ok: true;
  entryName: string;
  otherName: string;
  /** unknown: the settings are not ones Cadence changes. */
  state: 'free' | 'ours' | 'taken' | 'unknown';
  /** With `taken`: another copy of Cadence, or another data folder, made that entry. */
  byCadence?: boolean;
  where: string;
  text: string;
};
export type AgentActivityRow = {
  at: string;
  client: string;
  kind: string;
  action: string;
  outcome: string;
  records: number;
  hidden: number;
  ids: string[];
  /** How often, when more than once. */
  times?: number;
  /** Only on changes; names the line for `undone`. */
  key?: string;
  /** Read it with `parseAgentUndo`. */
  undo?: unknown;
  undone?: boolean;
  /** The task's `updatedAt` before and after the undo. */
  undoneStep?: { from: string; to: string };
};
export type AgentAccessApi = {
  status: () => Promise<AgentAccessStatus>;
  setEnabled: (p: { enabled: boolean; pin?: string }) => Promise<AgentAccessResult>;
  setGrants: (p: { grants: import('./lib/agentAccess/scope').AgentGrants; pin?: string }) => Promise<AgentAccessResult>;
  /** Installed agents, and those Cadence can add itself to. */
  agents: () => Promise<{ found: string[]; automatic: string[] }>;
  connect: (p: { kind: string; pin: string; grants: import('./lib/agentAccess/scope').AgentGrants }) => Promise<AgentAccessResult>;
  plan: (p: { clientId: string; entryName?: string }) => Promise<AgentEntryPlan | { ok: false; error: string }>;
  addEntry: (p: { clientId: string; entryName: string }) => Promise<AgentAccessResult>;
  cancelEntry: () => Promise<unknown>;
  addedByHand: (p: { clientId: string }) => Promise<AgentAccessResult>;
  setup: (p: { clientId: string; entryName?: string }) => Promise<{ ok: true; steps: { label: string; text: string }[] } | { ok: false; error: string }>;
  installCommand: (p: { pin: string }) => Promise<AgentAccessResult>;
  revoke: (p: { clientId: string }) => Promise<AgentAccessResult>;
  resumeClient: (p: { clientId: string }) => Promise<AgentAccessResult>;
  setPaused: (p: { paused: boolean }) => Promise<AgentAccessResult>;
  refreshConnection: () => Promise<AgentAccessCheck>;
  /** Whether an assistant asked while Cadence was locked; nothing about the question. */
  waiting?: () => Promise<{ waiting: boolean }>;
  onWaiting?: (cb: (waiting: boolean) => void) => () => void;
  activity: () => Promise<{ rows: AgentActivityRow[] }>;
  /** Marks a change as taken back. The workspace is changed by this window. */
  undone: (p: { key: string; step?: { from: string; to: string } }) => Promise<{ ok: boolean; error?: string }>;
  /** Keeps what a change replaces, before it is made; only for a change on its way. A note's goes into its version history too. */
  keepWords: (p: { key: string; words: import('./lib/agentAccess/writeCommon').AgentWords }) => Promise<{ ok: boolean; error?: string; reason?: 'history' }>;
  /** What a change replaced, to take it back. */
  undoWords: (p: { key: string }) => Promise<{ ok: true; words: import('./lib/agentAccess/writeCommon').AgentWords } | { ok: false; error: string }>;
  onChanged: (cb: () => void) => () => void;
  onConnectAsked: (cb: (agent: string) => void) => () => void;
  onRestamped: (cb: (p: { from: string[]; to: string }) => void) => () => void;
  onRequest: (cb: (payload: unknown) => void) => () => void;
  answer: (payload: unknown) => void;
};

/**
 * Electron IPC surface. Exposed under both `window.cadence` (canonical, new
 * name) and `window.leeadman` (legacy alias kept during the rename so the
 * renderer doesn't need a full sweep). New renderer code should use
 * `window.cadence`.
 */
interface CadenceApi {
      /** AI agents reading the lists the user opened (macOS). */
      agentAccess?: AgentAccessApi;
      loadData: () => Promise<unknown>;
      loadDataResult?: () => Promise<LoadResult>;
      /**
       * Persist the renderer's snapshot to disk.
       *
       * @param expectedUid Optional defence-in-depth guard. When set, the
       *   main process refuses the write if the active session has flipped
       *   to a different user between the renderer queueing the save and
       *   the IPC actually executing. Critical for the fast logout → login
       *   race; new callers should always pass the user ID they believed
       *   was active when they queued the save.
       */
      saveData: (
        data: unknown,
        expectedUid?: string,
        expectedGeneration?: number,
        /** `<collection>/<id>` of what the user removed; sent only when `data` holds no notes, tasks or items. */
        removedContent?: string[],
      ) => Promise<import('./lib/appDataSave').SaveDataResult>;
      /** Blocks until main process fsync completes (Electron quit/update path). */
      flushPendingSaveSync?: (
        data: unknown,
        expectedUid?: string,
        expectedGeneration?: number,
        removedContent?: string[],
      ) => import('./lib/appDataSave').SaveDataResult;
      onRequestFlush?: (cb: () => void) => () => void;
      /** `saved: false`: something the user wrote is not on disk, so main asks before it quits. */
      notifyFlushDone?: (answer: { saved: boolean }) => void;
      /** Whether this page answers `onRequestFlush`; until it says so, a quit waits for nothing. */
      notifyFlushReady?: (ready: boolean) => void;
      dataListSources?: () => Promise<DataSources>;
      dataPreviewSource?: (payload: { filePath: string }) => Promise<{ ok: boolean; info?: DataFileInfo; error?: string }>;
      dataRestoreFromSource?: (payload: { filePath: string }) => Promise<{
        ok: boolean;
        restoredFrom?: string;
        error?: string;
        reason?: string;
        attachmentsRestored?: number;
        attachmentsFailed?: number;
        historyIncomplete?: boolean;
      }>;
      openUserDataFolder?: () => Promise<{ ok: boolean }>;
      revealInOS?: (payload: { filePath: string }) => Promise<{ ok: boolean; error?: string }>;
      backupMirrorGet?: () => Promise<DailyBackupMirrorStatus>;
      backupMirrorChooseDir?: () => Promise<DailyBackupMirrorStatus>;
      backupMirrorClearDir?: () => Promise<DailyBackupMirrorStatus>;
      backupMirrorRunNow?: (data: unknown) => Promise<DailyBackupMirrorStatus>;
      backupRetentionGet?: () => Promise<BackupRetentionGetResult>;
      backupRetentionSet?: (request: BackupRetentionRequest) => Promise<BackupRetentionSetResult>;
      cacheStats?: () => Promise<CacheStats>;
      clearChromiumCache?: () => Promise<CacheClearResult>;
      saveDiagnosticsGet?: () => Promise<SaveDiagnostics>;
      saveDiagnosticsSetEnabled?: (payload: { enabled: boolean }) => Promise<SaveDiagnostics>;
      saveDiagnosticsClear?: () => Promise<SaveDiagnostics>;
      onSaveError?: (cb: (event: SaveError) => void) => () => void;
      onRemoteUpdated?: (cb: (event: { writeGeneration?: number }) => void) => () => void;
      showNotification: (opts: { title?: string; body?: string }) => Promise<boolean>;
  reminderSyncStatus?: () => Promise<import('./lib/reminderDelivery/types').ReminderSyncStatus>;
  requestReminderPermission?: () => Promise<{ ok: boolean; granted: boolean; error?: string | null }>;
  setReminderBackgroundSettings?: (
    settings: import('./lib/reminderDelivery/types').ReminderBackgroundSettings,
  ) => Promise<{ ok: boolean; error?: string; backgroundMode?: boolean; launchAtLogin?: boolean; hideToTrayOnClose?: boolean }>;
      syncReminders?: (data: unknown) => Promise<{ ok: boolean }>;
      cancelReminderSlots?: (itemId: string) => Promise<{ ok: boolean; error?: string }>;
      onReminderEvent?: (
        cb: (event: { type: string; data?: unknown; slotKey?: string; writeGeneration?: number }) => void,
      ) => () => void;
      onDeepLink?: (cb: (event: { path: string }) => void) => () => void;
      /** Tells main the renderer is showing the lock screen (main only lowers its gate on this). */
      reportLocked?: () => void;
      /** Up to 5 Today focus rows for the menu bar menu; `[]` clears them. */
      setTrayFocusSummary?: (items: TrayFocusItem[]) => void;
      /** Returns the unsubscribe function. */
      onQuickCaptureCreate?: (cb: (request: QuickCaptureCreateRequest) => void) => () => void;
      quickCaptureResult?: (result: QuickCaptureResult) => void;
      /** Whether this account's notes are encrypted (a yes/no only), for the quick capture window's hint. */
      setQuickCaptureNotesEncrypted?: (encrypted: boolean) => void;
      /** The interface language this page was loaded in, so menus and dialogs match it. */
      setUiLanguage?: (language: 'en' | 'tr') => Promise<{ ok: boolean; error?: string }>;
      getBackgroundSettings?: () => Promise<BackgroundSettings>;
      setBackgroundSettings?: (patch: BackgroundSettingsPatch) => Promise<BackgroundSettings & { ok: boolean }>;
      /** Effective shortcut bindings and, for global ones, whether macOS accepted them. */
      getShortcuts?: () => Promise<ShortcutsState>;
      setShortcut?: (patch: ShortcutPatch) => Promise<ShortcutsSetResult>;
      resetShortcuts?: () => Promise<ShortcutsState>;
      /** Desktop sticky notes (macOS): note ids pinned to the desktop (machine prefs, not the workspace). */
      stickiesList?: () => Promise<StickiesState>;
      /** Pins a note as a sticky; main refuses a ninth (`error: 'limit'`). Never called for a locked note. */
      stickiesPin?: (payload: { noteId: string }) => Promise<StickyPinResult>;
      /** Closes a note's sticky and forgets its place. The note is not touched. */
      stickiesUnpin?: (payload: { noteId: string }) => Promise<StickyPinResult>;
      /** A pinned note's display model; sent only while the app is unlocked and the workspace loaded. */
      stickiesContent?: (payload: StickyContentPush) => void;
      /** A pinned note was deleted, archived or locked: close its sticky and forget it. */
      stickiesDeleted?: (payload: { noteId: string }) => void;
      /** Returns the unsubscribe function. */
      onStickiesRequestContent?: (cb: (request: StickyContentRequest) => void) => () => void;
      /** Returns the unsubscribe function. Answer every request with `stickiesToggleResult`. */
      onStickiesToggleTask?: (cb: (request: StickyToggleTaskRequest) => void) => () => void;
      stickiesToggleResult?: (result: StickyToggleTaskResult) => void;
      /** Returns the unsubscribe function. */
      onAppCommand?: (cb: (event: AppCommandEvent) => void) => () => void;
      /** File mode: read the file main registered under `id` (from Finder, argv or the Open dialog). */
      openExternalFile?: (payload: { id: string }) => Promise<ExternalFileOpenResult>;
      /** File mode: write `text` (backup first, refused when the file changed since `baseHash`). */
      saveExternalFile?: (payload: { id: string; text: string; baseHash: string }) => Promise<ExternalFileSaveResult>;
      /** File mode: answer to "this file changed on disk". `text` is the editor's text (kept as a backup). */
      externalFileConflictChoice?: (payload: {
        id: string;
        choice: ExternalFileConflictChoice;
        text?: string;
      }) => Promise<ExternalFileConflictResult>;
      /** File mode: the file's text for "Import as note" (the file is not touched). */
      importExternalFile?: (payload: { id: string }) => Promise<ExternalFileImportResult>;
      showExternalFileInFolder?: (payload: { id: string }) => Promise<{ ok: boolean; error?: string }>;
      /** File mode: the file's session ended (page left, nothing unsaved); main forgets it and deletes its backups. */
      closeExternalFile?: (payload: { id: string }) => Promise<ExternalFileCloseResult>;
      /** File mode: "Discard recovery copy" after an interrupted save (IPC `externalFile:dismissRecovery`). */
      dismissExternalFileRecovery?: (payload: { id: string }) => Promise<ExternalFileDismissRecoveryResult>;
      /** Returns the unsubscribe function. Main registered a file under `id`; open it in File mode. */
      onExternalFileOpened?: (cb: (event: { id: string; name?: string; dirLabel?: string }) => void) => () => void;
      /** Native Open dialog in main (main picks the path). */
      openExternalFileDialog?: () => Promise<{ ok: boolean; id?: string; name?: string; dirLabel?: string; canceled?: boolean; error?: string }>;
      /** Files opened this session, newest first (main memory only). */
      externalFileRecent?: () => Promise<{ ok: boolean; files?: Array<{ id: string; name: string; dirLabel: string }> }>;
      /** File mode: backups main took (createdAt in ms; original = the file before a save, recovered = editor text). */
      listExternalFileBackups?: (payload: {
        id: string;
      }) => Promise<{ ok: boolean; backups?: Array<{ backupId: string; createdAt: number; kind: string }>; error?: string }>;
      readExternalFileBackup?: (payload: {
        id: string;
        backupId: string;
      }) => Promise<{ ok: boolean; backupId?: string; createdAt?: number; kind?: string; text?: string; error?: string }>;
      /** File mode: write one backup's bytes to a new file chosen in main's save dialog. */
      saveExternalFileBackupAs?: (payload: {
        id: string;
        backupId: string;
      }) => Promise<{ ok: boolean; name?: string; canceled?: boolean; error?: string }>;
      /** Yes/no only: whether any File mode editor holds unsaved text (main asks before quit only on yes). */
      externalFileDirtyState?: (dirty: boolean) => void;
      /** Returns the unsubscribe function. Answer every check with `externalFileQuitAnswer`. */
      onExternalFileQuitCheck?: (cb: (request: ExternalFileQuitCheck) => void) => () => void;
      /** Returns the unsubscribe function. Main stopped waiting for the check `requestId` (not shown in time). */
      onExternalFileQuitCancelled?: (cb: (event: { requestId: string }) => void) => () => void;
      /** The check `requestId` is on screen: main then waits for the user's answer with no time limit. */
      externalFileQuitShown?: (event: { requestId: string }) => void;
      externalFileQuitAnswer?: (answer: { requestId: string; proceed: boolean }) => void;
      userDataPath: () => Promise<string>;
      attachmentWrite?: (payload: {
        attachmentId: string;
        dataBase64: string;
        mimeType?: string;
        userId?: string;
      }) => Promise<{ ok: boolean; error?: string }>;
      attachmentRead?: (payload: {
        attachmentId: string;
      }) => Promise<{ ok: boolean; dataBase64?: string; mimeType?: string; error?: string }>;
      attachmentImportPortable?: (payload: {
        attachmentId: string;
        dataBase64: string;
        encrypted?: boolean;
      }) => Promise<{ ok: boolean; error?: string }>;
      attachmentGc?: () => Promise<{ ok: boolean; pruned?: number; error?: string }>;
      /** Removing the unencrypted image copies older versions left in IndexedDB (electron/plainImageCopies.cjs). */
      plainImageCopiesSort?: (payload: {
        userId: string;
        ids: string[];
      }) => Promise<{ ok: boolean; reason?: string; check?: string[]; expired?: string[] }>;
      plainImageCopySettle?: (payload: {
        userId: string;
        attachmentId: string;
        bytes: Uint8Array;
      }) => Promise<{ removable: boolean; reason: string }>;
      /** Files attached to notes (electron/fileAttachments.cjs). */
      attachedFileWrite?: (payload: { attachmentId: string; bytes: Uint8Array }) => Promise<{ ok: boolean; error?: string }>;
      attachedFileStatus?: (payload: {
        attachmentId: string;
        name: string;
      }) => Promise<{ ok: boolean; onDevice?: boolean; openable?: boolean }>;
      attachedFileOpen?: (payload: { attachmentId: string; name: string }) => Promise<{ ok: boolean; error?: string }>;
      attachedFileSave?: (payload: {
        attachmentId: string;
        name: string;
      }) => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>;
      noteHistoryList?: (payload: {
        noteId: string;
      }) => Promise<{ ok: boolean; revisions?: import('./lib/noteRevision/types').NoteRevisionMeta[]; error?: string }>;
      noteHistoryRead?: (payload: {
        noteId: string;
        revisionId: string;
      }) => Promise<{ ok: boolean; revision?: import('./lib/noteRevision/types').NoteRevisionPayload; error?: string }>;
      noteHistoryAppend?: (
        payload: import('./lib/noteRevision/types').NoteRevisionWriteInput,
      ) => Promise<{ ok: boolean; revisionId?: string; pruned?: number; error?: string }>;
      noteHistoryPurge?: (payload: {
        noteId: string;
      }) => Promise<{ ok: boolean; purged?: boolean; error?: string }>;
      exportDataBundle?: (
        data: unknown,
      ) => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string; attachmentsSkipped?: number }>;
      backupArchiveExport?: (data: unknown) => Promise<BackupArchiveExportResult>;
      backupArchiveOpen?: () => Promise<BackupArchiveOpenResult>;
      backupArchiveApply?: (payload: {
        token: string;
        workspace: unknown;
        mode: 'merge' | 'replace';
        expectedGeneration?: number;
      }) => Promise<BackupArchiveApplyResult>;
      /** Imports that were cut off: the notes are in, some images, files or history may not be. */
      backupImportUnfinished?: () => Promise<{ imports: UnfinishedImport[] }>;
      /** `reason: 'file'`: ask again with `choose`, which lets the user point to the backup. */
      backupImportFinish?: (payload: { id: string; choose?: boolean }) => Promise<
        import('./lib/backupOutcome').RestoreCounts & { ok: boolean; canceled?: boolean; reason?: 'file' | 'gone'; error?: string }
      >;
      backupImportForget?: (payload: { id: string }) => Promise<{ ok: boolean }>;
      saveToolFile?: (payload: {
        suggestedName: string;
        defaultExt: string;
        extensions: string[];
        variants: Record<string, string>;
      }) => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>;
      openNoteFile?: () => Promise<{
        ok: boolean;
        name?: string;
        ext?: string;
        text?: string;
        canceled?: boolean;
        error?: string;
      }>;
      importDataBundle?: () => Promise<{
        ok: boolean;
        importedFrom?: string;
        canceled?: boolean;
        error?: string;
        attachmentsRestored?: number;
        attachmentsSkipped?: number;
        historyIncomplete?: boolean;
      }>;
      importWorkspace?: (
        payload: unknown,
      ) => Promise<{
        ok: boolean;
        writeGeneration?: number;
        error?: string;
        reason?: string;
        attachmentsRestored?: number;
      }>;
      getAppVersion: () => Promise<string>;
      checkForUpdates: () => Promise<{ ok: boolean; reason?: string; error?: string }>;
      /** Whether betas are offered too; `stagedBeta` is a beta macOS already holds and installs on quit. */
      getBetaChoice?: () => Promise<BetaChoiceState>;
      setBetaChoice?: (wantsBetas: boolean) => Promise<BetaChoiceState>;
      /** "What's new": the running version and the newest one this device has seen (null: updated from before the mark). */
      getWhatsNew?: () => Promise<{ ok: true; version: string; seen: string | null } | { ok: false; version?: string; error?: string }>;
      /** Marks the running version's notes as seen; never lowers the mark. `ok: false`: not stored. */
      markWhatsNewSeen?: () => Promise<{ ok: true; seen: string } | { ok: false; error?: string }>;
      /** Same request as `aiGatewayChat`, but the reply is delivered in pieces to `onChunk`. */
      aiGatewayStream?: (
        req: {
          requestId: string;
          baseUrl: string;
          path: string;
          headers: Record<string, string>;
          body: string;
          dataClass?: 'content' | 'people';
          connectionKind?: 'hosted' | 'gateway';
        },
        onChunk: (piece: string) => void,
      ) => Promise<{ ok: true; status: number; text: string } | { ok: false; error: string; aborted?: boolean }>;
      /**
       * Custom-gateway AI request, performed by the main process (no CSP/CORS).
       * Resolves with the raw HTTP status and body text, or `ok: false` for
       * policy blocks, invalid URLs, network failures, timeouts and aborts.
       */
      aiGatewayChat?: (req: {
        requestId: string;
        baseUrl: string;
        /** Path appended to `baseUrl`, e.g. `/chat/completions`. */
        path: string;
        /** Complete request headers, including authentication. */
        headers: Record<string, string>;
        body: string;
        /** `people` additionally requires the `aiPeople` policy flag in the main process. */
        dataClass?: 'content' | 'people';
        /** `hosted` additionally requires the `aiHostedProviders` policy flag in the main process. */
        connectionKind?: 'hosted' | 'gateway';
      }) => Promise<
        | { ok: true; status: number; text: string }
        | { ok: false; error: string; aborted?: boolean; reason?: string }
      >;
      aiGatewayAbort?: (requestId: string) => Promise<boolean>;
      installUpdate: () => Promise<{ ok: boolean; reason?: string; error?: string }>;
      onUpdaterEvent: (cb: (event: UpdaterEvent) => void) => () => void;
      authStatus: () => Promise<{
        enabled: boolean;
        /** The saved PIN cannot be read: only the account password gets past the lock screen. */
        needsAccountPassword?: boolean;
        /** The PIN file is gone or no longer matches the PIN that applies (an older version, or something else, changed it). */
        pinFileChanged?: boolean;
      }>;
      authSetPin: (payload: { pin: string; currentPin?: string; accountPassword?: string }) => Promise<{ ok: boolean; error?: string; lockedOut?: boolean }>;
      authVerify: (payload: { pin: string }) => Promise<{ ok: boolean; lockedOut?: boolean; retryAfterMs?: number; needsAccountPassword?: boolean; error?: string }>;
      authClear: (payload: { pin: string }) => Promise<{ ok: boolean; error?: string; lockedOut?: boolean }>;
      authResetWithAccountPassword: (payload: { password: string }) => Promise<{ ok: boolean; error?: string; lockedOut?: boolean }>;
      accountSession: () => Promise<{
        user: AccountUser | null;
        /**
         * Set when the on-disk session is for an encrypted account but the
         * in-memory data key was lost across the process restart. The
         * renderer should route the user to the Login screen (so the password
         * can be re-derived) instead of pretending the resume succeeded —
         * see `account:session` in `electron/main.cjs` for the rationale.
         */
        requiresAuth?: boolean;
        email?: string;
        displayName?: string;
        /** The accounts file is there but could not be read just now. Nobody was signed out. */
        accountsUnreadable?: boolean;
      }>;
      accountRegister: (payload: {
        email: string;
        password: string;
        displayName?: string;
        migrateLegacy?: boolean;
      }) => Promise<{ ok: boolean; user?: AccountUser; error?: string; warn?: string; recoveryCodes?: string[] }>;
      accountLogin: (payload: { email: string; password: string }) => Promise<{ ok: boolean; user?: AccountUser; error?: string }>;
      accountLogout: () => Promise<{ ok: boolean }>;
      accountHasLegacyData: () => Promise<{ has: boolean }>;
      accountChangePassword: (payload: {
        oldPassword: string;
        newPassword: string;
      }) => Promise<{ ok: boolean; error?: string }>;
      accountVerifyPassword: (payload: { password: string }) => Promise<{ ok: boolean; error?: string }>;
      accountRecoverWithCodes: (payload: {
        email: string;
        codes: string[];
        newPassword: string;
      }) => Promise<{ ok: boolean; user?: AccountUser; error?: string; needsRecoverySetup?: boolean }>;
      accountSetupRecovery: (payload: {
        password: string;
      }) => Promise<{ ok: boolean; recoveryCodes?: string[]; error?: string }>;
      accountConfirmRecoverySetup: () => Promise<{
        ok: boolean;
        error?: string;
        keptOnThisMac?: boolean;
        /** The user asked to keep the codes on this Mac and that could not be written. */
        keepFailed?: boolean;
        /** The password changed after these codes were made; they were not saved and open nothing. */
        outdated?: boolean;
      }>;
      accountGetRecoveryStatus: () => Promise<{
        signedIn?: boolean;
        configured: boolean;
        configuredAt?: string;
        /** This Mac can keep the codes behind Touch ID or its password (electron/codeSafe). */
        canKeep?: boolean;
        keptOnThisMac?: boolean;
      }>;
      accountRecoverWithKeptCodes?: (payload: {
        email: string;
        newPassword: string;
      }) => Promise<{ ok: boolean; user?: AccountUser; error?: string; needsRecoverySetup?: boolean }>;
      accountHasKeptCodes?: () => Promise<{ kept: boolean }>;
      accountKeepCodes?: (payload: { codes: string[] }) => Promise<{ ok: boolean; error?: string }>;
      accountForgetKeptCodes?: () => Promise<{ ok: boolean; error?: string }>;
      accountRecoveryCodesSaved?: () => Promise<{ ok: boolean }>;
      /** Images, files and versions an earlier password left closed and could still open; null when there are none. */
      accountEarlierPassword?: () => Promise<{
        closed: { images: number; files: number; versions: number; codes: boolean } | null;
      }>;
      accountOpenWithEarlierPassword?: (payload: { password: string } | { codes: string[] }) => Promise<{
        ok: boolean;
        error?: string;
        opened?: { images: number; files: number; versions: number };
        left?: { images: number; files: number; versions: number };
        failed?: number;
        /** Another earlier password could open the rest. */
        more?: boolean;
      }>;
      accountWayBack?: () => Promise<{
        ok: boolean;
        atRisk?: boolean;
        codes?: 'saved' | 'unconfirmed' | 'none';
        lastCopyAt?: string | null;
      }>;
      /**
       * Inspect the per-user "stay signed in" preference and whether the
       * OS keychain on this machine can actually back it. The renderer
       * uses this to render the Settings toggle in the correct initial
       * state and to surface a hint when the platform cannot persist a
       * session key (Linux without libsecret).
       *
       * `signedIn=false` when there is no active account session — the
       * caller should treat this as "no preference yet".
       */
      accountGetRememberMe: () => Promise<{
        available: boolean;
        enabled: boolean;
        signedIn: boolean;
      }>;
      /**
       * Flip the per-user "stay signed in" preference. Enabling requires
       * an active session because we persist the current in-memory data
       * key into the OS keychain at the same time; if that step fails
       * the flag is NOT set so the user's expectations stay accurate.
       */
      accountSetRememberMe: (payload: { value: boolean }) => Promise<{
        ok: boolean;
        available: boolean;
        enabled?: boolean;
        error?: string;
      }>;
      /**
       * Reads the enterprise / shared-device policy file from disk (5-layer
       * search; see `loadPolicy` in `electron/main.cjs`). Returns `null`
       * when no valid policy is found, in which case the renderer falls
       * back to the user's onboarding preset or the personal default.
       *
       * The shape matches `parsePolicy()` in `src/lib/features.tsx` — both
       * sides validate independently so a malformed file can never lock the
       * user out of their workspace.
       */
      /**
       * Frame facts for the hidden macOS title bar. Absent in a browser and in builds that predate it,
       * so every reader treats `undefined` as "native frame".
       */
      windowChrome?: {
        /** Node's `process.platform` of the preload. */
        platform: string;
        isFullScreen: () => Promise<boolean>;
        /** Returns the unsubscribe function. */
        onFullScreenChange: (cb: (isFullScreen: boolean) => void) => () => void;
      };
      policyGet: () => Promise<{
        path: string;
        managedBy?: string;
        preset?: 'personal' | 'work-standard' | 'work-strict';
        features?: {
          sync?: { lan?: boolean; cloud?: boolean };
          ai?: boolean;
          dataExport?: boolean;
          updateCheck?: boolean;
        };
      } | null>;
}

declare global {
  interface Window {
    cadence?: CadenceApi;
    /** @deprecated Old name; prefer `window.cadence`. Same object underneath. */
    leeadman?: CadenceApi;
  }
}
