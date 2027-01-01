import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useAccount } from './AccountContext';
import { STORAGE_PREFIX } from '../lib/appBranding';
import {
  isPersistBlockedError,
  PersistBlockedError,
  PersistWriteError,
  registerFlushPendingSave,
  registerWorkspaceSeal,
  runBeforeFlushHooks,
  runBeforeFlushHooksReporting,
  SignOutSealError,
  trackUserOperation,
  unregisterFlushPendingSave,
  userOperationsInFlight,
  whenUserOperationsIdle,
} from '../lib/pendingSaveFlush';
import { revokeAttachmentBlobUrls } from '../lib/richTextAttachmentStore';
import { planSaveTimer, type SaveKind } from '../lib/saveTiming';
import { isReminderSlotNotified, reminderNotifyKey } from '../lib/reminderNotify';
import { advanceReminderOnce } from '../lib/reminderRecurrence';
import { supportsPwaOsSchedule } from '../lib/reminderDelivery/capabilities';
import { collectFutureReminderSlots } from '../lib/reminderDelivery/collectReminderSlots';
import { collectPwaDeliveredSlotKeys } from '../lib/reminderDelivery/pwaReminderCatchUp';
import { cancelPendingReminderSlots } from '../lib/reminderDelivery/cancelReminderSlots';
import { mergeReminderEventIntoAppData } from '../lib/reminderDelivery/mergeReminderEvent';
import { createAppDataSelectionMemo } from './appDataSelectionMemo';
import { postReminderSyncToServiceWorker } from '../lib/reminderDelivery/pwaReminderSync';
import { uuid } from '../lib/uuid';
import { structuredTabNoteFields } from '../lib/structuredTabNote';
import {
  addItem as addItemFn,
  addNote as addNoteFn,
  addNoteGroup as addNoteGroupFn,
  moveNoteGroup as moveNoteGroupFn,
  addPerson as addPersonFn,
  addTeam as addTeamFn,
  addTodoGroup as addTodoGroupFn,
  addTodoItem as addTodoItemFn,
  linkNoteTodo as linkNoteTodoFn,
  unlinkNoteTodo as unlinkNoteTodoFn,
  clearCompletedInGroup as clearCompletedInGroupFn,
  markAllCompleteInGroup as markAllCompleteInGroupFn,
  moveTodoGroup as moveTodoGroupFn,
  patchNote as patchNoteFn,
  patchUtilityDocument as patchUtilityDocumentFn,
  patchUtilityStructuredText as patchUtilityStructuredTextFn,
  addStructuredTab as addStructuredTabFn,
  closeStructuredTab as closeStructuredTabFn,
  renameStructuredTab as renameStructuredTabFn,
  setActiveStructuredTab as setActiveStructuredTabFn,
  patchStructuredTab as patchStructuredTabFn,
  addDocumentTab as addDocumentTabFn,
  addDocumentTabWithContent as addDocumentTabWithContentFn,
  addStructuredTabWithContent as addStructuredTabWithContentFn,
  createNoteWithContent as createNoteWithContentFn,
  closeDocumentTab as closeDocumentTabFn,
  renameDocumentTab as renameDocumentTabFn,
  setActiveDocumentTab as setActiveDocumentTabFn,
  patchDocumentTab as patchDocumentTabFn,
  moveDocumentTabToNote as moveDocumentTabToNoteFn,
  moveStructuredTabToNote as moveStructuredTabToNoteFn,
  upsertUtilityErdDocument as upsertUtilityErdDocumentFn,
  renameUtilityErdDocument as renameUtilityErdDocumentFn,
  removeUtilityErdDocument as removeUtilityErdDocumentFn,
  upsertUtilitySketchDocument as upsertUtilitySketchDocumentFn,
  renameUtilitySketchDocument as renameUtilitySketchDocumentFn,
  removeUtilitySketchDocument as removeUtilitySketchDocumentFn,
  setDocumentTabArchived as setDocumentTabArchivedFn,
  setStructuredTabArchived as setStructuredTabArchivedFn,
  setUtilityErdDocumentArchived as setUtilityErdDocumentArchivedFn,
  setUtilitySketchDocumentArchived as setUtilitySketchDocumentArchivedFn,
  setItemArchived as setItemArchivedFn,
  removeNote as removeNoteFn,
  removeNoteGroup as removeNoteGroupFn,
  reorderTodoGroup as reorderTodoGroupFn,
  reorderTodoItem as reorderTodoItemFn,
  setTodoStatus as setTodoStatusFn,
  updateTodoGroupPriority as updateTodoGroupPriorityFn,
  removeItem as removeItemFn,
  removePerson as removePersonFn,
  removeTeam as removeTeamFn,
  removeTodoGroup as removeTodoGroupFn,
  removeTodoItem as removeTodoItemFn,
  addSubTodoItem as addSubTodoItemFn,
  removeTodoItems as removeTodoItemsFn,
  restoreTodoItems as restoreTodoItemsFn,
  restoreTodoPlaces as restoreTodoPlacesFn,
  todoPlaces,
  type TodoPlace,
  setTodoParent as setTodoParentFn,
  setTodoStatusWithSubtasks as setTodoStatusWithSubtasksFn,
  updateTodoWithSubtasks as updateTodoWithSubtasksFn,
  type RemovedTodos,
  replaceNote as replaceNoteFn,
  setLastTeamId as setLastTeamIdFn,
  setNotesLock as setNotesLockFn,
  toggleFavoriteTeam as toggleFavoriteTeamFn,
  toggleItemDone as toggleItemDoneFn,
  toggleTodoItem as toggleTodoItemFn,
  updateItem as updateItemFn,
  updatePerson as updatePersonFn,
  updateTeam as updateTeamFn,
  updateTodoGroup as updateTodoGroupFn,
  updateNoteGroup as updateNoteGroupFn,
  updateAISettings as updateAISettingsFn,
  upsertAIConnection as upsertAIConnectionFn,
  patchAIConnection as patchAIConnectionFn,
  removeAIConnection as removeAIConnectionFn,
  setAIRoute as setAIRouteFn,
  type AISettingsPatch,
  updateUserProfile as updateUserProfileFn,
} from '../core/actions';
import type {
  AIConnection,
  AppData,
  DataShape,
  Item,
  ItemKind,
  Note,
  NoteGroup,
  NotesLock,
  Person,
  Priority,
  Team,
  TodoGroup,
  TodoItem,
  TodoStatus,
  UserProfile,
  UtilityDocument,
  UtilityDocumentTab,
  UtilityStructuredText,
  UtilityStructuredTab,
} from '../core/model';
import type { ErdDocument } from '../lib/erd/erdModel';
import { isUnsupportedDataVersionError, normalizeData, appDataToPersistJson, compactAppDataForPersist, shapeOfData } from '../core/model';
import {
  removedContentForSave,
  shouldBlockPersistOnSuspiciousShrink,
  trackRemovedContent,
} from '../lib/dataIntegrity';
import { parseSaveDataResult } from '../lib/appDataSave';
import { prepareForRemoteApply } from '../lib/syncApplyGuard';
import { createPersistQueue, type PersistResult } from '../lib/persistQueue';
import {
  createAppDataSnapshotStore,
  createPersistStatusStore,
  type AppDataSnapshotStore,
  type DataLossSuspicion,
  type PersistError,
  type PersistStatusStore,
} from './appDataStore';
import { t } from '../lib/i18n';

export type { DataLossSuspicion, PersistError } from './appDataStore';

/** A move of tasks under a parent or out of one, by where they were and where they are now. */
export type TodoMove = { before: TodoPlace[]; after: TodoPlace[] };

type Api = {
  data: AppData;
  ready: boolean;
  /** False when refused (the workspace is sealed for a sign-out); nothing changed then. */
  replaceAll: (next: AppData) => boolean;
  /**
   * Re-fetch data from the underlying store (Electron file or localStorage)
   * without going through the in-memory state machine. Used by the Backups &
   * Recovery flow to refresh the UI after a restore.
   */
  reload: (opts?: SyncFromDiskOptions) => Promise<void>;
  /**
   * Replace the entire workspace from an import (JSON file or similar).
   * Waits for in-flight saves to finish, commits via the main process on
   * desktop (bypassing write-generation conflicts), then reloads from disk.
   */
  importWorkspace: (next: AppData) => Promise<
    { ok: true; attachmentsRestored?: number } | { ok: false; error: string }
  >;
  /**
   * Re-read the workspace from disk after the main process wrote it (folder
   * import, restore). Discards pending debounced edits and clears save errors.
   */
  syncFromDisk: (opts?: SyncFromDiskOptions) => Promise<void>;
  /** Adopt the write generation now on disk (after the main process committed the workspace itself, e.g. a password change) without reloading the data. */
  refreshWriteGeneration: () => Promise<void>;
  /** Returns false when persist is blocked (mutation is not applied). */
  /**
   * `kind` picks the write cadence: `structural` (default) lands on disk within
   * ~300 ms; `typing` is batched into one write every 30 s (flushes still drain it).
   */
  update: (fn: (d: AppData) => AppData, kind?: SaveKind) => boolean;
  /**
   * Most recent unrecoverable save failure (or null). Subscribe to this from
   * a Layout-level banner so users see save issues anywhere in the app, not
   * just on Settings.
   */
  lastSaveError: PersistError | null;
  /** Wall-clock timestamp (ms since epoch) of the last successful disk save. */
  lastSavedAt: number | null;
  /** True while a save is currently in flight. */
  saving: boolean;
  /** True while edits are waiting for the next scheduled write. */
  hasPendingSave: boolean;
  clearSaveError: () => void;
  /**
   * If the file loaded at boot is meaningfully smaller than the
   * last-known-good fingerprint we persisted at the end of the previous
   * session, this becomes non-null and the Layout-level
   * DataIntegrityBanner renders. The user can dismiss (= accept the
   * current state as the new normal) or click through to Backups &
   * Recovery to restore.
   */
  dataLossSuspicion: DataLossSuspicion | null;
  /** Dismiss the suspicion (also clears the localStorage marker). */
  dismissDataLossSuspicion: () => void;
  /** Coarse shape of the current in-memory data; used by the banner + diagnostics UI. */
  currentShape: DataShape;
  /**
   * Force an immediate flush of the debounced save buffer. Returns when the
   * write has been acknowledged (or rejected). Used by destructive flows
   * (logout, password change) that must not lose unsaved typing.
   */
  flushPendingSave: () => Promise<void>;
  /**
   * Like `flushPendingSave`, but writes only when an edit is waiting. For
   * moments that should land typing on disk without a redundant save (note
   * switch, window blur).
   */
  flushIfPending: () => Promise<void>;
  /**
   * Synchronously read the freshest in-memory workspace snapshot (the same
   * source of truth that `update` writes to). Unlike the `data` field this is
   * not captured by a render closure, so flows that `await runBeforeFlushHooks()`
   * / `flushPendingSave()` and then need the post-flush state (e.g. additive
   * merge-import) can read the committed editor buffers instead of stale data.
   */
  getLatestSnapshot: () => AppData;
  /**
   * True while writes are refused (the workspace could not be loaded, or a write
   * conflicted). What is in memory then is not necessarily what is on disk, so
   * flows that would copy it elsewhere (sync) must not act on it.
   */
  isPersistBlocked: () => boolean;
  /**
   * True when the workspace could not be opened (unsupported version, wrong or missing key, damaged or
   * unreadable file) and what is in memory is an empty scaffold, not the user's data. Anything that
   * would write the in-memory workspace out as a backup or export must refuse while this is true.
   * Cleared by a successful reload, restore or import.
   */
  isWorkspaceUnreadable: () => boolean;
  rememberTeam: (teamId: string) => void;
  /** Ties the workspace to the current agent access settings (`AppData.agentAccessStamp`). */
  setAgentAccessStamp: (stamp: string) => void;
  addTeam: (name: string) => void;
  updateTeam: (teamId: string, patch: Partial<Pick<Team, 'name' | 'status'>>) => boolean;
  removeTeam: (teamId: string) => void;
  addPerson: (teamId: string, name: string, title?: string) => void;
  updatePerson: (
    id: string,
    patch: Partial<
      Pick<
        Person,
        | 'name'
        | 'title'
        | 'scratchpad'
        | 'scratchpadFormat'
        | 'scratchpadPlainText'
        | 'agenda'
        | 'agendaFormat'
        | 'agendaPlainText'
      >
    >,
  ) => void;
  removePerson: (id: string) => void;
  updateUserProfile: (
    patch: Partial<Pick<UserProfile, 'displayName' | 'jobTitle' | 'department' | 'phone' | 'bio' | 'avatarDataUrl'>>,
  ) => void;
  toggleFavoriteTeam: (teamId: string) => void;
  updateAISettings: (patch: AISettingsPatch) => void;
  /** Connection edits scoped to one id and applied to the latest data (see core/actions). */
  upsertAIConnection: (connection: AIConnection) => void;
  patchAIConnection: (id: string, patch: Parameters<typeof patchAIConnectionFn>[2]) => void;
  removeAIConnection: (id: string) => void;
  setAIRoute: (key: 'content' | 'people', id: string) => void;
  addItem: (
    personId: string,
    kind: ItemKind,
    fields?: Partial<
      Pick<
        Item,
        | 'title'
        | 'body'
        | 'bodyFormat'
        | 'bodyPlainText'
        | 'dueAt'
        | 'startAt'
        | 'remindAt'
        | 'remindRepeat'
        | 'url'
        | 'category'
        | 'goalStatus'
        | 'feedbackKind'
      >
    >,
  ) => boolean;
  updateItem: (
    id: string,
    patch: Partial<
      Pick<
        Item,
        | 'title'
        | 'body'
        | 'bodyFormat'
        | 'bodyPlainText'
        | 'dueAt'
        | 'startAt'
        | 'remindAt'
        | 'remindRepeat'
        | 'url'
        | 'done'
        | 'category'
        | 'goalStatus'
        | 'feedbackKind'
      >
    >,
  ) => boolean;
  toggleItemDone: (id: string) => void;
  removeItem: (id: string) => void;
  addTodoGroup: (name: string) => string;
  updateTodoGroup: (
    groupId: string,
    patch: Partial<Pick<TodoGroup, 'name' | 'sortOrder' | 'pinned' | 'archived'>>,
  ) => boolean;
  moveTodoGroup: (groupId: string, direction: 'up' | 'down') => void;
  reorderTodoGroup: (groupId: string, beforeGroupId: string | null) => void;
  clearCompletedInGroup: (groupId: string, asked?: readonly string[]) => void;
  markAllCompleteInGroup: (groupId: string) => void;
  removeTodoGroup: (groupId: string) => void;
  addTodoItem: (
    groupId: string,
    title: string,
    extras?: {
      priority?: Priority;
      dueAt?: string;
      body?: string;
      bodyFormat?: 'markdown' | 'prosemirror';
      bodyPlainText?: string;
      sourceNoteId?: string;
      quickCaptureId?: string;
      /** Chosen by a caller that has to name the task before it exists. */
      id?: string;
    },
  ) => boolean;
  updateTodoItem: (
    id: string,
    patch: Partial<
      Pick<
        TodoItem,
        | 'title'
        | 'body'
        | 'groupId'
        | 'dueAt'
        | 'done'
        | 'status'
        | 'remindAt'
        | 'remindRepeat'
        | 'planInHub'
        | 'planImportant'
        | 'planUrgent'
        | 'planFocusToday'
        | 'planOrder'
        | 'archived'
      >
    > & {
      /** Left out keeps the priority; `''` clears it. */
      priority?: Priority | '';
    },
  ) => boolean;
  reorderTodoItem: (itemId: string, targetGroupId: string, beforeItemId: string | null) => boolean;
  updateTodoGroupPriority: (groupId: string, priority: Priority | undefined) => void;
  toggleTodoItem: (id: string) => void;
  setTodoStatus: (id: string, status: TodoStatus) => void;
  removeTodoItem: (id: string) => void;
  /** Adds a last sub-task and returns its id; null when nothing was added. */
  addSubTodoItem: (
    parentId: string,
    title: string,
    extras?: { priority?: Priority; dueAt?: string; body?: string; bodyFormat?: 'markdown' | 'prosemirror'; bodyPlainText?: string },
  ) => string | null;
  /**
   * Makes tasks sub-tasks of `parentId`, or ordinary ones with null. Those that cannot be are left as they are; a task
   * of another list moves to the parent's. The result names the moved ones and takes the move back with
   * `restoreTodoPlaces`; null when nothing moved.
   */
  setTodoParent: (ids: readonly string[], parentId: string | null) => TodoMove | null;
  restoreTodoPlaces: (move: TodoMove) => boolean;
  /** Also sets the still open sub-tasks. */
  setTodoStatusWithSubtasks: (id: string, status: TodoStatus) => boolean;
  /** Deletes exactly these tasks. The result puts them back with `restoreTodoItems`; null when nothing was deleted. */
  removeTodoItems: (ids: readonly string[]) => RemovedTodos | null;
  restoreTodoItems: (removed: RemovedTodos) => boolean;
  linkNoteTodo: (noteId: string, todoId: string) => void;
  unlinkNoteTodo: (noteId: string, todoId: string) => void;
  addNote: (groupId?: string) => string;
  addNoteGroup: (name: string, parentId?: string) => string;
  moveNoteGroup: (groupId: string, newParentId: string | undefined) => void;
  updateNoteGroup: (
    groupId: string,
    patch: Partial<Pick<NoteGroup, 'name' | 'sortOrder' | 'pinned' | 'archived'>>,
  ) => boolean;
  removeNoteGroup: (groupId: string) => void;
  replaceNote: (note: Note) => void;
  patchNote: (
    id: string,
    patch: Partial<
      Pick<
        Note,
        | 'title'
        | 'body'
        | 'bodyFormat'
        | 'bodyPlainText'
        | 'pinned'
        | 'sortOrder'
        | 'lastOpenedAt'
        | 'archived'
        | 'groupId'
        | 'quickCaptureId'
      >
    >,
    /** `typing` marks editor body saves, which are written on the slow typing cadence. */
    opts?: { typing?: boolean },
  ) => boolean;
  removeNote: (id: string) => void;
  /** False when the change was refused (saving is blocked). */
  setNotesLock: (lock: NotesLock | undefined) => boolean;
  /** Forgotten Notes passphrase, confirmed by the user: deletes every locked note and removes the passphrase. */
  deleteLockedNotesAndLock: () => void;
  patchUtilityDocument: (
    patch: Partial<Pick<UtilityDocument, 'body' | 'bodyFormat' | 'bodyPlainText'>>,
  ) => void;
  patchUtilityStructuredText: (
    patch: Partial<
      Pick<UtilityStructuredText, 'content' | 'diffContentLeft' | 'diffContent' | 'language'>
    >,
  ) => void;
  /** Create a new empty Document tab and activate it; returns its id. */
  addDocumentTab: () => string;
  /** A new active Document tab that already holds content; the id, or null when saving is blocked. */
  addDocumentTabWithContent: (input: { title: string; body: string; bodyFormat?: 'markdown' | 'prosemirror'; bodyPlainText?: string }) => string | null;
  /** A new active JSON / YAML tab that already holds content; the id, or null when saving is blocked. */
  addStructuredTabWithContent: (input: { title: string; content: string; language: 'json' | 'yaml' }) => string | null;
  /** A new note with its title and body; the id, or null when saving is blocked. */
  createNoteWithContent: (input: { title: string; body: string; bodyFormat?: 'markdown' | 'prosemirror'; bodyPlainText?: string; groupId?: string }) => string | null;
  closeDocumentTab: (id: string) => void;
  renameDocumentTab: (id: string, title: string) => void;
  setActiveDocumentTab: (id: string) => void;
  patchDocumentTab: (
    id: string,
    patch: Partial<Pick<UtilityDocumentTab, 'body' | 'bodyFormat' | 'bodyPlainText'>>,
  ) => void;
  /**
   * Move a Document tab into Notes (a list, or the top level when `groupId` is
   * omitted). Drains the editors first, then creates the note and removes the
   * tab in ONE update. Resolves to the new note id, or null when nothing was
   * moved (unknown tab, or the workspace is write-protected).
   */
  moveDocumentTabToNote: (tabId: string, groupId?: string) => Promise<string | null>;
  /** Same for a JSON / YAML tab; its buffer becomes a code block in the note. */
  moveStructuredTabToNote: (tabId: string, groupId?: string) => Promise<string | null>;
  /** Create a new empty JSON / YAML tab and activate it; returns its id. */
  addStructuredTab: () => string;
  closeStructuredTab: (id: string) => void;
  renameStructuredTab: (id: string, title: string) => void;
  setActiveStructuredTab: (id: string) => void;
  patchStructuredTab: (
    id: string,
    patch: Partial<
      Pick<
        UtilityStructuredTab,
        'content' | 'diffContentLeft' | 'diffContent' | 'language' | 'diffLanguage' | 'mode'
      >
    >,
  ) => void;
  /** Explicit Save for Utilities → ERD. Pass `id` to update; omit to create. */
  upsertUtilityErdDocument: (input: {
    id?: string;
    title: string;
    document: ErdDocument;
  }) => { ok: true; id: string } | { ok: false; error: string };
  renameUtilityErdDocument: (id: string, title: string) => void;
  removeUtilityErdDocument: (id: string) => void;
  upsertUtilitySketchDocument: (input: {
    id?: string;
    title: string;
    sceneJson: string;
  }) => { ok: true; id: string } | { ok: false; error: string };
  renameUtilitySketchDocument: (id: string, title: string) => void;
  removeUtilitySketchDocument: (id: string) => void;
  setDocumentTabArchived: (id: string, archived: boolean) => boolean;
  setStructuredTabArchived: (id: string, archived: boolean) => boolean;
  setUtilityErdDocumentArchived: (id: string, archived: boolean) => boolean;
  setUtilitySketchDocumentArchived: (id: string, archived: boolean) => boolean;
  setItemArchived: (id: string, archived: boolean) => boolean;
};

const Ctx = createContext<Api | null>(null);
const SnapshotStoreCtx = createContext<AppDataSnapshotStore | null>(null);
const PersistStoreCtx = createContext<PersistStatusStore | null>(null);
const ActionsCtx = createContext<Omit<
  Api,
  'data' | 'ready' | 'lastSaveError' | 'lastSavedAt' | 'saving' | 'hasPendingSave' | 'dataLossSuspicion' | 'currentShape'
> | null>(null);

const keepUnreadable = (err: PersistError | null) => (err?.unreadable ? err : null);

function storageKeyForUser(userId: string) {
  return `${STORAGE_PREFIX}-data-${userId}`;
}

/**
 * Per-user "last seen healthy" workspace shape, persisted to
 * localStorage at the end of every successful save. The boot-time
 * integrity check compares the freshly loaded shape against this marker
 * — if the new total is significantly smaller, we surface the
 * DataIntegrityBanner.
 *
 * localStorage is scoped to (origin, profile-per-Electron-userData), so
 * this marker is automatically per-machine. We deliberately don't ship
 * it across devices: a phone that's seeing a smaller dataset than the
 * desktop is the EXPECTED state when sync is off or in-progress, not a
 * data-loss event.
 */
function shapeKeyForUser(userId: string) {
  return `${STORAGE_PREFIX}-last-shape-${userId}`;
}

function readLastShape(userId: string): DataShape | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(shapeKeyForUser(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.teams === 'number' &&
      typeof parsed.people === 'number' &&
      typeof parsed.items === 'number' &&
      typeof parsed.todoGroups === 'number' &&
      typeof parsed.todoItems === 'number' &&
      typeof parsed.notes === 'number' &&
      typeof parsed.total === 'number'
    ) {
      return parsed as DataShape;
    }
  } catch {
    /* corrupt marker — treat as missing */
  }
  return null;
}

function writeLastShape(userId: string, shape: DataShape) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(shapeKeyForUser(userId), JSON.stringify(shape));
  } catch {
    /* QuotaExceeded etc. — best effort */
  }
}

function clearLastShape(userId: string) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(shapeKeyForUser(userId));
  } catch { /* ignore */ }
}

/**
 * Monotonic write counter for the browser/PWA localStorage backend, published
 * alongside the data on every successful write. The Electron backend gets its
 * write-generation from the main process; the PWA had none, so two tabs of the
 * same workspace could silently overwrite each other (last-write-wins). Other
 * tabs read this on the `storage` event to detect that the workspace changed
 * underneath them and either adopt the new snapshot (no local edits pending) or
 * surface a `write-conflict` banner instead of clobbering the other tab.
 */
function generationKeyForUser(userId: string) {
  return `${STORAGE_PREFIX}-gen-${userId}`;
}

function readLocalGeneration(userId: string): number {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  try {
    const raw = window.localStorage.getItem(generationKeyForUser(userId));
    const n = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeLocalGeneration(userId: string, gen: number) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(generationKeyForUser(userId), String(gen));
  } catch {
    /* best effort — conflict detection degrades, data write already happened */
  }
}

/** Banner copy when another tab saved first; the way out keeps this tab's version (export works while blocked). */
export const WEB_WRITE_CONFLICT_DETAIL = t(
  'Another tab changed this workspace, so this tab stopped saving to keep both versions. To keep what is in this tab, export a backup first, then reload the page.',
);

/** Distinct save-error reason for a full browser storage (decision: never show the raw DOMException). */
export const STORAGE_FULL_REASON = 'storage-full';

export const STORAGE_FULL_DETAIL = t(
  "This browser's storage for Cadence is full. Your latest changes are not saved here yet. Export a backup now, then free space.",
);

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { name, code } = err as { name?: unknown; code?: unknown };
  // 22 = QUOTA_EXCEEDED_ERR, 1014 = Firefox NS_ERROR_DOM_QUOTA_REACHED (older engines report only the code).
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

type LocalWriteFailure = { ok: false; reason: string; error: string; writeGeneration?: number };
type LocalWriteResult = { ok: true; writeGeneration: number; superseded?: true } | LocalWriteFailure;

function localWriteFailure(err: unknown, fallback: string): LocalWriteFailure {
  if (isQuotaExceededError(err)) {
    return { ok: false, reason: STORAGE_FULL_REASON, error: STORAGE_FULL_DETAIL };
  }
  return {
    ok: false,
    reason: 'localstorage-error',
    error:
      err instanceof Error && err.message ? t('Could not save to this browser: {message}', { message: err.message }) : fallback,
  };
}

/**
 * Browser backend write: compare the stored generation with the one this tab last saw, write the data, then
 * publish the next generation (data first, so a tab reacting to the generation event reads fresh data).
 * Synchronous, so the pagehide path can use it; the async path wraps it in a Web Lock.
 * `expectedGeneration: null` skips the compare (an explicit import replaces whatever is stored).
 *
 * `ownSyncGeneration` is the generation published by THIS tab's synchronous hide/pagehide write, and nothing
 * else (null when there was none since the workspace was loaded), read once the lock is granted. A queued save
 * captures `expectedGeneration` before it waits for the lock; that synchronous write runs later and stores the
 * whole workspace in memory at that moment, a superset of the queued payload. When storage still holds exactly
 * that write, the queued save is superseded: nothing is written over it, and the data IS in storage. Every other
 * newer generation (another tab's write, even one this tab has seen or adopted) is a conflict.
 */
function writeWorkspaceToLocalStorage(
  userId: string,
  data: AppData,
  expectedGeneration: number | null,
  ownSyncGeneration: number | null = null,
): LocalWriteResult {
  const stored = readLocalGeneration(userId);
  if (expectedGeneration !== null && stored > expectedGeneration) {
    if (ownSyncGeneration !== null && ownSyncGeneration > expectedGeneration && stored === ownSyncGeneration) {
      return { ok: true, writeGeneration: stored, superseded: true };
    }
    return { ok: false, reason: 'write-conflict', error: WEB_WRITE_CONFLICT_DETAIL, writeGeneration: stored };
  }
  try {
    localStorage.setItem(storageKeyForUser(userId), appDataToPersistJson(data));
  } catch (err) {
    return localWriteFailure(err, t('Could not save your latest changes to this browser.'));
  }
  // Without a lock (pagehide, engines without Web Locks) another tab may have published between the read above
  // and the data write. Publishing `stored + 1` then would move the generation backwards and hide our write from
  // that tab. Do not publish; block this tab instead (its memory still holds the edit for an export). Not a full
  // fix: a tab that writes its data after ours but publishes later is not detected (docs/KNOWN-ISSUES.md K16).
  if (readLocalGeneration(userId) !== stored) {
    return {
      ok: false,
      reason: 'write-conflict',
      error: WEB_WRITE_CONFLICT_DETAIL,
      writeGeneration: readLocalGeneration(userId),
    };
  }
  const next = Math.max(stored, expectedGeneration ?? 0) + 1;
  writeLocalGeneration(userId, next);
  return { ok: true, writeGeneration: next };
}

/**
 * Serialises read-compare-write across tabs where the Web Locks API exists. Without it (old engines, tests) the
 * plain compare still runs, so only two writes inside the same few milliseconds can interleave.
 */
async function withLocalWriteLock<T>(userId: string, fn: () => T): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks || typeof locks.request !== 'function') return fn();
  let ran = false;
  let value: T | undefined;
  try {
    await locks.request(`${STORAGE_PREFIX}-write-${userId}`, () => {
      ran = true;
      value = fn();
    });
  } catch (err) {
    // The lock could not be granted (for example a sandboxed frame): fall back to the plain compare.
    if (!ran) return fn();
    throw err;
  }
  return value as T;
}

/**
 * Persist the current snapshot to the underlying store (Electron file or
 * browser localStorage) and report success/failure to the caller. Unlike the
 * old fire-and-forget version, every failure path here surfaces to the
 * provider so a global banner can warn the user — silently dropping a save
 * is the worst possible outcome for a local-first app.
 */
async function persist(
  userId: string,
  data: AppData,
  expectedGeneration: number,
  /** Browser backend only: the generation this tab's own hide/pagehide write published, read under the lock. */
  ownSyncGeneration?: () => number | null,
  /** Desktop only: see `removedContentForSave`. */
  removedContent?: string[],
): Promise<{ ok: true; writeGeneration?: number; superseded?: true } | { ok: false; reason: string; error?: string; writeGeneration?: number }> {
  const payload = compactAppDataForPersist(data);
  const api = window.cadence;
  if (api?.saveData) {
    try {
      const raw = removedContent
        ? await api.saveData(payload, userId, expectedGeneration, removedContent)
        : await api.saveData(payload, userId, expectedGeneration);
      return parseSaveDataResult(raw);
    } catch (err) {
      return {
        ok: false,
        reason: 'ipc-error',
        error: err instanceof Error ? err.message : t('IPC saveData call failed.'),
      };
    }
  }
  return withLocalWriteLock(userId, () =>
    writeWorkspaceToLocalStorage(userId, data, expectedGeneration, ownSyncGeneration ? ownSyncGeneration() : null),
  );
}

/** One queued write: the payload travels with the account it was made for. */
export type SyncFromDiskOptions = {
  /**
   * The main process has just replaced the workspace file (restore, folder or
   * archive import) and the caller already flushed before starting it. Skips any
   * write of the in-memory pre-replace workspace; pending edits are discarded.
   */
  afterExternalReplace?: boolean;
};

type PersistJob = { uid: string; data: AppData };

/** Result of a write that was skipped because an earlier write blocked persistence. */
const PERSIST_BLOCKED = 'persist-blocked';

/**
 * Passes the sign-out seal makes before it gives up. One pass is enough when nothing is typed meanwhile
 * (input is blocked during a sign-out); the rest cover drafts the editors emit while a pass writes.
 */
const SIGN_OUT_SEAL_MAX_PASSES = 5;
/** The whole seal (all passes and waits) must finish within this, or the sign-out fails and the app is usable again. */
const SIGN_OUT_SEAL_TIMEOUT_MS = 15_000;
const SIGN_OUT_SEAL_TIMEOUT_MESSAGE = t(
  'Saving your latest changes took too long, so you were not signed out. Try again.',
);
const SIGN_OUT_SEAL_DRAFT_MESSAGE = t(
  'A note or a task could not be saved, so you were not signed out. If a task is open for editing, press Save or Cancel in it. If it is a locked note, unlock it and sign out again; otherwise copy its latest text somewhere safe, then try again.',
);
const SIGN_OUT_SEAL_UNSTABLE_MESSAGE = t(
  'Your latest changes were still being saved, so you were not signed out. Try again.',
);

function logBackgroundFlushFailure(err: unknown): void {
  // A blocked workspace already shows its banner; do not repeat it on every blur.
  if (isPersistBlockedError(err)) return;
  console.error('[cadence] background flush failed', err);
}

type LoadInitialResult = {
  data: AppData;
  writeGeneration: number;
  loadError?: { reason: string; error: string };
  /**
   * The store holds exactly `data` (loading changed nothing: no migration, no normalisation), so there
   * is nothing to write back. False when unknown.
   */
  asStored?: boolean;
};

/** Whether `stored` (the stored JSON text, or the object it parses to) is what saving `data` would write. */
function isStoredAs(stored: unknown, data: AppData): boolean {
  try {
    const text = typeof stored === 'string' ? stored : JSON.stringify(stored);
    return text === appDataToPersistJson(data);
  } catch {
    return false;
  }
}

async function loadInitial(userId: string): Promise<LoadInitialResult> {
  const api = window.cadence;
  if (api?.loadDataResult) {
    try {
      const r = await api.loadDataResult();
      const writeGeneration = typeof r.writeGeneration === 'number' ? r.writeGeneration : 0;
      if (r.ok) {
        try {
          const data = normalizeData(r.data);
          return { data, writeGeneration, asStored: isStoredAs(r.data, data) };
        } catch (err) {
          if (isUnsupportedDataVersionError(err)) {
            return {
              data: normalizeData(null),
              writeGeneration,
              loadError: { reason: 'unsupported-version', error: err.message },
            };
          }
          return {
            data: normalizeData(null),
            writeGeneration,
            loadError: {
              reason: 'parse',
              error: err instanceof Error ? err.message : t('Could not parse workspace data.'),
            },
          };
        }
      }
      return {
        data: normalizeData(null),
        writeGeneration,
        loadError: {
          reason: r.reason ?? 'load-failed',
          error: r.error ?? t('Could not load your workspace from disk.'),
        },
      };
    } catch (err) {
      return {
        data: normalizeData(null),
        writeGeneration: 0,
        loadError: {
          reason: 'io',
          error: err instanceof Error ? err.message : t('Could not load workspace from disk.'),
        },
      };
    }
  }
  if (api?.loadData) {
    try {
      const loaded = await api.loadData();
      return { data: normalizeData(loaded), writeGeneration: 0 };
    } catch (err) {
      if (isUnsupportedDataVersionError(err)) {
        return {
          data: normalizeData(null),
          writeGeneration: 0,
          loadError: { reason: 'unsupported-version', error: err.message },
        };
      }
      return {
        data: normalizeData(null),
        writeGeneration: 0,
        loadError: {
          reason: 'parse',
          error: err instanceof Error ? err.message : t('Could not parse workspace data.'),
        },
      };
    }
  }
  try {
    const raw = localStorage.getItem(storageKeyForUser(userId));
    try {
      const data = normalizeData(raw ? JSON.parse(raw) : null);
      return { data, writeGeneration: readLocalGeneration(userId), asStored: raw !== null && isStoredAs(raw, data) };
    } catch (err) {
      if (isUnsupportedDataVersionError(err)) {
        return {
          data: normalizeData(null),
          writeGeneration: 0,
          loadError: { reason: 'unsupported-version', error: err.message },
        };
      }
      return {
        data: normalizeData(null),
        writeGeneration: 0,
        loadError: {
          reason: 'parse',
          error: err instanceof Error ? err.message : t('Workspace file is corrupt or unreadable.'),
        },
      };
    }
  } catch (err) {
    return {
      data: normalizeData(null),
      writeGeneration: 0,
      loadError: {
        reason: 'io',
        error: err instanceof Error ? err.message : t('Could not read browser storage.'),
      },
    };
  }
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { user } = useAccount();
  const userId = user?.id ?? '';
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const [data, setData] = useState<AppData | null>(null);
  /**
   * The newest workspace, updated synchronously by every writer. React state
   * only catches up on its own schedule, so anything that must act on "what the
   * user just typed" (a flush mid-quit, ⌘S, note switch) has to read this, never
   * `data` and never a value a state updater has yet to produce.
   */
  const latestDataRef = useRef<AppData | null>(null);
  /**
   * What the user deleted since the workspace was loaded or replaced (`<collection>/<id>`), see `removeByUser`. Sent
   * with a save that holds nothing any more, so deleting the last note or task is not taken for an empty scaffold.
   */
  const removedContentRef = useRef(new Set<string>());
  const commitData = useCallback((next: AppData | null) => {
    latestDataRef.current = next;
    removedContentRef.current = new Set();
    setData(next);
  }, []);
  const [ready, setReady] = useState(false);
  const [lastSaveError, setLastSaveError] = useState<PersistError | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [hasPendingSave, setHasPendingSave] = useState(false);
  const [dataLossSuspicion, setDataLossSuspicion] = useState<DataLossSuspicion | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When `saveTimer` fires; lets typing edits keep an earlier pending write instead of resetting it. */
  const saveDueAt = useRef<number | null>(null);
  const clearSaveTimer = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    saveDueAt.current = null;
  }, []);
  const persistBlockedRef = useRef(false);
  /**
   * Set by the sign-out seal once every edit is on disk: from then on nothing may change the workspace
   * (`update`, `replaceAll`, reload, import refuse), so the session ends holding exactly what it wrote.
   * Lifted only when that sign-out fails. Unlike `persistBlockedRef` it shows no banner.
   */
  const sealedRef = useRef(false);
  /**
   * The workspace object the store last confirmed it holds: a write that landed, or the load that read it.
   * `latestDataRef.current === lastWrittenRef.current` means nothing changed since; null means unknown.
   */
  const lastWrittenRef = useRef<AppData | null>(null);
  // Set only by a failed LOAD (the in-memory workspace is a scaffold); a write conflict or an integrity
  // suspicion block persistence too, but there the memory holds data that was read from disk.
  const workspaceUnreadableRef = useRef(false);
  /** The scaffold a failed load put in memory. While it is still the workspace, nobody has typed into it. */
  const untouchedScaffoldRef = useRef<AppData | null>(null);
  // The most recent payload pending a debounced save, kept so we can flush it
  // synchronously on tab close / unmount.
  const pendingSave = useRef<AppData | null>(null);
  /** The account `pendingSave` belongs to; `userIdRef` may already point at someone else. */
  const pendingSaveUid = useRef<string | null>(null);
  const writeGenerationRef = useRef(0);
  /**
   * Browser backend: the last write to localStorage failed, so memory holds edits storage does not have (the
   * payload is no longer in `pendingSave`). Adopting another tab's write would drop them without a word.
   */
  const localWriteFailedRef = useRef(false);
  /**
   * Browser backend: the generation published by this tab's synchronous hide/pagehide write, set ONLY there on
   * success and cleared whenever the workspace is (re)loaded. `writeGenerationRef` cannot serve: it also takes
   * other tabs' generations (conflict outcomes, adopt), and a save skipped on such a number would be lost.
   */
  const ownSyncWriteGenRef = useRef<number | null>(null);
  /** Ignore stale main-process save errors briefly after import/restore sync. */
  const suppressSaveErrorsUntilRef = useRef(0);
  const persistWriteRef = useRef<(job: PersistJob) => Promise<PersistResult>>(async () => ({ ok: true }));
  const persistQueueRef = useRef(createPersistQueue<PersistJob>(async (j) => persistWriteRef.current(j)));
  const snapshotStoreRef = useRef(createAppDataSnapshotStore());
  const persistStoreRef = useRef(
    createPersistStatusStore({
      ready: false,
      lastSaveError: null,
      lastSavedAt: null,
      saving: false,
      hasPendingSave: false,
      dataLossSuspicion: null,
      currentShape: shapeOfData(normalizeData(null)),
    }),
  );

  const syncSnapshotStore = useCallback((next: AppData | null) => {
    snapshotStoreRef.current.setSnapshot(next);
  }, []);

  useEffect(() => {
    syncSnapshotStore(data);
  }, [data, syncSnapshotStore]);

  useEffect(() => {
    persistStoreRef.current.setSnapshot({
      ready: ready && data !== null,
      lastSaveError,
      lastSavedAt,
      saving,
      hasPendingSave,
      dataLossSuspicion,
      currentShape: shapeOfData(data ?? normalizeData(null)),
    });
  }, [data, ready, lastSaveError, lastSavedAt, saving, hasPendingSave, dataLossSuspicion]);

  // Bubble main-process save failures
  // undecipherable file") up to the global banner. This complements the
  // try/catch in `runPersist` because some failures only come from main,
  // not from a rejected IPC call.
  useEffect(() => {
    const off = window.cadence?.onSaveError?.((evt) => {
      if (Date.now() < suppressSaveErrorsUntilRef.current) {
        if (typeof evt?.writeGeneration === 'number') {
          writeGenerationRef.current = evt.writeGeneration;
        }
        return;
      }
      if (evt?.reason === 'import-in-progress') {
        if (typeof evt?.writeGeneration === 'number') {
          writeGenerationRef.current = evt.writeGeneration;
        }
        return;
      }
      if (evt?.reason === 'write-conflict') {
        if (typeof evt?.writeGeneration === 'number') {
          writeGenerationRef.current = evt.writeGeneration;
        }
        persistBlockedRef.current = true;
        setLastSaveError({
          reason: 'write-conflict',
          error:
            evt?.error ??
            t('Another device or tab updated your workspace. Reload from disk to continue editing.'),
          at: Date.now(),
        });
        return;
      }
      if (evt?.reason === 'suspicious-empty-overwrite' || evt?.reason === 'integrity-guard-failed') {
        if (typeof evt?.writeGeneration === 'number') {
          writeGenerationRef.current = evt.writeGeneration;
        }
        persistBlockedRef.current = true;
        setLastSaveError({
          reason: evt.reason,
          error: evt?.error ?? t('Autosave refused to overwrite your on-disk workspace.'),
          at: Date.now(),
        });
        return;
      }
      setLastSaveError({
        reason: evt?.reason ?? 'main-process',
        error: evt?.error ?? t('Main process reported a save error.'),
        at: Date.now(),
      });
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, []);

  // Reminders that fire/deliver in the main process write the data file there
  // (which bumps the on-disk write generation) and then push the fresh snapshot
  // back to us via `onReminderEvent`. We must adopt that new generation here,
  // otherwise our `writeGenerationRef` stays stale and the user's very next edit
  // is rejected as a phantom `write-conflict` — which permanently blocks saving
  // (`persistBlockedRef`) until the app is restarted. This is the root cause of
  // the intermittent "can't save my to-do until I relaunch" reports.
  useEffect(() => {
    const off = window.cadence?.onReminderEvent?.((evt) => {
      if (!evt || (evt.type !== 'fired' && evt.type !== 'delivered-sync')) return;
      if (typeof evt.writeGeneration === 'number' && Number.isFinite(evt.writeGeneration)) {
        writeGenerationRef.current = evt.writeGeneration;
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, []);

  const syncWriteGenerationFromDisk = useCallback(async () => {
    if (!window.cadence?.loadDataResult) return;
    try {
      const r = await window.cadence.loadDataResult();
      if (typeof r.writeGeneration === 'number') {
        writeGenerationRef.current = r.writeGeneration;
      }
    } catch {
      /* best effort */
    }
  }, []);

  const recreatePersistQueue = useCallback(() => {
    persistQueueRef.current = createPersistQueue((job) => persistWriteRef.current(job));
  }, []);

  const shouldSurfacePersistError = useCallback((reason: string | undefined) => {
    return reason !== 'import-in-progress' && reason !== PERSIST_BLOCKED;
  }, []);

  useEffect(() => {
    persistWriteRef.current = async ({ uid, data: payload }) => {
      if (!uid) return { ok: false, reason: 'no-user' };
      // A job queued behind one that hit a blocking outcome must not commit:
      // that outcome means disk holds something this session has not seen.
      if (persistBlockedRef.current) return { ok: false, reason: PERSIST_BLOCKED };
      const gen = writeGenerationRef.current;
      // Browser backend: memory holds edits that are not in storage until a write lands (see handleExternalWrite).
      // Set before the write so a throw, or another tab's write while this one waits for the lock, counts as unsaved.
      const browserBackend = !window.cadence?.saveData;
      if (browserBackend) localWriteFailedRef.current = true;
      // `gen` is what this job expects; the getter is read under the lock to recognise this tab's own newer write.
      let r = await persist(
        uid,
        payload,
        gen,
        () => ownSyncWriteGenRef.current,
        removedContentForSave(removedContentRef.current, payload),
      );
      // Defence in depth: a skip is only "saved" while this tab is not blocked; otherwise its edit is not stored.
      if (r.ok && 'superseded' in r && r.superseded === true && persistBlockedRef.current) {
        r = { ok: false, reason: PERSIST_BLOCKED };
      }
      if (browserBackend) localWriteFailedRef.current = !r.ok;
      // A superseded browser job wrote nothing (storage holds a newer snapshot of this tab), so it is not this payload.
      if (r.ok && !('superseded' in r && r.superseded === true)) lastWrittenRef.current = payload;
      if (r.ok) {
        // The browser backend publishes its generation inside the write (under the lock) and returns it here.
        if (typeof r.writeGeneration === 'number') {
          writeGenerationRef.current = r.writeGeneration;
        } else if (window.cadence?.saveData) {
          writeGenerationRef.current = gen + 1;
        }
      } else {
        if (typeof r.writeGeneration === 'number') {
          writeGenerationRef.current = r.writeGeneration;
        }
        // Block and surface here, not only in `runPersist`: the queue reports a
        // superseded job as ok, which would hide this outcome and let the next
        // queued job overwrite what the other writer put on disk.
        if (r.reason === 'write-conflict' || r.reason === 'suspicious-empty-overwrite') {
          persistBlockedRef.current = true;
          setLastSaveError({
            reason: r.reason,
            error:
              r.reason === 'write-conflict'
                ? (r.error ??
                  t('Another device or tab updated your workspace. Reload from disk to continue editing.'))
                : r.error,
            at: Date.now(),
          });
        }
      }
      return r;
    };
    recreatePersistQueue();
  }, [userId, recreatePersistQueue]);

  const runPersist = useCallback(async (uid: string, payload: AppData): Promise<PersistResult> => {
    if (persistBlockedRef.current) return { ok: false, reason: PERSIST_BLOCKED };
    setSaving(true);
    let r: PersistResult;
    try {
      try {
        r = await persistQueueRef.current.enqueue({ uid, data: payload });
      } catch (err) {
        // The persist queue rejects if the underlying write throws (the real
        // write path catches internally, but guard defensively so a future
        // throw surfaces as a save error instead of an unhandled rejection).
        r = {
          ok: false,
          reason: 'persist-exception',
          error: err instanceof Error ? err.message : t('Unexpected error while saving.'),
        };
      }
      if (r.ok && r.cancelled) {
        // Dropped before it started (the workspace is being replaced): nothing reached disk, so there is nothing to
        // record as saved, no error to clear and no shape fingerprint to advance.
        return r;
      }
      if (r.ok && !window.cadence?.saveData && persistBlockedRef.current) {
        // Browser backend: blocked while this job was in flight (the hide/pagehide write met another tab's save).
        // `cancelPending` then reports the in-flight job as ok without its real outcome, so it is not "saved".
        return r;
      }
      if (r.ok) {
        setLastSavedAt(Date.now());
        // A superseded job reports ok even when a newer one was blocked; keep that error.
        if (!persistBlockedRef.current) setLastSaveError(null);
        // A superseded browser job wrote nothing: storage holds this tab's newer snapshot, not `payload`.
        const superseded = 'superseded' in r && r.superseded === true;
        if (!superseded) {
          try { writeLastShape(uid, shapeOfData(payload)); } catch { /* best effort */ }
        }
      } else {
        if (typeof r.writeGeneration === 'number') {
          writeGenerationRef.current = r.writeGeneration;
        }
        if (shouldSurfacePersistError(r.reason)) {
          if (r.reason === 'write-conflict' || r.reason === 'suspicious-empty-overwrite') {
            persistBlockedRef.current = true;
          }
          setLastSaveError({
            reason: r.reason,
            error:
              r.reason === 'write-conflict'
                ? (r.error ??
                  t('Another device or tab updated your workspace. Reload from disk to continue editing.'))
                : r.error,
            at: Date.now(),
          });
        }
      }
    } finally {
      setSaving(false);
    }
    return r;
  }, [shouldSurfacePersistError]);

  const applyPersistOutcome = useCallback((uid: string, payload: AppData, r: ReturnType<typeof parseSaveDataResult>) => {
    if (r.ok) {
      lastWrittenRef.current = payload;
      setLastSavedAt(Date.now());
      setLastSaveError(null);
      if (typeof r.writeGeneration === 'number') {
        writeGenerationRef.current = r.writeGeneration;
      }
      try { writeLastShape(uid, shapeOfData(payload)); } catch { /* best effort */ }
    } else {
      if (typeof r.writeGeneration === 'number') {
        writeGenerationRef.current = r.writeGeneration;
      }
      if (shouldSurfacePersistError(r.reason)) {
        if (r.reason === 'write-conflict' || r.reason === 'suspicious-empty-overwrite') {
          persistBlockedRef.current = true;
        }
        setLastSaveError({
          reason: r.reason,
          error:
            r.reason === 'write-conflict'
              ? (r.error ??
                t('Another device or tab updated your workspace. Reload from disk to continue editing.'))
              : r.error,
          at: Date.now(),
        });
      }
    }
  }, [shouldSurfacePersistError]);

  /**
   * Drain the editors, then write. `onlyIfPending` skips the write when no edit
   * is waiting (note switch, blur) so an idle flush neither re-encrypts the
   * workspace nor flashes "saved"; a full flush (⌘S, quit, lock) always writes
   * the latest workspace.
   *
   * `exiting` marks the moments where the renderer is about to go away
   * (pagehide / unload, app quit): only there is the blocking
   * `flushPendingSaveSync` used, because nothing can await a write afterwards.
   * Every in-session flush (note switch, ⌘S, lock, export, sync, ...) goes
   * through the async persist queue so the window stays responsive while the
   * workspace is encrypted and written; the returned promise still resolves
   * only once the write result has been applied.
   *
   * Two outcomes are deliberately different:
   *  - Persistence ALREADY blocked when the flush starts (the load failed, or an
   *    earlier write conflicted): resolves quietly. While blocked `update()`
   *    refuses edits, so there is nothing of the user's that this flush could
   *    have saved; the block is already shown by its banner; and the ways out
   *    (sign out, install an update, reload, restore, import) must stay open.
   *  - The flush's OWN write fails, or persistence becomes blocked while it
   *    drains or writes: the edits it was asked to land did not land, so it
   *    rejects and callers that go on to something destructive must stop.
   */
  const flushNow = useCallback(async (opts: {
    onlyIfPending: boolean;
    exiting?: boolean;
    skipIfSaved?: boolean;
    /** How many editors still hold a draft they could not hand over. */
    onDrafts?: (unsaved: number) => void;
  }) => {
    // Recorded BEFORE the hooks run: a block that was already there is the quiet case below, a
    // block that appears while a hook awaits (a concurrent write conflicts) means the hook's edit
    // was refused and this flush did not land what it was asked to.
    const blockedAtStart = persistBlockedRef.current;
    const { unsaved } = await runBeforeFlushHooksReporting();
    opts.onDrafts?.(unsaved);
    clearSaveTimer();
    // Never flush an empty/failed scaffold over disk while persist is blocked
    // (pagehide, syncFromDisk, visibilitychange, effect cleanup).
    if (persistBlockedRef.current) {
      pendingSave.current = null;
      setHasPendingSave(false);
      persistQueueRef.current.cancelPending();
      await persistQueueRef.current.flush();
      if (!blockedAtStart) throw new PersistBlockedError();
      return;
    }

    // Drain the writes already in flight FIRST, and only then choose what to
    // write. Choosing earlier lets an edit (and its debounce timer) that lands
    // during this wait enqueue a newer snapshot ahead of ours, so the older one
    // would be the last to reach disk. From the pick below to the enqueue /
    // sync write there is no await, so nothing newer can slip in between.
    await persistQueueRef.current.flush();
    if (persistBlockedRef.current) {
      // A write in flight hit a conflict: our snapshot must not follow it.
      pendingSave.current = null;
      setHasPendingSave(false);
      throw new PersistBlockedError();
    }

    // Nothing changed since the store last confirmed this workspace: a write would only repeat it. Always
    // so while sealed (every writer refuses, so this holds), and for the unmount flush, whose write after a
    // sign-out would be refused by the ended session.
    if (
      (opts.skipIfSaved || sealedRef.current) &&
      pendingSave.current === null &&
      latestDataRef.current === lastWrittenRef.current
    ) {
      clearSaveTimer();
      return;
    }

    const fromPending = pendingSave.current;
    const uid = (fromPending ? pendingSaveUid.current : null) ?? userIdRef.current;
    const next = fromPending ?? (opts.onlyIfPending ? null : latestDataRef.current);
    pendingSave.current = null;
    pendingSaveUid.current = null;
    setHasPendingSave(false);
    clearSaveTimer();
    // Keep the snapshot store in lockstep with the just-flushed state. Callers
    // (export / additive merge in Settings) read `getLatestSnapshot()` right
    // after awaiting this flush; without this the store still lags React by one
    // effect tick and the merge could rebuild from a pre-flush snapshot and
    // overwrite the freshly-saved edits. Safe here — we're outside render.
    if (next) snapshotStoreRef.current.setSnapshot(next);

    if (!uid || !next) {
      // Nothing to write, but a debounced write may have started meanwhile.
      await persistQueueRef.current.flush();
      return;
    }

    if (opts.exiting && window.cadence?.flushPendingSaveSync) {
      setSaving(true);
      try {
        const raw = window.cadence.flushPendingSaveSync(
          compactAppDataForPersist(next),
          uid,
          writeGenerationRef.current,
          removedContentForSave(removedContentRef.current, next),
        );
        const result = parseSaveDataResult(raw);
        applyPersistOutcome(uid, next, result);
        if (!result.ok && shouldSurfacePersistError(result.reason)) {
          if (persistBlockedRef.current) throw new PersistBlockedError();
          // Cadence may stay open after this (the user is asked): keep the edit waiting for the next save.
          pendingSave.current ??= next;
          pendingSaveUid.current ??= uid;
          setHasPendingSave(true);
          throw new PersistWriteError(
            result.error ?? t('Your latest changes could not be saved ({reason}).', { reason: result.reason }),
          );
        }
      } finally {
        setSaving(false);
      }
      return;
    }

    const result = await runPersist(uid, next);
    await persistQueueRef.current.flush();
    // Browser backend: persistence became blocked while this flush wrote (see the doc comment above); a result
    // dropped by `cancelPending` reads as ok, so the block itself is the answer: the edit did not land.
    if (!window.cadence?.saveData && persistBlockedRef.current) throw new PersistBlockedError();
    // The caller awaited this flush to know its data is on disk; saying so after
    // a failed write would let export / restore / key change go on regardless.
    if (!result.ok) {
      if (persistBlockedRef.current) throw new PersistBlockedError();
      if (shouldSurfacePersistError(result.reason)) {
        throw new PersistWriteError(
            result.error ?? t('Your latest changes could not be saved ({reason}).', { reason: result.reason }),
          );
      }
    } else if (result.cancelled) {
      // Our own job was dropped before it started (a blocked flush or a workspace replace cancelled the queue):
      // nothing was written, so this flush did not land what it was asked to.
      if (persistBlockedRef.current) throw new PersistBlockedError();
      throw new Error(t('Your latest changes were not saved because the workspace was replaced first.'));
    }
  }, [runPersist, applyPersistOutcome, shouldSurfacePersistError]);

  const flushPendingSave = useCallback(() => flushNow({ onlyIfPending: false }), [flushNow]);
  const flushIfPending = useCallback(() => flushNow({ onlyIfPending: true }), [flushNow]);

  useEffect(() => {
    registerFlushPendingSave(
      flushPendingSave,
      () => {
        const latest = latestDataRef.current;
        return latest !== null && latest !== lastWrittenRef.current && latest !== untouchedScaffoldRef.current;
      },
    );
    return () => unregisterFlushPendingSave();
  }, [flushPendingSave]);

  /**
   * Sign-out: write until nothing is left unsaved, then seal (see `sealedRef`). Each pass is a full flush
   * (editors drained, latest workspace written), then the editors are drained once more: a draft typed or
   * emitted while the pass wrote shows up as a new workspace object and forces another pass. The check and
   * the seal run with no await between them, so no edit can land after the check and before the seal.
   * Rejects when a write fails or the workspace is still changing after the last pass; then it stays unsealed.
   */
  const sealForSignOut = useCallback(async () => {
    // Blocked already: `update` refuses edits, so there is nothing this sign-out could save, and signing out
    // is one of the ways out of a block (same rule as `flushNow`).
    const blockedAtStart = persistBlockedRef.current;
    // The whole seal is bounded so the app never stays inert under "Signing out…" (a write that never
    // answers). After expiry the passes below may still be awaiting; they never seal (`expired`), and a
    // write that lands later is handled like any save of an unsealed workspace.
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        reject(new SignOutSealError(SIGN_OUT_SEAL_TIMEOUT_MESSAGE));
      }, SIGN_OUT_SEAL_TIMEOUT_MS);
    });
    const stopIfExpired = () => {
      if (expired) throw new SignOutSealError(SIGN_OUT_SEAL_TIMEOUT_MESSAGE);
    };
    const passes = (async () => {
      let unsavedDrafts = 0;
      for (let pass = 0; pass < SIGN_OUT_SEAL_MAX_PASSES; pass += 1) {
        await flushNow({ onlyIfPending: false });
        stopIfExpired();
        // An image being stored or a note being encrypted changes the workspace when it finishes: wait,
        // then drain the editors again so its result (an editor debounce included) is in this check.
        await whenUserOperationsIdle();
        stopIfExpired();
        unsavedDrafts = (await runBeforeFlushHooksReporting()).unsaved;
        await persistQueueRef.current.flush();
        // From here to the return: no await.
        stopIfExpired();
        if (persistBlockedRef.current) {
          if (!blockedAtStart) throw new PersistBlockedError();
          sealedRef.current = true;
          return;
        }
        const latest = latestDataRef.current;
        const stable =
          unsavedDrafts === 0 &&
          userOperationsInFlight() === 0 &&
          pendingSave.current === null &&
          saveTimer.current === null &&
          persistQueueRef.current.idle() &&
          (latest === null || latest === lastWrittenRef.current);
        if (stable) {
          sealedRef.current = true;
          return;
        }
      }
      if (unsavedDrafts > 0) throw new SignOutSealError(SIGN_OUT_SEAL_DRAFT_MESSAGE);
      throw new SignOutSealError(SIGN_OUT_SEAL_UNSTABLE_MESSAGE);
    })();
    // After expiry nobody awaits `passes`, and once `passes` settled nobody awaits `timeout`: either late
    // rejection is expected and must not surface as unhandled.
    passes.catch(() => {});
    timeout.catch(() => {});
    try {
      await Promise.race([passes, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }, [flushNow]);

  useEffect(
    () =>
      registerWorkspaceSeal({
        seal: sealForSignOut,
        unseal: () => {
          sealedRef.current = false;
        },
      }),
    [sealForSignOut],
  );

  useEffect(() => {
    // Quit: main waits for the answer. After 8 s, or when it says that something is not saved, main asks the user
    // (electron/quitSave.cjs).
    const saveForQuit = async () => {
      let drafts = 0;
      // Skipped when nothing changed: during an import what is on screen is the workspace from before it.
      const flush = () => flushNow({ onlyIfPending: false, exiting: true, skipIfSaved: true, onDrafts: (n) => (drafts = n) });
      const settled = () => userOperationsInFlight() === 0 && pendingSave.current === null;
      await flush();
      // An image being stored or a note being encrypted changes the workspace only when it is done.
      for (let pass = 1; !settled() && pass < SIGN_OUT_SEAL_MAX_PASSES; pass += 1) {
        await whenUserOperationsIdle();
        await flush();
      }
      return { saved: settled() && drafts === 0 };
    };
    const off = window.cadence?.onRequestFlush?.(() => {
      void saveForQuit()
        .catch((err: unknown) => {
          logBackgroundFlushFailure(err);
          return { saved: false };
        })
        .then((answer) => window.cadence?.notifyFlushDone?.(answer));
    });
    return () => {
      off?.();
    };
  }, [flushNow]);

  // Best-effort: flush before the tab goes away (pagehide/unload use sendSync after queue drain; visibility changes stay async).
  useEffect(() => {
    const syncLocalStorageBestEffort = () => {
      const uid = userIdRef.current;
      if (!uid || persistBlockedRef.current || window.cadence?.saveData) return;
      // Sealed for a sign-out: everything is in storage already (see `sealedRef`).
      if (sealedRef.current && pendingSave.current === null && latestDataRef.current === lastWrittenRef.current) return;
      clearSaveTimer();
      const payload = pendingSave.current ?? latestDataRef.current;
      if (!payload) return;
      pendingSave.current = null;
      setHasPendingSave(false);
      // Synchronous on purpose (the page may be gone after this handler), so no Web Lock: plain compare only.
      const r = writeWorkspaceToLocalStorage(uid, payload, writeGenerationRef.current);
      if (r.ok) {
        lastWrittenRef.current = payload;
        writeGenerationRef.current = r.writeGeneration;
        ownSyncWriteGenRef.current = r.writeGeneration;
        localWriteFailedRef.current = false;
        return;
      }
      localWriteFailedRef.current = true;
      if (r.reason === 'write-conflict') {
        // Another tab saved after this one last looked: writing this snapshot would replace its work. Block like
        // the async path; this tab's edits stay in memory so the user can still export them.
        persistBlockedRef.current = true;
        if (typeof r.writeGeneration === 'number') writeGenerationRef.current = r.writeGeneration;
        setLastSaveError({ reason: r.reason, error: r.error, at: Date.now() });
        return;
      }
      // A silent drop here (e.g. QuotaExceeded on a backgrounded mobile tab)
      // is exactly the data loss we must never hide. Re-queue the payload so
      // a later flush can retry, and surface a banner that becomes visible
      // when the tab is foregrounded again.
      pendingSave.current = payload;
      setLastSaveError({ reason: r.reason, error: r.error, at: Date.now() });
    };

    const onPageHide = () => {
      syncLocalStorageBestEffort();
      // A quit has just written everything; closing the window need not write it twice more.
      void flushNow({ onlyIfPending: false, exiting: true, skipIfSaved: true }).catch(logBackgroundFlushFailure);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        syncLocalStorageBestEffort();
        // Every quit and every hidden start pass here: writing again what is on disk would only make one more backup
        // of it, and enough of those push older ones out.
        void flushNow({ onlyIfPending: false, skipIfSaved: true }).catch(logBackgroundFlushFailure);
      }
    };
    // Typing is written on a slow interval, so leaving the window (another app,
    // another window) must not wait for it. Skipped when nothing is pending so
    // plain focus changes never trigger a write.
    const onWindowBlur = () => {
      void flushIfPending().catch(logBackgroundFlushFailure);
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('beforeunload', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      // Unmount (sign-out, account switch): write only what is not on disk yet. After a sign-out the
      // session is gone, so a repeat of the last save would only be refused and logged as a failure.
      void flushNow({ onlyIfPending: false, skipIfSaved: true }).catch(logBackgroundFlushFailure);
    };
  }, [flushNow, flushIfPending]);

  useEffect(() => {
    if (!userId) {
      persistBlockedRef.current = false;
      workspaceUnreadableRef.current = false;
      lastWrittenRef.current = null;
      commitData(null);
      setReady(false);
      setDataLossSuspicion(null);
      return;
    }
    let cancelled = false;
    setReady(false);
    commitData(null);
    setDataLossSuspicion(null);
    void (async () => {
      const loaded = await loadInitial(userId);
      if (cancelled) return;
      // Every failed load blocks saving, whatever its reason: what is in memory is an empty scaffold. A workspace that
      // does not exist yet is not a failure and carries no `loadError`.
      persistBlockedRef.current = !!loaded.loadError;
      workspaceUnreadableRef.current = persistBlockedRef.current;
      writeGenerationRef.current = loaded.writeGeneration;
      localWriteFailedRef.current = false;
      ownSyncWriteGenRef.current = null;
      if (loaded.loadError) {
        setLastSaveError({
          reason: loaded.loadError.reason,
          error: loaded.loadError.error,
          at: Date.now(),
          unreadable: workspaceUnreadableRef.current,
        });
      }
      let merged = loaded.data;
      const seed = sessionStorage.getItem(`${STORAGE_PREFIX}-profile-seed`);
      let seeded = false;
      if (seed?.trim()) {
        sessionStorage.removeItem(`${STORAGE_PREFIX}-profile-seed`);
        const p = merged.profile?.displayName ?? 'Me';
        if (p === 'Me' || p === 'Ben' || !merged.profile?.displayName?.trim()) {
          merged = updateUserProfileFn(merged, { displayName: seed.trim() });
          seeded = true;
        }
      }
      // Boot-time data-loss check. Compare the freshly loaded shape with
      // the last-known-good fingerprint we wrote on the previous save.
      // We do this BEFORE seeding the profile (because the seed write
      // would update the fingerprint and erase the very signal we're
      // looking for).
      try {
        const currentShape = shapeOfData(merged);
        const lastShape = readLastShape(userId);
        // A load that failed read nothing: its scaffold is not "less data", and offering to accept it would let
        // autosave write that scaffold over a file that opens again a moment later.
        if (!workspaceUnreadableRef.current && shouldBlockPersistOnSuspiciousShrink(currentShape, lastShape)) {
          setDataLossSuspicion({
            current: currentShape,
            previous: lastShape!,
            at: Date.now(),
          });
          // CRITICAL: refuse to autosave an empty/shrunk scaffold over a
          // previously healthy workspace. Without this, the integrity
          // banner only warned while the debounced save still overwrote
          // the live file (pre-save backups kept the old bytes, but the
          // user saw an empty app). Restore (replaceAll) or dismiss
          // clears the block.
          persistBlockedRef.current = true;
          // Intentionally DO NOT clear the marker yet — keep it around
          // until the user dismisses the banner OR restores from a
          // backup. That way, even if they sign out and back in, the
          // suspicion fires again (defence against accidentally swiping
          // the banner away on launch).
        }
      } catch (err) {
        console.warn('[cadence] data integrity check failed (continuing)', err);
      }
      // What was read counts as written only when loading changed nothing (a migrated or normalised
      // workspace still has to be written back); a failed load holds nothing this session knows.
      lastWrittenRef.current = !loaded.loadError && loaded.asStored ? loaded.data : null;
      untouchedScaffoldRef.current = loaded.loadError ? merged : null;
      commitData(merged);
      setReady(true);
      // Never seed-write while persist is blocked (would overwrite disk).
      if (seeded && !persistBlockedRef.current) void runPersist(userId, merged);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, runPersist]);

  const scheduleSave = useCallback((next: AppData, kind: SaveKind = 'structural') => {
    const uid = userIdRef.current;
    if (!uid || persistBlockedRef.current || sealedRef.current) return;
    pendingSave.current = next;
    pendingSaveUid.current = uid;
    setHasPendingSave(true);
    const plan = planSaveTimer(kind, Date.now(), saveDueAt.current);
    if (!plan) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveDueAt.current = plan.dueAt;
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      saveDueAt.current = null;
      const payload = pendingSave.current;
      pendingSave.current = null;
      setHasPendingSave(false);
      if (payload) void runPersist(uid, payload);
    }, Math.max(0, plan.dueAt - Date.now()));
  }, [runPersist]);

  const update = useCallback(
    (fn: (d: AppData) => AppData, kind: SaveKind = 'structural'): boolean => {
      // Sealed for a sign-out: refused like a blocked workspace, without a banner.
      if (persistBlockedRef.current || sealedRef.current) return false;
      const prev = latestDataRef.current;
      // No workspace yet (loading, or signed out): there is nothing to edit, and
      // callers must hear that rather than be told the change was applied.
      if (!prev) return false;
      const next = fn(prev);
      latestDataRef.current = next;
      scheduleSave(next, kind);
      setData(next);
      return true;
    },
    [scheduleSave],
  );

  /**
   * `update` for the delete actions, and only for them: what these remove counts as removed by the user. An empty
   * workspace that came about any other way (a bug in some other edit) is still refused by the main process.
   */
  const removeByUser = useCallback(
    (fn: (d: AppData) => AppData): boolean =>
      update((prev) => {
        const next = fn(prev);
        trackRemovedContent(removedContentRef.current, prev, next);
        return next;
      }),
    [update],
  );

  const replaceAll = useCallback(
    (next: AppData): boolean => {
      // Sealed for a sign-out: the incoming snapshot is not applied (a sync pull is pulled again next session).
      if (sealedRef.current) return false;
      const normalized = normalizeData(next);
      persistBlockedRef.current = false;
      workspaceUnreadableRef.current = false;
      commitData(normalized);
      // A replaceAll is either a sync pull or a backup restore — both
      // are explicit "I want this snapshot" events. Clear any
      // data-loss suspicion the boot raised, because the user has now
      // chosen the authoritative state going forward.
      setDataLossSuspicion(null);
      const uid = userIdRef.current;
      if (uid) {
        // Bulk replace (sync pull, restore) is a "import" event, not a
        // typing event — there's no debounce benefit and a high cost if
        // the user backgrounds the app before the debounce timer fires.
        // Mobile Safari is especially aggressive about freezing pages on
        // visibility change, so we persist immediately and clear any
        // pending debounced save that would otherwise overwrite us.
        clearSaveTimer();
        pendingSave.current = null;
        setHasPendingSave(false);
        void runPersist(uid, normalized);
      }
      return true;
    },
    [runPersist],
  );

  const discardPendingLocalEdits = useCallback(async () => {
    clearSaveTimer();
    pendingSave.current = null;
    setHasPendingSave(false);
    persistQueueRef.current.cancelPending();
    await persistQueueRef.current.flush();
  }, []);

  const prepareForExternalWorkspaceReplace = useCallback(async () => {
    suppressSaveErrorsUntilRef.current = Date.now() + 10_000;
    // A replace that then fails must not leave an unreadable workspace without its message; one that works clears it.
    setLastSaveError(keepUnreadable);
    // Pending edits are dropped here by design. Drop them BEFORE the awaits: a save timer an editor hook
    // scheduled a moment ago could otherwise fire while the disk generation is being read and write the
    // pre-replace workspace.
    clearSaveTimer();
    pendingSave.current = null;
    setHasPendingSave(false);
    persistQueueRef.current.cancelPending();
    await syncWriteGenerationFromDisk();
    await discardPendingLocalEdits();
    setLastSaveError(keepUnreadable);
  }, [discardPendingLocalEdits, syncWriteGenerationFromDisk]);

  const applyLoadedWorkspace = useCallback((uid: string, loaded: LoadInitialResult, replaced = false) => {
    // The workspace in memory is about to be replaced wholesale. An edit queued
    // while it was being re-read was built on the old snapshot; saving it later
    // would write that snapshot back over what was just loaded.
    clearSaveTimer();
    pendingSave.current = null;
    setHasPendingSave(false);
    writeGenerationRef.current = loaded.writeGeneration;
    localWriteFailedRef.current = false;
    ownSyncWriteGenRef.current = null;
    const wasUnreadable = workspaceUnreadableRef.current;
    persistBlockedRef.current = !!loaded.loadError;
    workspaceUnreadableRef.current = persistBlockedRef.current;
    if (loaded.loadError) {
      setLastSaveError({
        reason: loaded.loadError.reason,
        error: loaded.loadError.error,
        at: Date.now(),
        unreadable: workspaceUnreadableRef.current,
      });
      // Keep last-known-good shape + suspicion so a failed reload cannot
      // erase the integrity marker with an empty scaffold shape.
      lastWrittenRef.current = null;
      untouchedScaffoldRef.current = loaded.data;
      commitData(loaded.data);
      setReady(true);
      return;
    }
    setLastSaveError(null);
    lastWrittenRef.current = loaded.asStored ? loaded.data : null;
    commitData(loaded.data);
    setReady(true);
    // The first load that opens after a failed one is this session's boot load: it gets the same check, unless
    // the user just restored or imported this workspace.
    const shape = shapeOfData(loaded.data);
    const lastShape = readLastShape(uid);
    if (wasUnreadable && !replaced && lastShape && shouldBlockPersistOnSuspiciousShrink(shape, lastShape)) {
      persistBlockedRef.current = true;
      setDataLossSuspicion({ current: shape, previous: lastShape, at: Date.now() });
      return;
    }
    setDataLossSuspicion(null);
    setLastSavedAt(Date.now());
    try {
      writeLastShape(uid, shape);
    } catch {
      /* best effort */
    }
  }, []);

  const syncFromDisk = useCallback(async (opts?: SyncFromDiskOptions) => {
    const uid = userIdRef.current;
    if (!uid) return;
    // Sealed for a sign-out: the workspace stays as written; the next session reads the disk anyway.
    if (sealedRef.current) return;
    if (opts?.afterExternalReplace) {
      // The main process just replaced the file and the caller flushed BEFORE it
      // started. What is in memory is the pre-replace workspace: writing it would
      // only be refused (or worse, accepted), so no write happens here. The
      // editors are still drained so a late buffer cannot reach the new workspace.
      await runBeforeFlushHooks();
    } else {
      // A reload for any other reason must not drop edits that are still pending.
      // Only pending edits are written (never a blind rewrite of the whole
      // workspace). A blocked workspace has nothing it can write; reloading is
      // how that block is cleared, so that one outcome does not stop us.
      try {
        await flushIfPending();
      } catch (err) {
        if (!isPersistBlockedError(err)) throw err;
      }
    }
    await prepareForRemoteApply();
    await prepareForExternalWorkspaceReplace();
    setReady(false);
    const loaded = await loadInitial(uid);
    applyLoadedWorkspace(uid, loaded, opts?.afterExternalReplace);
    recreatePersistQueue();
  }, [applyLoadedWorkspace, flushIfPending, prepareForExternalWorkspaceReplace, recreatePersistQueue]);

  useEffect(() => {
    const off = window.cadence?.onRemoteUpdated?.(() => {
      void syncFromDisk().catch(logBackgroundFlushFailure);
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, [syncFromDisk]);

  const importWorkspace = useCallback(
    async (next: AppData): Promise<
      { ok: true; attachmentsRestored?: number } | { ok: false; error: string }
    > => {
      const normalized = normalizeData(next);
      const uid = userIdRef.current;
      if (!uid) return { ok: false, error: t('Not signed in.') };
      if (sealedRef.current) return { ok: false, error: t('Signing out. Nothing was imported.') };

      await prepareForRemoteApply();
      try {
        await flushPendingSave();
      } catch (err) {
        // Importing discards pending in-memory edits; never do that over a failed
        // save. A blocked workspace is the exception: importing is how it is cleared.
        if (!isPersistBlockedError(err)) {
          return {
            ok: false,
            error:
              err instanceof Error ? err.message : t('Your latest changes could not be saved, so nothing was imported.'),
          };
        }
      }
      await prepareForExternalWorkspaceReplace();

      const payload = compactAppDataForPersist(normalized);
      let attachmentsRestored: number | undefined;

      if (window.cadence?.importWorkspace) {
        try {
          const r = await window.cadence.importWorkspace(payload);
          if (!r?.ok) {
            return {
              ok: false,
              error: r?.error ?? r?.reason ?? t('Import failed.'),
            };
          }
          if (typeof r.writeGeneration === 'number') {
            writeGenerationRef.current = r.writeGeneration;
          }
          if (typeof r.attachmentsRestored === 'number') {
            attachmentsRestored = r.attachmentsRestored;
          }
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : t('Import failed.'),
          };
        }
      } else {
        // Advance and publish the generation like a normal save, so another tab adopts the import (or blocks if
        // it has unsaved edits) and can never write its pre-import memory over it. No compare: the user chose to
        // replace what is stored.
        const r = await withLocalWriteLock(uid, () => writeWorkspaceToLocalStorage(uid, normalized, null));
        if (!r.ok) return { ok: false, error: r.error };
        writeGenerationRef.current = r.writeGeneration;
      }

      setReady(false);
      const loaded = await loadInitial(uid);
      applyLoadedWorkspace(uid, loaded, true);
      recreatePersistQueue();
      revokeAttachmentBlobUrls();
      return { ok: true, attachmentsRestored };
    },
    [applyLoadedWorkspace, flushPendingSave, prepareForExternalWorkspaceReplace, recreatePersistQueue],
  );

  const reload = useCallback(async (opts?: SyncFromDiskOptions) => {
    await syncFromDisk(opts);
  }, [syncFromDisk]);

  // PWA multi-tab safety. The Electron backend routes concurrent writes through
  // the main-process write-generation; the browser/localStorage backend had no
  // such guard, so two tabs of the same workspace silently clobbered each other
  // (last-write-wins). We listen for the cross-tab `storage` event on the data
  // key and compare the published generation.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (window.cadence?.saveData) return; // Electron has its own conflict path.

    const handleExternalWrite = async (uid: string, incomingGen: number) => {
      // Flush the editor's debounce buffer so a half-typed sentence counts as a
      // real local edit instead of being silently discarded by an adopt.
      await runBeforeFlushHooks();
      // Sealed for a sign-out: keep what this tab wrote; the other tab's write stays in storage.
      if (sealedRef.current) return;
      if (writeGenerationRef.current >= incomingGen) return;
      // An earlier write conflict already blocked this tab: its memory holds edits storage does not have, kept
      // there so the user can export them. Only an unreadable workspace (an empty scaffold) may adopt.
      if (persistBlockedRef.current && !workspaceUnreadableRef.current) return;
      const hasUnsavedLocalEdits =
        pendingSave.current !== null || saveTimer.current !== null || localWriteFailedRef.current;
      if (hasUnsavedLocalEdits) {
        // Adopting would drop this tab's edits; saving would clobber the other
        // tab's write. Block writes and ask the user to reload — same contract
        // as the Electron write-conflict path.
        persistBlockedRef.current = true;
        setLastSaveError({
          reason: 'write-conflict',
          error: WEB_WRITE_CONFLICT_DETAIL,
          at: Date.now(),
        });
        return;
      }
      // No pending local edits — safe to adopt the other tab's snapshot without
      // routing through syncFromDisk (which would re-persist our stale memory).
      const loaded = await loadInitial(uid);
      applyLoadedWorkspace(uid, loaded);
      recreatePersistQueue();
    };

    const onStorage = (e: StorageEvent) => {
      const uid = userIdRef.current;
      if (!uid) return;
      // The generation sidecar is written *after* the data, so reacting to it
      // (in addition to the data key) guarantees we read a fresh generation.
      if (e.key !== storageKeyForUser(uid) && e.key !== generationKeyForUser(uid)) return;
      const incomingGen = readLocalGeneration(uid);
      if (incomingGen <= writeGenerationRef.current) return;
      void handleExternalWrite(uid, incomingGen);
    };

    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [applyLoadedWorkspace, recreatePersistQueue]);

  const dismissDataLossSuspicion = useCallback(() => {
    setDataLossSuspicion(null);
    // Nothing was read, so there is nothing to accept: only a load, an import or a restore lifts that block.
    if (workspaceUnreadableRef.current) return;
    // Explicit accept of the shrunk workspace — allow saves again.
    persistBlockedRef.current = false;
    const uid = userIdRef.current;
    if (!uid) return;
    // Dismissing the banner is an explicit "accept current state as the
    // new normal" gesture. We update the fingerprint so this boot's
    // shape becomes the new baseline; otherwise the banner would fire
    // again on the next launch and the dismissal wouldn't stick.
    if (data) {
      try { writeLastShape(uid, shapeOfData(data)); } catch { /* ignore */ }
    } else {
      clearLastShape(uid);
    }
  }, [data]);

  const api = useMemo<Api>(() => {
    const empty = normalizeData(null);
    const d = data ?? empty;
    return {
      data: d,
      ready: ready && data !== null,
      replaceAll,
      reload,
      importWorkspace,
      syncFromDisk,
      refreshWriteGeneration: syncWriteGenerationFromDisk,
      lastSaveError,
      lastSavedAt,
      saving,
      hasPendingSave,
      clearSaveError: () => setLastSaveError(null),
      dataLossSuspicion,
      dismissDataLossSuspicion,
      currentShape: shapeOfData(d),
      flushPendingSave,
      flushIfPending,
      getLatestSnapshot: () => latestDataRef.current ?? empty,
      isPersistBlocked: () => persistBlockedRef.current,
      isWorkspaceUnreadable: () => workspaceUnreadableRef.current,
      rememberTeam: (teamId) => update((x) => setLastTeamIdFn(x, teamId)),
      setAgentAccessStamp: (stamp) =>
        update((x) => (x.agentAccessStamp === stamp ? x : { ...x, agentAccessStamp: stamp })),
      update,
      addTeam: (name) => update((x) => addTeamFn(x, name)),
      updateTeam: (teamId, patch) => update((x) => updateTeamFn(x, teamId, patch)),
      removeTeam: (teamId) =>
        removeByUser((x) => {
          const personIds = new Set(x.people.filter((p) => p.teamId === teamId).map((p) => p.id));
          for (const it of x.items) {
            if (personIds.has(it.personId)) cancelPendingReminderSlots(it.id);
          }
          return removeTeamFn(x, teamId);
        }),
      addPerson: (teamId, name, title) => update((x) => addPersonFn(x, teamId, name, title)),
      updatePerson: (id, patch) => update((x) => updatePersonFn(x, id, patch)),
      removePerson: (id) =>
        removeByUser((x) => {
          for (const it of x.items) {
            if (it.personId === id) cancelPendingReminderSlots(it.id);
          }
          return removePersonFn(x, id);
        }),
      updateUserProfile: (patch) => update((x) => updateUserProfileFn(x, patch)),
      toggleFavoriteTeam: (teamId) => update((x) => toggleFavoriteTeamFn(x, teamId)),
      updateAISettings: (patch) => update((x) => updateAISettingsFn(x, patch)),
      upsertAIConnection: (connection) => update((x) => upsertAIConnectionFn(x, connection)),
      patchAIConnection: (id, patch) => update((x) => patchAIConnectionFn(x, id, patch)),
      removeAIConnection: (id) => update((x) => removeAIConnectionFn(x, id)),
      setAIRoute: (key, id) => update((x) => setAIRouteFn(x, key, id)),
      addItem: (personId, kind, fields) => update((x) => addItemFn(x, personId, kind, fields ?? {})),
      updateItem: (id, patch) => update((x) => updateItemFn(x, id, patch)),
      toggleItemDone: (id) => update((x) => toggleItemDoneFn(x, id)),
      removeItem: (id) => {
        cancelPendingReminderSlots(id);
        removeByUser((x) => removeItemFn(x, id));
      },
      addTodoGroup: (name) => {
        const id = uuid();
        update((x) => addTodoGroupFn(x, name, id));
        return id;
      },
      updateTodoGroup: (groupId, patch) => update((x) => updateTodoGroupFn(x, groupId, patch)),
      moveTodoGroup: (groupId, direction) => update((x) => moveTodoGroupFn(x, groupId, direction)),
      reorderTodoGroup: (groupId, beforeGroupId) =>
        update((x) => reorderTodoGroupFn(x, groupId, beforeGroupId)),
      clearCompletedInGroup: (groupId, asked) => removeByUser((x) => clearCompletedInGroupFn(x, groupId, asked)),
      markAllCompleteInGroup: (groupId) => update((x) => markAllCompleteInGroupFn(x, groupId)),
      removeTodoGroup: (groupId) => update((x) => removeTodoGroupFn(x, groupId)),
      addTodoItem: (groupId, title, extras) => update((x) => addTodoItemFn(x, groupId, title, extras)),
      // A person's change of a parent takes its sub-tasks along to another list and to the archive.
      updateTodoItem: (id, patch) => update((x) => updateTodoWithSubtasksFn(x, id, patch)),
      reorderTodoItem: (itemId, targetGroupId, beforeItemId) =>
        update((x) => reorderTodoItemFn(x, itemId, targetGroupId, beforeItemId)),
      updateTodoGroupPriority: (groupId, priority) =>
        update((x) => updateTodoGroupPriorityFn(x, groupId, priority)),
      toggleTodoItem: (id) => update((x) => toggleTodoItemFn(x, id)),
      setTodoStatus: (id, status) => update((x) => setTodoStatusFn(x, id, status)),
      removeTodoItem: (id) => {
        cancelPendingReminderSlots(id);
        removeByUser((x) => removeTodoItemFn(x, id));
      },
      addSubTodoItem: (parentId, title, extras) => {
        const id = uuid();
        let added = false;
        const applied = update((x) => {
          const next = addSubTodoItemFn(x, parentId, id, title, extras);
          added = next !== x;
          return next;
        });
        return applied && added ? id : null;
      },
      setTodoParent: (ids, parentId) => {
        let move: TodoMove | null = null;
        const applied = update((x) => {
          const moved: string[] = [];
          const next = ids.reduce((data, id) => {
            const out = setTodoParentFn(data, id, parentId);
            if (out !== data) moved.push(id);
            return out;
          }, x);
          move = moved.length > 0 ? { before: todoPlaces(x.todoItems, moved), after: todoPlaces(next.todoItems, moved) } : null;
          return next;
        });
        return applied ? move : null;
      },
      restoreTodoPlaces: (move) => update((x) => restoreTodoPlacesFn(x, move.before, move.after)),
      setTodoStatusWithSubtasks: (id, status) => update((x) => setTodoStatusWithSubtasksFn(x, id, status)),
      removeTodoItems: (ids) => {
        let removed: RemovedTodos | null = null;
        const applied = removeByUser((x) => {
          const result = removeTodoItemsFn(x, ids);
          removed = result.removed;
          return result.data;
        });
        const gone = removed as RemovedTodos | null;
        if (!applied || !gone || gone.items.length === 0) return null;
        for (const t of gone.items) cancelPendingReminderSlots(t.id);
        return gone;
      },
      restoreTodoItems: (removed) => update((x) => restoreTodoItemsFn(x, removed)),
      linkNoteTodo: (noteId, todoId) => update((x) => linkNoteTodoFn(x, noteId, todoId)),
      unlinkNoteTodo: (noteId, todoId) => update((x) => unlinkNoteTodoFn(x, noteId, todoId)),
      // Generate the id BEFORE the updater runs, so the updater itself is
      // pure (a requirement for React's setState(updater) — StrictMode may
      // run it twice). The view gets the id back synchronously and selects
      // the new note without scanning the resulting list.
      addNote: (groupId?: string) => {
        const id = uuid();
        update((x) => addNoteFn(x, id, groupId));
        return id;
      },
      addNoteGroup: (name, parentId) => {
        const id = uuid();
        update((x) => addNoteGroupFn(x, name, id, parentId));
        return id;
      },
      moveNoteGroup: (groupId, newParentId) => update((x) => moveNoteGroupFn(x, groupId, newParentId)),
      updateNoteGroup: (groupId, patch) => update((x) => updateNoteGroupFn(x, groupId, patch)),
      removeNoteGroup: (groupId) => update((x) => removeNoteGroupFn(x, groupId)),
      replaceNote: (note) => update((x) => replaceNoteFn(x, note)),
      patchNote: (id, patch, opts) =>
        update((x) => patchNoteFn(x, id, patch), opts?.typing ? 'typing' : 'structural'),
      removeNote: (id) => removeByUser((x) => removeNoteFn(x, id)),
      setNotesLock: (lock) => update((x) => setNotesLockFn(x, lock)),
      deleteLockedNotesAndLock: () =>
        removeByUser((x) => setNotesLockFn({ ...x, notes: x.notes.filter((n) => !n.locked) }, undefined)),
      patchUtilityDocument: (patch) => update((x) => patchUtilityDocumentFn(x, patch), 'typing'),
      patchUtilityStructuredText: (patch) =>
        update((x) => patchUtilityStructuredTextFn(x, patch), 'typing'),
      addDocumentTab: () => {
        const id = uuid();
        update((x) => addDocumentTabFn(x, id));
        return id;
      },
      addDocumentTabWithContent: (input) => {
        const id = uuid();
        return update((x) => addDocumentTabWithContentFn(x, id, input)) ? id : null;
      },
      addStructuredTabWithContent: (input) => {
        const id = uuid();
        return update((x) => addStructuredTabWithContentFn(x, id, input)) ? id : null;
      },
      createNoteWithContent: (input) => {
        const id = uuid();
        return update((x) => createNoteWithContentFn(x, id, input)) ? id : null;
      },
      closeDocumentTab: (id) => update((x) => closeDocumentTabFn(x, id)),
      renameDocumentTab: (id, title) => update((x) => renameDocumentTabFn(x, id, title)),
      setActiveDocumentTab: (id) => update((x) => setActiveDocumentTabFn(x, id)),
      patchDocumentTab: (id, patch) => update((x) => patchDocumentTabFn(x, id, patch), 'typing'),
      // A sign-out waits for these: the tab becomes a note only after the editors are drained.
      moveDocumentTabToNote: (tabId, groupId) => trackUserOperation(async () => {
        // The latest keystrokes live in the editors until they are drained.
        await runBeforeFlushHooks();
        const latest = latestDataRef.current;
        if (!latest?.utilityDocumentTabs?.some((t) => t.id === tabId)) return null;
        const noteId = uuid();
        const applied = update(
          (x) => moveDocumentTabToNoteFn(x, { tabId, noteId, groupId }),
          'structural',
        );
        return applied && latestDataRef.current?.notes.some((n) => n.id === noteId) ? noteId : null;
      }),
      moveStructuredTabToNote: (tabId, groupId) => trackUserOperation(async () => {
        await runBeforeFlushHooks();
        const tab = latestDataRef.current?.utilityStructuredTabs?.find((t) => t.id === tabId);
        if (!tab) return null;
        const noteId = uuid();
        const fields = structuredTabNoteFields(tab);
        const applied = update(
          (x) => moveStructuredTabToNoteFn(x, { tabId, noteId, groupId, fields }),
          'structural',
        );
        return applied && latestDataRef.current?.notes.some((n) => n.id === noteId) ? noteId : null;
      }),
      addStructuredTab: () => {
        const id = uuid();
        update((x) => addStructuredTabFn(x, id));
        return id;
      },
      closeStructuredTab: (id) => update((x) => closeStructuredTabFn(x, id)),
      renameStructuredTab: (id, title) => update((x) => renameStructuredTabFn(x, id, title)),
      setActiveStructuredTab: (id) => update((x) => setActiveStructuredTabFn(x, id)),
      patchStructuredTab: (id, patch) => update((x) => patchStructuredTabFn(x, id, patch)),
      upsertUtilityErdDocument: (input) => {
        const id = input.id?.trim() || uuid();
        const payload = { id, title: input.title, document: input.document };
        const current = snapshotStoreRef.current.getSnapshot();
        if (!current) return { ok: false, error: t('Workspace is not ready.') };
        if (persistBlockedRef.current) {
          return { ok: false, error: t('Save is blocked — resolve the workspace issue first.') };
        }
        const preview = upsertUtilityErdDocumentFn(current, payload);
        if (!preview.ok) return { ok: false, error: preview.error };
        const applied = update((x) => {
          const r = upsertUtilityErdDocumentFn(x, payload);
          return r.ok ? r.data : x;
        });
        if (!applied) {
          return { ok: false, error: t('Save is blocked — resolve the workspace issue first.') };
        }
        return { ok: true, id };
      },
      renameUtilityErdDocument: (id, title) => update((x) => renameUtilityErdDocumentFn(x, id, title)),
      removeUtilityErdDocument: (id) => update((x) => removeUtilityErdDocumentFn(x, id)),
      upsertUtilitySketchDocument: (input) => {
        const id = input.id?.trim() || uuid();
        const payload = { id, title: input.title, sceneJson: input.sceneJson };
        const current = snapshotStoreRef.current.getSnapshot();
        if (!current) return { ok: false, error: t('Workspace is not ready.') };
        if (persistBlockedRef.current) {
          return { ok: false, error: t('Save is blocked — resolve the workspace issue first.') };
        }
        const preview = upsertUtilitySketchDocumentFn(current, payload);
        if (!preview.ok) return { ok: false, error: preview.error };
        const applied = update((x) => {
          const r = upsertUtilitySketchDocumentFn(x, payload);
          return r.ok ? r.data : x;
        });
        if (!applied) {
          return { ok: false, error: t('Save is blocked — resolve the workspace issue first.') };
        }
        return { ok: true, id };
      },
      renameUtilitySketchDocument: (id, title) =>
        update((x) => renameUtilitySketchDocumentFn(x, id, title)),
      removeUtilitySketchDocument: (id) => update((x) => removeUtilitySketchDocumentFn(x, id)),
      setDocumentTabArchived: (id, archived) => update((x) => setDocumentTabArchivedFn(x, id, archived)),
      setStructuredTabArchived: (id, archived) => update((x) => setStructuredTabArchivedFn(x, id, archived)),
      setUtilityErdDocumentArchived: (id, archived) => update((x) => setUtilityErdDocumentArchivedFn(x, id, archived)),
      setUtilitySketchDocumentArchived: (id, archived) => update((x) => setUtilitySketchDocumentArchivedFn(x, id, archived)),
      setItemArchived: (id, archived) => update((x) => setItemArchivedFn(x, id, archived)),
    };
  }, [data, ready, update, removeByUser, replaceAll, reload, importWorkspace, syncFromDisk, syncWriteGenerationFromDisk, lastSaveError, lastSavedAt, saving, hasPendingSave, dataLossSuspicion, dismissDataLossSuspicion, flushPendingSave, flushIfPending]);

  const actionsBridgeRef = useRef(api);
  actionsBridgeRef.current = api;

  const stableActions = useMemo(
    () => ({
      replaceAll: (next: AppData) => actionsBridgeRef.current.replaceAll(next),
      reload: (opts?: SyncFromDiskOptions) => actionsBridgeRef.current.reload(opts),
      importWorkspace: (next: AppData) => actionsBridgeRef.current.importWorkspace(next),
      syncFromDisk: (opts?: SyncFromDiskOptions) => actionsBridgeRef.current.syncFromDisk(opts),
      refreshWriteGeneration: () => actionsBridgeRef.current.refreshWriteGeneration(),
      update: (fn: (d: AppData) => AppData, kind?: SaveKind) => actionsBridgeRef.current.update(fn, kind),
      clearSaveError: () => actionsBridgeRef.current.clearSaveError(),
      dismissDataLossSuspicion: () => actionsBridgeRef.current.dismissDataLossSuspicion(),
      flushPendingSave: () => actionsBridgeRef.current.flushPendingSave(),
      flushIfPending: () => actionsBridgeRef.current.flushIfPending(),
      getLatestSnapshot: () => actionsBridgeRef.current.getLatestSnapshot(),
      isPersistBlocked: () => actionsBridgeRef.current.isPersistBlocked(),
      isWorkspaceUnreadable: () => actionsBridgeRef.current.isWorkspaceUnreadable(),
      rememberTeam: (teamId: string) => actionsBridgeRef.current.rememberTeam(teamId),
      setAgentAccessStamp: (stamp: string) => actionsBridgeRef.current.setAgentAccessStamp(stamp),
      addTeam: (name: string) => actionsBridgeRef.current.addTeam(name),
      updateTeam: (teamId: string, patch: Parameters<Api['updateTeam']>[1]) =>
        actionsBridgeRef.current.updateTeam(teamId, patch),
      removeTeam: (teamId: string) => actionsBridgeRef.current.removeTeam(teamId),
      addPerson: (teamId: string, name: string, title?: string) =>
        actionsBridgeRef.current.addPerson(teamId, name, title),
      updatePerson: (id: string, patch: Parameters<Api['updatePerson']>[1]) =>
        actionsBridgeRef.current.updatePerson(id, patch),
      removePerson: (id: string) => actionsBridgeRef.current.removePerson(id),
      updateUserProfile: (patch: Parameters<Api['updateUserProfile']>[0]) =>
        actionsBridgeRef.current.updateUserProfile(patch),
      toggleFavoriteTeam: (teamId: string) => actionsBridgeRef.current.toggleFavoriteTeam(teamId),
      updateAISettings: (patch: Parameters<Api['updateAISettings']>[0]) =>
        actionsBridgeRef.current.updateAISettings(patch),
      upsertAIConnection: (connection: AIConnection) => actionsBridgeRef.current.upsertAIConnection(connection),
      patchAIConnection: (id: string, patch: Parameters<Api['patchAIConnection']>[1]) =>
        actionsBridgeRef.current.patchAIConnection(id, patch),
      removeAIConnection: (id: string) => actionsBridgeRef.current.removeAIConnection(id),
      setAIRoute: (key: 'content' | 'people', id: string) => actionsBridgeRef.current.setAIRoute(key, id),
      addItem: (
        personId: string,
        kind: Parameters<Api['addItem']>[1],
        fields?: Parameters<Api['addItem']>[2],
      ) => actionsBridgeRef.current.addItem(personId, kind, fields),
      updateItem: (id: string, patch: Parameters<Api['updateItem']>[1]) =>
        actionsBridgeRef.current.updateItem(id, patch),
      toggleItemDone: (id: string) => actionsBridgeRef.current.toggleItemDone(id),
      removeItem: (id: string) => actionsBridgeRef.current.removeItem(id),
      addTodoGroup: (name: string) => actionsBridgeRef.current.addTodoGroup(name),
      updateTodoGroup: (groupId: string, patch: Parameters<Api['updateTodoGroup']>[1]) =>
        actionsBridgeRef.current.updateTodoGroup(groupId, patch),
      moveTodoGroup: (groupId: string, direction: 'up' | 'down') =>
        actionsBridgeRef.current.moveTodoGroup(groupId, direction),
      reorderTodoGroup: (groupId: string, beforeGroupId: string | null) =>
        actionsBridgeRef.current.reorderTodoGroup(groupId, beforeGroupId),
      clearCompletedInGroup: (groupId: string, asked?: readonly string[]) => actionsBridgeRef.current.clearCompletedInGroup(groupId, asked),
      markAllCompleteInGroup: (groupId: string) => actionsBridgeRef.current.markAllCompleteInGroup(groupId),
      removeTodoGroup: (groupId: string) => actionsBridgeRef.current.removeTodoGroup(groupId),
      addTodoItem: (
        groupId: string,
        title: string,
        extras?: Parameters<Api['addTodoItem']>[2],
      ) => actionsBridgeRef.current.addTodoItem(groupId, title, extras),
      updateTodoItem: (id: string, patch: Parameters<Api['updateTodoItem']>[1]) =>
        actionsBridgeRef.current.updateTodoItem(id, patch),
      reorderTodoItem: (itemId: string, targetGroupId: string, beforeItemId: string | null) =>
        actionsBridgeRef.current.reorderTodoItem(itemId, targetGroupId, beforeItemId),
      updateTodoGroupPriority: (groupId: string, priority: Parameters<Api['updateTodoGroupPriority']>[1]) =>
        actionsBridgeRef.current.updateTodoGroupPriority(groupId, priority),
      toggleTodoItem: (id: string) => actionsBridgeRef.current.toggleTodoItem(id),
      setTodoStatus: (id: string, status: Parameters<Api['setTodoStatus']>[1]) =>
        actionsBridgeRef.current.setTodoStatus(id, status),
      removeTodoItem: (id: string) => actionsBridgeRef.current.removeTodoItem(id),
      addSubTodoItem: (parentId: string, title: string, extras?: Parameters<Api['addSubTodoItem']>[2]) =>
        actionsBridgeRef.current.addSubTodoItem(parentId, title, extras),
      setTodoParent: (ids: readonly string[], parentId: string | null) => actionsBridgeRef.current.setTodoParent(ids, parentId),
      restoreTodoPlaces: (move: TodoMove) => actionsBridgeRef.current.restoreTodoPlaces(move),
      setTodoStatusWithSubtasks: (id: string, status: TodoStatus) => actionsBridgeRef.current.setTodoStatusWithSubtasks(id, status),
      removeTodoItems: (ids: readonly string[]) => actionsBridgeRef.current.removeTodoItems(ids),
      restoreTodoItems: (removed: RemovedTodos) => actionsBridgeRef.current.restoreTodoItems(removed),
      linkNoteTodo: (noteId: string, todoId: string) =>
        actionsBridgeRef.current.linkNoteTodo(noteId, todoId),
      unlinkNoteTodo: (noteId: string, todoId: string) =>
        actionsBridgeRef.current.unlinkNoteTodo(noteId, todoId),
      addNote: (groupId?: string) => actionsBridgeRef.current.addNote(groupId),
      addNoteGroup: (name: string, parentId?: string) =>
        actionsBridgeRef.current.addNoteGroup(name, parentId),
      moveNoteGroup: (groupId: string, newParentId: string | undefined) =>
        actionsBridgeRef.current.moveNoteGroup(groupId, newParentId),
      updateNoteGroup: (groupId: string, patch: Parameters<Api['updateNoteGroup']>[1]) =>
        actionsBridgeRef.current.updateNoteGroup(groupId, patch),
      removeNoteGroup: (groupId: string) => actionsBridgeRef.current.removeNoteGroup(groupId),
      replaceNote: (note: Parameters<Api['replaceNote']>[0]) => actionsBridgeRef.current.replaceNote(note),
      patchNote: (id: string, patch: Parameters<Api['patchNote']>[1], opts?: Parameters<Api['patchNote']>[2]) =>
        actionsBridgeRef.current.patchNote(id, patch, opts),
      removeNote: (id: string) => actionsBridgeRef.current.removeNote(id),
      setNotesLock: (lock: Parameters<Api['setNotesLock']>[0]) => actionsBridgeRef.current.setNotesLock(lock),
      deleteLockedNotesAndLock: () => actionsBridgeRef.current.deleteLockedNotesAndLock(),
      patchUtilityDocument: (patch: Parameters<Api['patchUtilityDocument']>[0]) =>
        actionsBridgeRef.current.patchUtilityDocument(patch),
      patchUtilityStructuredText: (patch: Parameters<Api['patchUtilityStructuredText']>[0]) =>
        actionsBridgeRef.current.patchUtilityStructuredText(patch),
      addDocumentTab: () => actionsBridgeRef.current.addDocumentTab(),
      addDocumentTabWithContent: (input: Parameters<Api['addDocumentTabWithContent']>[0]) =>
        actionsBridgeRef.current.addDocumentTabWithContent(input),
      addStructuredTabWithContent: (input: Parameters<Api['addStructuredTabWithContent']>[0]) =>
        actionsBridgeRef.current.addStructuredTabWithContent(input),
      createNoteWithContent: (input: Parameters<Api['createNoteWithContent']>[0]) =>
        actionsBridgeRef.current.createNoteWithContent(input),
      closeDocumentTab: (id: string) => actionsBridgeRef.current.closeDocumentTab(id),
      renameDocumentTab: (id: string, title: string) =>
        actionsBridgeRef.current.renameDocumentTab(id, title),
      setActiveDocumentTab: (id: string) => actionsBridgeRef.current.setActiveDocumentTab(id),
      patchDocumentTab: (id: string, patch: Parameters<Api['patchDocumentTab']>[1]) =>
        actionsBridgeRef.current.patchDocumentTab(id, patch),
      moveDocumentTabToNote: (tabId: string, groupId?: string) =>
        actionsBridgeRef.current.moveDocumentTabToNote(tabId, groupId),
      moveStructuredTabToNote: (tabId: string, groupId?: string) =>
        actionsBridgeRef.current.moveStructuredTabToNote(tabId, groupId),
      addStructuredTab: () => actionsBridgeRef.current.addStructuredTab(),
      closeStructuredTab: (id: string) => actionsBridgeRef.current.closeStructuredTab(id),
      renameStructuredTab: (id: string, title: string) =>
        actionsBridgeRef.current.renameStructuredTab(id, title),
      setActiveStructuredTab: (id: string) => actionsBridgeRef.current.setActiveStructuredTab(id),
      patchStructuredTab: (id: string, patch: Parameters<Api['patchStructuredTab']>[1]) =>
        actionsBridgeRef.current.patchStructuredTab(id, patch),
      upsertUtilityErdDocument: (input: Parameters<Api['upsertUtilityErdDocument']>[0]) =>
        actionsBridgeRef.current.upsertUtilityErdDocument(input),
      renameUtilityErdDocument: (id: string, title: string) =>
        actionsBridgeRef.current.renameUtilityErdDocument(id, title),
      removeUtilityErdDocument: (id: string) => actionsBridgeRef.current.removeUtilityErdDocument(id),
      upsertUtilitySketchDocument: (input: Parameters<Api['upsertUtilitySketchDocument']>[0]) =>
        actionsBridgeRef.current.upsertUtilitySketchDocument(input),
      renameUtilitySketchDocument: (id: string, title: string) =>
        actionsBridgeRef.current.renameUtilitySketchDocument(id, title),
      removeUtilitySketchDocument: (id: string) =>
        actionsBridgeRef.current.removeUtilitySketchDocument(id),
      setDocumentTabArchived: (id: string, archived: boolean) =>
        actionsBridgeRef.current.setDocumentTabArchived(id, archived),
      setStructuredTabArchived: (id: string, archived: boolean) =>
        actionsBridgeRef.current.setStructuredTabArchived(id, archived),
      setUtilityErdDocumentArchived: (id: string, archived: boolean) =>
        actionsBridgeRef.current.setUtilityErdDocumentArchived(id, archived),
      setUtilitySketchDocumentArchived: (id: string, archived: boolean) =>
        actionsBridgeRef.current.setUtilitySketchDocumentArchived(id, archived),
      setItemArchived: (id: string, archived: boolean) =>
        actionsBridgeRef.current.setItemArchived(id, archived),
    }),
    [],
  );

  return (
    <SnapshotStoreCtx.Provider value={snapshotStoreRef.current}>
      <PersistStoreCtx.Provider value={persistStoreRef.current}>
        <ActionsCtx.Provider value={stableActions}>
          <Ctx.Provider value={api}>{children}</Ctx.Provider>
        </ActionsCtx.Provider>
      </PersistStoreCtx.Provider>
    </SnapshotStoreCtx.Provider>
  );
}

export function useAppData(): Api {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData outside provider');
  return v;
}

/**
 * Subscribe to a slice of AppData without re-rendering on unrelated mutations.
 * Prefer this over `useAppData().data` in list/detail views.
 */
export function useAppDataSelector<T>(
  selector: (data: AppData) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const store = useContext(SnapshotStoreCtx);
  if (!store) throw new Error('useAppDataSelector outside provider');

  const emptyRef = useRef<AppData | null>(null);
  if (emptyRef.current === null) emptyRef.current = normalizeData(null);

  // Rebuilt whenever the `selector`/`isEqual` identity changes (so closure
  // params like a route `teamId` stay correct). See createAppDataSelectionMemo
  // for why the same-snapshot short-circuit is required to avoid an infinite
  // render loop with object-returning selectors.
  const getSelection = useMemo(
    () => createAppDataSelectionMemo(selector, isEqual),
    [selector, isEqual],
  );

  return useSyncExternalStore(
    store.subscribe,
    () => getSelection(store.getSnapshot() ?? emptyRef.current!),
    () => getSelection(emptyRef.current!),
  );
}

/** Stable mutation API — does not subscribe to data snapshots. */
export function useAppDataActions(): Omit<
  Api,
  'data' | 'ready' | 'lastSaveError' | 'lastSavedAt' | 'saving' | 'hasPendingSave' | 'dataLossSuspicion' | 'currentShape'
> {
  const v = useContext(ActionsCtx);
  if (!v) throw new Error('useAppDataActions outside provider');
  return v;
}

/** Persist / save status without subscribing to workspace data mutations. */
export function usePersistStatus() {
  const store = useContext(PersistStoreCtx);
  const { clearSaveError, dismissDataLossSuspicion } = useAppDataActions();
  if (!store) throw new Error('usePersistStatus outside provider');
  const status = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { ...status, clearSaveError, dismissDataLossSuspicion };
}

/**
 * Returns the next reminder timestamp for a recurring reminder, advancing by a
 * single cycle so the user can catch up on missed runs incrementally instead of
 * all at once. Delegates to the shared {@link advanceReminderOnce} so the
 * renderer firing path, the agenda projection and the Electron engine all agree
 * on the recurrence math.
 */
const advanceReminder = advanceReminderOnce;

async function fireReminderNotification(title: string, body: string): Promise<boolean> {
  if (window.cadence?.showNotification) {
    try {
      return (await window.cadence.showNotification({ title, body })) === true;
    } catch {
      /* fall through to browser API */
    }
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      // eslint-disable-next-line no-new
      new Notification(title, { body });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function nextPendingReminderAt(data: AppData, now: number): number | null {
  let next: number | null = null;
  const consider = (id: string, remindAt: string | undefined, skip: boolean) => {
    if (skip || !remindAt || isReminderSlotNotified(data.notifiedReminderIds, id, remindAt)) return;
    const t = Date.parse(remindAt);
    if (Number.isNaN(t) || t <= now) return;
    next = next === null ? t : Math.min(next, t);
  };
  for (const it of data.items) consider(it.id, it.remindAt, it.done || it.archived === true);
  for (const t of data.todoItems) {
    consider(t.id, t.remindAt, t.status === 'done' || t.status === 'cancelled');
  }
  return next;
}

export function useReminderWatcher() {
  const { data, update, ready } = useAppData();
  const electronReminders = typeof window !== 'undefined' && !!window.cadence?.syncReminders;
  const pwaOsReminders = supportsPwaOsSchedule();
  // Hold the freshest data + update fn in a ref so the timer effect itself
  // can stay mounted across renders. Putting `data.items` etc in the effect
  // deps means every keystroke that changes anything reachable from `data`
  // tears down and rebuilds timers, which both leaks timer identities and
  // causes a fresh `tick()` to run on every state change.
  const latest = useRef({ data, update });
  latest.current = { data, update };
  const scheduleNextRef = useRef<(() => void) | null>(null);

  const reminderSignature = useMemo(() => {
    const parts: string[] = [];
    for (const t of data.todoItems) {
      if (!t.remindAt || t.status === 'done' || t.status === 'cancelled') continue;
      if (isReminderSlotNotified(data.notifiedReminderIds, t.id, t.remindAt)) continue;
      parts.push(`t:${t.id}:${t.remindAt}:${t.remindRepeat ?? ''}`);
    }
    for (const it of data.items) {
      if (!it.remindAt || it.done || it.archived === true) continue;
      if (isReminderSlotNotified(data.notifiedReminderIds, it.id, it.remindAt)) continue;
      parts.push(`i:${it.id}:${it.remindAt}:${it.remindRepeat ?? ''}`);
    }
    return parts.join('|');
  }, [data.todoItems, data.items, data.notifiedReminderIds]);

  useEffect(() => {
    if (!ready) return;
    if (electronReminders) return;

    // Notification permission is asked from the click that sets a reminder
    // (requestNotificationPermissionFromGesture): Safari refuses a request made on load.

    let timeoutId: number | undefined;
    let intervalId: number | undefined;

    const scheduleNext = () => {
      if (pwaOsReminders) return;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      timeoutId = undefined;
      const nextAt = nextPendingReminderAt(latest.current.data, Date.now());
      if (nextAt === null) return;
      const delay = Math.max(250, nextAt - Date.now() + 100);
      timeoutId = window.setTimeout(() => {
        void runTick();
      }, delay);
    };
    scheduleNextRef.current = scheduleNext;

    const runTick = async () => {
      const { data: d, update: up } = latest.current;
      const now = Date.now();

      // Two parallel "due" pools: the legacy team-scoped `items` (1:1
      // assigned tasks / coaching prompts) and the personal `todoItems`
      // (to-do list). Both gained `remindAt` independently; surface them
      // in one notification batch so a user with both kinds of reminders
      // doesn't get hammered twice in a single tick.
      const dueItemIds: string[] = [];
      for (const it of d.items) {
        if (!it.remindAt || it.done || it.archived === true) continue;
        const t = Date.parse(it.remindAt);
        if (Number.isNaN(t) || t > now) continue;
        if (isReminderSlotNotified(d.notifiedReminderIds, it.id, it.remindAt)) continue;
        dueItemIds.push(it.id);
      }
      const dueTodoIds: string[] = [];
      for (const t of d.todoItems) {
        if (!t.remindAt) continue;
        // Skip rows that are no longer pending — completing / cancelling a
        // todo silently dismisses its reminder, no extra UI needed.
        if (t.status === 'done' || t.status === 'cancelled') continue;
        const ts = Date.parse(t.remindAt);
        if (Number.isNaN(ts) || ts > now) continue;
        if (isReminderSlotNotified(d.notifiedReminderIds, t.id, t.remindAt)) continue;
        dueTodoIds.push(t.id);
      }

      if (dueItemIds.length === 0 && dueTodoIds.length === 0) {
        scheduleNext();
        return;
      }

      // Index people/teams/groups once for O(1) lookups instead of O(n) per due id.
      const peopleById = new Map(d.people.map((p) => [p.id, p]));
      const teamsById = new Map(d.teams.map((t) => [t.id, t]));
      const todoGroupsById = new Map(d.todoGroups.map((g) => [g.id, g]));

      const recurringItemAdvances: Record<string, string> = {};
      const recurringTodoAdvances: Record<string, string> = {};
      const firedItemIds = new Set<string>();
      const firedTodoIds = new Set<string>();

      for (const id of dueItemIds) {
        const it = d.items.find((x) => x.id === id);
        if (!it) continue;
        const person = peopleById.get(it.personId);
        const team = person ? teamsById.get(person.teamId) : undefined;
        const label = [team?.name, person?.name].filter(Boolean).join(' · ') || t('Item');
        const title = it.kind === 'task' ? t('Task reminder') : t('Reminder');
        const ok = await fireReminderNotification(title, `${label}: ${it.title || t('(untitled)')}`);
        if (!ok) continue;
        firedItemIds.add(id);
        if (it.remindRepeat && it.remindAt) {
          const next = advanceReminder(it.remindAt, it.remindRepeat);
          if (next) recurringItemAdvances[id] = next;
        }
      }

      for (const id of dueTodoIds) {
        const todo = d.todoItems.find((x) => x.id === id);
        if (!todo) continue;
        const group = todoGroupsById.get(todo.groupId);
        const label = group?.name || t('Todo');
        const ok = await fireReminderNotification(t('Todo reminder'), `${label}: ${todo.title || t('(untitled)')}`);
        if (!ok) continue;
        firedTodoIds.add(id);
        if (todo.remindRepeat && todo.remindAt) {
          const next = advanceReminder(todo.remindAt, todo.remindRepeat);
          if (next) recurringTodoAdvances[id] = next;
        }
      }

      if (firedItemIds.size === 0 && firedTodoIds.size === 0) {
        scheduleNext();
        return;
      }

      const advanceItemIds = new Set(Object.keys(recurringItemAdvances));
      const advanceTodoIds = new Set(Object.keys(recurringTodoAdvances));
      const oneShotDueKeys: string[] = [];
      for (const id of firedItemIds) {
        if (advanceItemIds.has(id)) continue;
        const it = d.items.find((x) => x.id === id);
        if (it?.remindAt) oneShotDueKeys.push(reminderNotifyKey(id, it.remindAt));
      }
      for (const id of firedTodoIds) {
        if (advanceTodoIds.has(id)) continue;
        const t = d.todoItems.find((x) => x.id === id);
        if (t?.remindAt) oneShotDueKeys.push(reminderNotifyKey(id, t.remindAt));
      }

      up((prev) => ({
        ...prev,
        notifiedReminderIds: [...new Set([...prev.notifiedReminderIds, ...oneShotDueKeys])],
        items: advanceItemIds.size
          ? prev.items.map((x) =>
              recurringItemAdvances[x.id]
                ? { ...x, remindAt: recurringItemAdvances[x.id], updatedAt: new Date().toISOString() }
                : x,
            )
          : prev.items,
        todoItems: advanceTodoIds.size
          ? prev.todoItems.map((x) =>
              recurringTodoAdvances[x.id]
                ? { ...x, remindAt: recurringTodoAdvances[x.id], updatedAt: new Date().toISOString() }
                : x,
            )
          : prev.todoItems,
      }));
      scheduleNext();
    };

    void runTick();
    if (!pwaOsReminders) {
      intervalId = window.setInterval(() => {
        void runTick();
      }, 30_000);
    } else {
      const onVisible = () => {
        if (document.visibilityState === 'visible') void runTick();
      };
      document.addEventListener('visibilitychange', onVisible);
      return () => {
        document.removeEventListener('visibilitychange', onVisible);
        scheduleNextRef.current = null;
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      };
    }
    scheduleNext();

    return () => {
      scheduleNextRef.current = null;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      if (intervalId !== undefined) window.clearInterval(intervalId);
    };
    // Only `ready` belongs in the deps. Everything else flows through `latest`.
  }, [ready, electronReminders, pwaOsReminders]);

  useEffect(() => {
    if (!ready) return;
    scheduleNextRef.current?.();
  }, [ready, reminderSignature, electronReminders, pwaOsReminders]);
}

/** Sync future reminder slots to the PWA service worker (Chrome Notification Triggers). */
export function usePwaReminderBridge() {
  const { data, ready, update } = useAppData();
  const pwaOsReminders = supportsPwaOsSchedule();

  useEffect(() => {
    if (!ready || !pwaOsReminders) return;
    const slots = collectFutureReminderSlots(data);
    void postReminderSyncToServiceWorker(slots);
  }, [ready, pwaOsReminders, data.todoItems, data.items, data.notifiedReminderIds]);

  useEffect(() => {
    if (!ready || !pwaOsReminders) return;

    const reconcileDelivered = async () => {
      const keys = await collectPwaDeliveredSlotKeys();
      if (!keys.length) return;
      update((prev) => {
        const nextNotified = [...prev.notifiedReminderIds];
        const todoAdvances: Record<string, string> = {};
        const itemAdvances: Record<string, string> = {};
        let notifiedChanged = false;

        for (const key of keys) {
          const sep = key.indexOf('\u0001');
          if (sep === -1) continue;
          const itemId = key.slice(0, sep);
          const remindAt = key.slice(sep + 1);
          if (isReminderSlotNotified(prev.notifiedReminderIds, itemId, remindAt)) continue;

          const todo = prev.todoItems.find((t) => t.id === itemId);
          const teamItem = todo ? undefined : prev.items.find((it) => it.id === itemId);
          const target = todo ?? teamItem;
          // Only reconcile a slot that still matches the item's CURRENT
          // schedule; a stale delivered tag (already rolled forward by an
          // earlier reconcile) is ignored so we never double-advance.
          if (!target || target.remindAt !== remindAt) continue;

          if (target.remindRepeat) {
            // Recurring: roll the schedule forward one cycle instead of marking
            // the slot notified, mirroring the in-app watcher and the Electron
            // engine. Without this a recurring reminder delivered by the service
            // worker (tab closed) fires exactly once and never re-schedules.
            const next = advanceReminder(remindAt, target.remindRepeat);
            if (next) {
              if (todo) todoAdvances[itemId] = next;
              else itemAdvances[itemId] = next;
              continue;
            }
          }
          // One-shot (or an unparseable repeat): mark notified so the SW's
          // catch-up ping can't re-fire the same slot.
          if (!nextNotified.includes(key)) {
            nextNotified.push(key);
            notifiedChanged = true;
          }
        }

        const advancedTodoIds = Object.keys(todoAdvances);
        const advancedItemIds = Object.keys(itemAdvances);
        if (!notifiedChanged && advancedTodoIds.length === 0 && advancedItemIds.length === 0) {
          return prev;
        }

        const nowIso = new Date().toISOString();
        return {
          ...prev,
          notifiedReminderIds: notifiedChanged ? nextNotified : prev.notifiedReminderIds,
          todoItems: advancedTodoIds.length
            ? prev.todoItems.map((t) =>
                todoAdvances[t.id]
                  ? { ...t, remindAt: todoAdvances[t.id], updatedAt: nowIso }
                  : t,
              )
            : prev.todoItems,
          items: advancedItemIds.length
            ? prev.items.map((it) =>
                itemAdvances[it.id]
                  ? { ...it, remindAt: itemAdvances[it.id], updatedAt: nowIso }
                  : it,
              )
            : prev.items,
        };
      });
    };

    void reconcileDelivered();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reconcileDelivered();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [ready, pwaOsReminders, update]);
}

/** Wire renderer state to Electron main-process reminder scheduler. */
export function useElectronReminderBridge() {
  const { data, ready, update } = useAppData();
  const dataRef = useRef(data);
  dataRef.current = data;

  const reminderSignature = useMemo(() => {
    const parts: string[] = [];
    for (const t of data.todoItems) {
      if (!t.remindAt || t.status === 'done' || t.status === 'cancelled') continue;
      if (isReminderSlotNotified(data.notifiedReminderIds, t.id, t.remindAt)) continue;
      parts.push(`t:${t.id}:${t.remindAt}:${t.remindRepeat ?? ''}`);
    }
    for (const it of data.items) {
      if (!it.remindAt || it.done || it.archived === true) continue;
      if (isReminderSlotNotified(data.notifiedReminderIds, it.id, it.remindAt)) continue;
      parts.push(`i:${it.id}:${it.remindAt}:${it.remindRepeat ?? ''}`);
    }
    return parts.join('|');
  }, [data.todoItems, data.items, data.notifiedReminderIds]);

  useEffect(() => {
    if (!ready || !window.cadence?.syncReminders) return;
    void window.cadence.syncReminders(dataRef.current);
  }, [ready, reminderSignature]);

  useEffect(() => {
    const off = window.cadence?.onReminderEvent?.((evt) => {
      if (!evt?.data) return;
      if (evt.type === 'fired' || evt.type === 'delivered-sync') {
        const disk = normalizeData(evt.data as AppData);
        update((prev) => mergeReminderEventIntoAppData(prev, disk));
      }
    });
    return () => {
      off?.();
    };
  }, [update]);
}
