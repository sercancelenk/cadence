import { t, tc } from '../../lib/i18n';
import { uuid } from '../../lib/uuid';
import { parseErdDocument, type ErdDocument } from '../../lib/erd/erdModel';
import type { Label } from './labels';
import { UnsupportedDataVersionError } from './unsupportedDataVersion';

export * from './labels';
export { UnsupportedDataVersionError, isUnsupportedDataVersionError } from './unsupportedDataVersion';

/** Legacy single-team self identifier (used during migration). */
export const LEGACY_SELF_PERSON_ID = '__self';

export type ItemKind = 'task' | 'note' | 'goal' | 'document' | 'feedback';

export type GoalStatus = 'planned' | 'active' | 'completed' | 'cancelled';

export const GOAL_STATUS_OPTIONS: { value: GoalStatus; label: string }[] = [
  { value: 'planned', label: t('Planned') },
  { value: 'active', label: t('In progress') },
  { value: 'completed', label: t('Completed') },
  { value: 'cancelled', label: t('Cancelled') },
];

export type FeedbackKind = 'praise' | 'coaching' | 'concern';

export const FEEDBACK_KIND_OPTIONS: { value: FeedbackKind; label: string; tone: string }[] = [
  { value: 'praise', label: t('Praise'), tone: 'ok' },
  { value: 'coaching', label: t('Coaching'), tone: 'info' },
  { value: 'concern', label: t('Concern'), tone: 'danger' },
];

export type TeamStatus = 'active' | 'paused' | 'archived';

export interface Team {
  id: string;
  name: string;
  createdAt: string;
  /** Team status (UI + filtering). */
  status?: TeamStatus;
}

export interface UserProfile {
  displayName: string;
  /** Ordered list of favourite team ids (first → highest priority). */
  favoriteTeamIds: string[];
  jobTitle?: string;
  department?: string;
  phone?: string;
  /** Short bio / about. */
  bio?: string;
  /** Optional avatar as a data: URL (PNG/JPEG/WebP). Stored alongside profile data. */
  avatarDataUrl?: string;
}

export interface Person {
  id: string;
  teamId: string;
  name: string;
  title?: string;
  isSelf?: boolean;
  /** Free-form notes / 1:1 scratchpad (per person). */
  scratchpad?: string;
  /**
   * `'prosemirror'` when `scratchpad` is JSON; absent / `'markdown'` = legacy markdown.
   * Expand-only — older builds keep the string via withExtras.
   */
  scratchpadFormat?: 'markdown' | 'prosemirror';
  /** Denormalised search / preview index for the scratchpad. */
  scratchpadPlainText?: string;
  /** Persistent 1:1 meeting agenda. Cleared and carry-over on archive. */
  agenda?: string;
  /** Same contract as `scratchpadFormat` for the meeting agenda. */
  agendaFormat?: 'markdown' | 'prosemirror';
  agendaPlainText?: string;
  createdAt: string;
}

/**
 * Archive marker shared by every record that can be shelved. Archiving is a
 * flag only: the record keeps its place in its array, so restoring clears the
 * two fields and nothing else. `archived` is `true` or absent, never `false`.
 */
export interface ArchiveStamp {
  archived?: boolean;
  /** ISO time the record was archived; cleared on restore. */
  archivedAt?: string;
}

export interface Item extends ArchiveStamp {
  id: string;
  personId: string;
  kind: ItemKind;
  title: string;
  body: string;
  /**
   * `'prosemirror'` when `body` is JSON; absent / `'markdown'` = legacy markdown.
   * Mirrors Notes/Todos — expand-only dual-read.
   */
  bodyFormat?: 'markdown' | 'prosemirror';
  /** Denormalised search / AI / preview index for the item body. */
  bodyPlainText?: string;
  /** Optional free-form category (e.g. Initiative, Operations). */
  category?: string;
  /** Goal / task deadline. */
  dueAt?: string;
  /** Goal start date. */
  startAt?: string;
  /** Goal workflow status; relevant only when kind === 'goal'. */
  goalStatus?: GoalStatus;
  /** Feedback tone; relevant only when kind === 'feedback'. */
  feedbackKind?: FeedbackKind;
  remindAt?: string;
  /** Optional reminder recurrence ('daily' | 'weekly' | 'monthly'); fires repeatedly when set. */
  remindRepeat?: ReminderRepeat;
  done: boolean;
  doneAt?: string;
  url?: string;
  createdAt: string;
  updatedAt: string;
}

export type ReminderRepeat = 'daily' | 'weekly' | 'monthly';

export const REMIND_REPEAT_OPTIONS: { value: '' | ReminderRepeat; label: string }[] = [
  { value: '', label: t('One-time') },
  { value: 'daily', label: t('Daily') },
  { value: 'weekly', label: t('Weekly') },
  { value: 'monthly', label: t('Monthly') },
];

export type Priority = 'low' | 'normal' | 'high' | 'urgent';

export const PRIORITY_OPTIONS: { value: Priority; label: string; rank: number; tone: string }[] = [
  { value: 'urgent', label: t('Urgent'), rank: 0, tone: 'danger' },
  { value: 'high', label: t('High'), rank: 1, tone: 'warn' },
  { value: 'normal', label: t('Normal'), rank: 2, tone: 'info' },
  { value: 'low', label: t('Low'), rank: 3, tone: 'muted' },
];

export function priorityRank(p: Priority | undefined): number {
  if (!p) return 2;
  return PRIORITY_OPTIONS.find((o) => o.value === p)?.rank ?? 2;
}

export interface TodoGroup {
  id: string;
  name: string;
  sortOrder: number;
  /** Pinned groups are sorted above the rest, in their pinned order. */
  pinned?: boolean;
  /** Archived groups are hidden from the main view by default. */
  archived?: boolean;
  /** ISO time the list was archived; cleared on restore. */
  archivedAt?: string;
  /** Optional priority for the entire list (used for cross-list ordering). */
  priority?: Priority;
  createdAt: string;
}

/**
 * Lifecycle status of a to-do item.
 *
 * The earlier model only had a `done: boolean` flag. That worked for a
 * one-off checklist but stopped scaling once people started using the
 * to-dos page as a lightweight project tracker — "I started this but
 * haven't finished" and "I decided not to do this" need their own
 * states or they pollute the open / completed buckets.
 *
 * The set is intentionally Kanban-shaped and small:
 *   - `todo`         — not started yet (default for fresh rows)
 *   - `in_progress`  — actively working on it
 *   - `done`         — finished; equivalent to the legacy `done: true`
 *   - `cancelled`    — explicitly dropped; not counted as overdue and
 *                      excluded from completion-rate denominators
 *
 * `done: boolean` is kept on disk for back-compat (older builds reading
 * a newer file still know what's complete). It is always derived from
 * `status` on every write — never set independently.
 */
export type TodoStatus = 'todo' | 'in_progress' | 'done' | 'cancelled';

export const TODO_STATUS_OPTIONS: {
  value: TodoStatus;
  label: string;
  /** Short label used inside compact badges. */
  shortLabel: string;
  /** Lower = earlier in Kanban-style sort. */
  rank: number;
  /** Reused by `.badge--<tone>` styling in `app.css`. */
  tone: 'info' | 'warn' | 'ok' | 'muted';
}[] = [
  { value: 'todo',        label: t('To do'),    shortLabel: t('To do'), rank: 0, tone: 'info' },
  { value: 'in_progress', label: t('In progress'), shortLabel: tc('status', 'WIP'), rank: 1, tone: 'warn' },
  { value: 'done',        label: t('Done'),     shortLabel: t('Done'), rank: 2, tone: 'ok' },
  { value: 'cancelled',   label: t('Cancelled'), shortLabel: tc('status', 'Cancel'), rank: 3, tone: 'muted' },
];

export function todoStatusRank(s: TodoStatus | undefined): number {
  return TODO_STATUS_OPTIONS.find((o) => o.value === s)?.rank ?? 0;
}

/** True iff the item is still open (counts towards "open tasks" stats). */
export function isTodoOpen(status: TodoStatus | undefined): boolean {
  return status === 'todo' || status === 'in_progress';
}

export interface TodoItem {
  id: string;
  groupId: string;
  title: string;
  /**
   * Optional long-form description for the task. After the rich editor,
   * `bodyFormat: 'prosemirror'` stores ProseMirror JSON; legacy rows omit
   * the field and stay markdown until first edit.
   */
  body?: string;
  /** `'prosemirror'` when `body` is JSON; absent = legacy markdown. */
  bodyFormat?: 'markdown' | 'prosemirror';
  /** Denormalised plain text for search and AI (updated on every save). */
  bodyPlainText?: string;
  /**
   * Lifecycle status. Always present after a `parseTodoItems` round-trip;
   * older files written before this field existed are migrated from
   * `done` on load (`done: true` → `'done'`, otherwise `'todo'`).
   */
  status: TodoStatus;
  /**
   * Legacy completion flag. Kept in lockstep with `status === 'done'`
   * so older readers and exported backups still report the right
   * checkbox state. New code should branch on `status`, not `done`.
   */
  done: boolean;
  /** Timestamp the item transitioned into `done` (used by analytics). */
  doneAt?: string;
  /**
   * When the task was cancelled, so archiving or editing it later does not move it in Activity. Optional and
   * expand-only: older builds keep it (`withExtras`). It counts only while `status` is `cancelled`; without it, the
   * task was cancelled in an older build and `updatedAt` is the best that is known.
   */
  cancelledAt?: string;
  dueAt?: string;
  /** Per-item priority (urgent / high / normal / low). */
  priority?: Priority;
  /**
   * When to fire a desktop / browser reminder for this todo.
   *
   * Schema-wise this is independent from `dueAt` (you can have a
   * reminder without a deadline, e.g. "ping me at 10am about this
   * open-ended task"), but the schedule popover currently mirrors
   * `dueAt` whenever the user toggles reminders on — that's the most
   * common case and avoids a separate "pick a reminder date" UI.
   * Power-users (or sync from another device) can still write the
   * fields independently.
   */
  remindAt?: string;
  /**
   * Optional recurrence for the reminder ('daily' | 'weekly' | 'monthly').
   * When the reminder fires and a repeat is set, `useReminderWatcher`
   * advances `remindAt` to the next occurrence instead of marking it as
   * notified once.
   */
  remindRepeat?: ReminderRepeat;
  /** Order index within the group. Lower comes first. */
  sortOrder?: number;
  /**
   * Optional reference to the note this task was derived from (AI extract /
   * addTodoItem). Dual-read into `noteTodoLinks` on load when the note still
   * exists. Explicit unlink clears this so ensure cannot resurrect the pair.
   * Note delete does NOT clear it (backup undo can restore the back-link);
   * ensure skips missing notes so orphan pills are not re-created from it.
   */
  sourceNoteId?: string;
  /**
   * Personal planning hub (Eisenhower matrix) — optional; does not affect
   * list views or team todo workflows when unset/false.
   */
  planInHub?: boolean;
  /** Manual importance axis for planning hub. */
  planImportant?: boolean;
  /** Manual urgency axis for planning hub. */
  planUrgent?: boolean;
  /** Pin to today's focus strip (max enforced in Planning UI). */
  planFocusToday?: boolean;
  /**
   * User's own position inside its planning quadrant (ascending). Optional and
   * expand-only: unset rows sort after ordered ones, in their list order.
   */
  planOrder?: number;
  /** When true, hidden from active lists until unarchived. */
  archived?: boolean;
  /** ISO time the task was archived; cleared on restore. */
  archivedAt?: string;
  /**
   * Id of the desktop quick capture that created this task. Optional and expand-only: written only by
   * quick capture, so a retry of the same capture (after a main window reload) finds it and creates nothing.
   */
  quickCaptureId?: string;
  /**
   * The task this one is a sub-task of. Optional and expand-only: older builds keep it (`withExtras`) and show a
   * plain task. Whether it counts is decided on every read (`todoTree.ts`), never by rewriting it.
   */
  parentId?: string;
  /** Its labels, by id (`labels.ts`). Absent: none. Expand-only: older builds keep it (`withExtras`). */
  labelIds?: string[];
  createdAt: string;
  updatedAt: string;
}

/** When a finished task was done or cancelled; undefined while it is open. Archiving does not move it. */
export function todoFinishedAt(item: Pick<TodoItem, 'status' | 'doneAt' | 'cancelledAt' | 'updatedAt'>): string | undefined {
  if (item.status === 'done') return item.doneAt ?? item.updatedAt;
  return item.status === 'cancelled' ? item.cancelledAt ?? item.updatedAt : undefined;
}

/** The same as a time, for a report: a date that cannot be read (an imported file) gives way to the next best one. */
export function todoFinishedTime(item: Pick<TodoItem, 'status' | 'doneAt' | 'cancelledAt' | 'updatedAt' | 'createdAt'>): Date | null {
  const finished = todoFinishedAt(item);
  if (finished === undefined) return null;
  return [finished, item.updatedAt, item.createdAt].map((v) => new Date(v)).find((d) => !Number.isNaN(d.getTime())) ?? null;
}

/** True when the task is shelved in the archived view (not deleted). */
export function isTodoItemArchived(item: Pick<TodoItem, 'archived'>): boolean {
  return item.archived === true;
}

export const DATA_VERSION = 3 as const;

/**
 * `gateway` is any OpenAI-compatible HTTP gateway (OmniRoute, LiteLLM, Ollama,
 * a self-hosted proxy, …) reached through `AISettings.baseUrl`.
 */
export type AIProvider = 'anthropic' | 'openai' | 'gemini' | 'gateway';

export const AI_PROVIDER_OPTIONS: {
  value: AIProvider;
  label: string;
  defaultModel: string;
  /**
   * Short list of currently-valid model names we surface in the UI so users
   * don't have to dig through provider release notes. Keep the most useful
   * default first — that's the one we suggest in the placeholder.
   */
  modelExamples: string[];
}[] = [
  {
    value: 'anthropic',
    label: 'Anthropic Claude',
    // Checked against Anthropic's current model list on 2026-10-24.
    defaultModel: 'claude-sonnet-5-5',
    modelExamples: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
  },
  {
    value: 'openai',
    label: 'OpenAI ChatGPT',
    // gpt-4o-mini, gpt-4o and gpt-4.1-mini carry a shutdown notice for 2027-01-14 in
    // OpenAI's published API spec; the models below had none on 2026-10-24.
    defaultModel: 'gpt-5.4-mini',
    modelExamples: ['gpt-5.4-mini', 'gpt-5.5', 'gpt-5.6'],
  },
  {
    value: 'gemini',
    label: 'Google Gemini',
    // Gemini 1.x was retired in late 2025 and gemini-2.0-flash(-lite) was shut down on
    // 2026-06-01 (Google's deprecations page). Users who saved an old name get a 404, and
    // the error message tells them to switch. Checked on 2026-10-24.
    defaultModel: 'gemini-3.8-flash',
    modelExamples: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  },
  {
    value: 'gateway',
    label: 'Custom gateway',
    // A gateway serves whatever models its operator configured, so there is
    // no safe default: the user must name one.
    defaultModel: '',
    modelExamples: [],
  },
];

/**
 * Wire format a custom gateway speaks. Absent = `openai-chat`.
 *  - `openai-chat`      POST <base>/chat/completions
 *  - `openai-responses` POST <base>/responses
 *  - `anthropic`        POST <base>/messages
 *  - `gemini`           POST <base>/models/<model>:generateContent
 */
export type GatewayFormat = 'openai-chat' | 'openai-responses' | 'anthropic' | 'gemini';

export const GATEWAY_FORMAT_OPTIONS: { value: GatewayFormat; label: string }[] = [
  { value: 'openai-chat', label: 'OpenAI Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic', label: 'Anthropic Messages' },
  { value: 'gemini', label: 'Google Gemini' },
];

/**
 * How the API key is written into the auth header. Absent = automatic.
 * `none` sends no auth header (the key travels in the request path via `{apiKey}`).
 */
export type GatewayTokenField = 'max_tokens' | 'max_completion_tokens';

export type GatewayAuthScheme = 'bearer' | 'raw' | 'none';

/** One extra request header a gateway needs (e.g. a project or tenant id). */
export interface GatewayHeader {
  name: string;
  value: string;
}

/** What a connection is known to support. Detected by Test connection, overridable by the user. */
export type AICapability = 'json' | 'vision' | 'streaming';

const AI_CAPABILITIES: readonly AICapability[] = ['json', 'vision', 'streaming'];

/** The id the default connection (the top-level `aiSettings` fields) goes by in routing. */
export const DEFAULT_CONNECTION_ID = 'default';

/** An additional named connection. The default connection is the top-level `aiSettings` itself. */
export interface AIConnection {
  id: string;
  name: string;
  provider: AIProvider;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  gatewayFormat?: GatewayFormat;
  authHeader?: string;
  authScheme?: GatewayAuthScheme;
  requestPath?: string;
  maxTokensField?: GatewayTokenField;
  /** Model used for embeddings (search by meaning); optional, hosted providers have a default. */
  embeddingModel?: string;
  extraHeaders?: GatewayHeader[];
  capabilities?: AICapability[];
  /** When a capability probe last ran (whatever it found). Absent: never probed. */
  probedAt?: string;
  /** Explicit switch for `people` data; absent means "only if the address is loopback". */
  allowPeopleData?: boolean;
  /** The user allows JSON tasks even though the JSON check found this connection unreliable. */
  jsonOverride?: boolean;
}

/** Which connection each class of AI task uses. Values are connection ids (`'default'` is allowed). */
export interface AIRouting {
  content?: string;
  people?: string;
  /** Per-task override, keyed by task id (e.g. `ai.coach`). */
  tasks?: Record<string, string>;
}

/** Name and detected capabilities of the default connection. */
export interface AIDefaultMeta {
  name?: string;
  capabilities?: AICapability[];
  probedAt?: string;
  allowPeopleData?: boolean;
  jsonOverride?: boolean;
}

export interface AISettings {
  provider?: AIProvider;
  /** API key supplied by the user. Stored alongside other AppData (encrypted on disk in Electron). */
  apiKey?: string;
  /** Model identifier; falls back to the provider default when empty. */
  model?: string;
  /**
   * Base URL of an OpenAI-compatible gateway, including the version segment
   * (e.g. `http://localhost:20128/v1`). Only used when `provider === 'gateway'`.
   */
  baseUrl?: string;
  /** Gateway wire format; absent means `openai-chat`. Only for `provider === 'gateway'`. */
  gatewayFormat?: GatewayFormat;
  /** Auth header name; absent means the format's usual one (see `defaultAuthHeader`). */
  authHeader?: string;
  /** `bearer` writes `Bearer <key>`, `raw` writes the key alone; absent = automatic. */
  authScheme?: GatewayAuthScheme;
  /**
   * Output-length field for the OpenAI Chat format; absent means `max_tokens`. OpenAI
   * deprecated `max_tokens` and its reasoning models accept only `max_completion_tokens`.
   */
  maxTokensField?: GatewayTokenField;
  /** Model used for embeddings (search by meaning); optional, hosted providers have a default. */
  embeddingModel?: string;
  /** Extra headers sent with every gateway request. */
  extraHeaders?: GatewayHeader[];
  /**
   * Additional connections and the routing between feature classes and connections. They
   * live inside this object on purpose: an older build keeps unknown keys of `aiSettings`
   * (`withExtras`), so it carries them through its own load and save untouched, and its
   * edits to the fields above are edits to the default connection.
   */
  connections?: AIConnection[];
  /**
   * Connection entries this version cannot read (a provider it does not know, a duplicate or
   * reserved id, more than the limit). They are kept as they are and written back, so opening
   * the workspace here never costs a newer version its connections or their keys. At most 20.
   */
  unreadConnections?: Record<string, unknown>[];
  routing?: AIRouting;
  defaultMeta?: AIDefaultMeta;
  /**
   * Path (optionally with a `?query`) appended to `baseUrl`, replacing the
   * format default. `{model}` and `{apiKey}` are replaced by the URL-encoded
   * model name and API key.
   */
  requestPath?: string;
  /** Optional override for system prompt. */
  systemPrompt?: string;
  /** Optional, remembered free-text hint for the "Extract tasks from notes" feature. */
  extractionGuidance?: string;
}

/**
 * A free-form personal note (macOS Notes-style).
 *
 * `body` holds either legacy markdown or serialised ProseMirror JSON
 * (`bodyFormat: 'prosemirror'`). Locked notes encrypt the body string;
 * `bodyPlainText` is cleared on disk while locked.
 */
export interface Note {
  id: string;
  title: string;
  /** Plaintext body (markdown or ProseMirror JSON). Empty when locked. */
  body: string;
  /** `'prosemirror'` when `body` is JSON; absent = legacy markdown. */
  bodyFormat?: 'markdown' | 'prosemirror';
  /** Denormalised plain text for search / AI. Omitted when locked. */
  bodyPlainText?: string;
  /** True if the note is currently encrypted at rest. */
  locked: boolean;
  /** When `locked === true`, the AES-GCM ciphertext + IV (no salt). */
  cipher?: { ivB64: string; cipherB64: string };
  /** Attachment ids referenced inside a locked note body (GC + export). */
  attachmentRefs?: string[];
  /** Canonical plaintext signature for locked bodies (revision dedupe). */
  lockedBodySignature?: string;
  /** Pinned notes float to the top of the list. */
  pinned?: boolean;
  /** Optional manual sort order; lower number first within the same pinned tier. */
  sortOrder?: number;
  /** ISO timestamp of the last time the user opened this note for viewing.
   *  Optional so historical data continues to load without migration; the
   *  Notes page treats a missing value as "never opened" and falls back to
   *  `updatedAt` when sorting by Opened. */
  lastOpenedAt?: string;
  /** When true, hidden from the active notes list until unarchived. */
  archived?: boolean;
  /** ISO time the note was archived; cleared on restore. */
  archivedAt?: string;
  /** Optional personal note list. Never auto-assigned on load — only set by explicit user action. */
  groupId?: string;
  /**
   * Id of the desktop quick capture that created this note. Optional and expand-only: written only by
   * quick capture, so a retry of the same capture (after a main window reload) finds it and creates nothing.
   */
  quickCaptureId?: string;
  /** Its labels, by id (`labels.ts`). Absent: none. Expand-only; a locked note keeps them readable, as its title. */
  labelIds?: string[];
  createdAt: string;
  updatedAt: string;
}

/** Named list grouping notes in the sidebar (mirrors TodoGroup, without priority). */
export interface NoteGroup {
  id: string;
  name: string;
  sortOrder: number;
  /** Pinned groups sort above the rest. */
  pinned?: boolean;
  /** Archived groups are hidden from the active view by default. */
  archived?: boolean;
  /** ISO time the list was archived; cleared on restore. */
  archivedAt?: string;
  /** Enclosing list. Absent = root. Read defensively: see `noteGroupTree`. */
  parentId?: string;
  createdAt: string;
}

/** True when the note is shelved in the archived view (not deleted). */
export function isNoteArchived(note: Pick<Note, 'archived'>): boolean {
  return note.archived === true;
}

/**
 * Workspace-level Notes lock. Present iff the user has set a Notes
 * passphrase. Contains the PBKDF2 salt for the master key plus a verifier
 * blob ("decrypt this constant under the derived key — if it succeeds the
 * passphrase was right").
 *
 * Optionally also carries a `recovery` envelope: the Notes passphrase
 * itself, encrypted with a key derived from the user's account password.
 * Lets a user who forgot their Notes passphrase recover by entering their
 * account password instead. Either password then opens the locked notes,
 * so with recovery on they are only as well protected as the weaker one.
 */
export interface NotesLock {
  saltB64: string;
  verifierIvB64: string;
  verifierCipherB64: string;
  /** Optional: passphrase wrapped with account-password-derived key. */
  recovery?: {
    /** PBKDF2 salt for deriving the recovery wrap key from the account password. */
    saltB64: string;
    /** AES-GCM IV used to encrypt the Notes passphrase. */
    ivB64: string;
    /** AES-GCM ciphertext (+ tag) of the Notes passphrase. */
    cipherB64: string;
    /** The account whose password wrapped it. Absent on envelopes made before this was recorded. */
    accountId?: string;
  };
}

export interface AppData {
  version: typeof DATA_VERSION;
  teams: Team[];
  people: Person[];
  items: Item[];
  notifiedReminderIds: string[];
  /** Last selected team (UI preference). */
  lastTeamId?: string;
  /** Local user profile. */
  profile?: UserProfile;
  /** Personal to-do lists (team independent). */
  todoGroups: TodoGroup[];
  todoItems: TodoItem[];
  /** Optional AI assistant settings (BYO API key). */
  aiSettings?: AISettings;
  /** Standalone Markdown notes (macOS-Notes-style). Always present (empty array when unused). */
  notes: Note[];
  /** Personal note lists (folders). Always present after normalize. */
  noteGroups: NoteGroup[];
  /** Workspace-level lock for notes (verifier blob). Absent until the user enables note locking. */
  notesLock?: NotesLock;
  /**
   * Standalone scratch document (Utilities → Document). Not a Note or Todo —
   * a free-form workspace for drafts, paste buffers, etc.
   */
  utilityDocument?: UtilityDocument;
  /**
   * Utilities → Document multi-document tabs. Supersedes `utilityDocument`,
   * which is kept untouched (never written, never deleted) so a downgrade still
   * finds the last-migrated document. The array being PRESENT — even empty —
   * means "already migrated": moving the only tab to Notes leaves `[]`, and the
   * legacy document must not come back as a tab on the next load.
   */
  utilityDocumentTabs?: UtilityDocumentTab[];
  /** Id of the currently active Document tab. */
  activeDocumentTabId?: string;
  /**
   * `updatedAt` of the legacy `utilityDocument` that has already been accounted
   * for. A newer legacy document means an older build edited it; see
   * `ensureDocumentTabs`. Lives on the workspace so it survives the migrated tab
   * being moved or closed.
   */
  utilityDocumentLegacySeenAt?: string;
  /**
   * Utilities → JSON / YAML scratch buffer (legacy single-buffer).
   *
   * Superseded by `utilityStructuredTabs`. Kept on the model so that:
   *   1. upgrading users don't lose their existing buffer (it is migrated
   *      into the first tab on load — see `parseAppData`), and
   *   2. a downgrade to an older build that still reads this field finds
   *      the last-migrated content instead of nothing (expand→migrate,
   *      destructive contract deferred). We never delete it here.
   */
  utilityStructuredText?: UtilityStructuredText;
  /** Utilities → JSON / YAML multi-document tabs (Postman-style). */
  utilityStructuredTabs?: UtilityStructuredTab[];
  /** Id of the currently active JSON / YAML tab. */
  activeStructuredTabId?: string;
  /**
   * Utilities → Tools → ERD saved diagrams. Expand-only; absent on older files.
   * Explicit Save only — never autosaved.
   */
  utilityErdDocuments?: UtilityErdDocument[];
  /**
   * Utilities → Tools → Sketch saved boards. Expand-only; absent on older files.
   * Explicit Save only — never autosaved.
   */
  utilitySketchDocuments?: UtilitySketchDocument[];
  /**
   * N:N join between notes and todos. Canonical source for link pills;
   * `TodoItem.sourceNoteId` remains for legacy / AI-extract and is migrated
   * into this array on load (expand — field is never deleted here).
   * Unlink clears matching `sourceNoteId` so ensure cannot resurrect the pair.
   */
  noteTodoLinks?: NoteTodoLink[];
  /** Labels shared by notes and tasks (`labels.ts`). Expand-only; absent until the first one is made. */
  labels?: Label[];
  /**
   * Agent access (desktop): the stamp of the settings file these permissions belong to. A random value, new on every
   * change there. When the two differ (a restored backup, an old settings file put back) agents get nothing until the
   * user confirms again. Expand-only; holds no list and no key.
   */
  agentAccessStamp?: string;
}

/** Named ER diagram under Utilities → Tools → ERD. */
export interface UtilityErdDocument extends ArchiveStamp {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  document: ErdDocument;
}

/** Named Excalidraw scene under Utilities → Tools → Sketch. */
export interface UtilitySketchDocument extends ArchiveStamp {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** Full Excalidraw `serializeAsJSON` string. */
  sceneJson: string;
}

/** A single note ↔ todo association (many-to-many). */
export interface NoteTodoLink {
  id: string;
  noteId: string;
  todoId: string;
  createdAt: string;
}

/** Persisted rich-text scratch pad under Utilities. */
export interface UtilityDocument {
  body: string;
  bodyFormat?: 'markdown' | 'prosemirror';
  bodyPlainText?: string;
  updatedAt: string;
}

/** One document in Utilities → Document (multi-document tabs). */
export interface UtilityDocumentTab extends ArchiveStamp {
  id: string;
  /** User-facing tab label. Renamed via double-click. */
  title: string;
  body: string;
  bodyFormat?: 'markdown' | 'prosemirror';
  bodyPlainText?: string;
  updatedAt: string;
}

export interface UtilityStructuredText {
  /** Edit-mode buffer only. */
  content: string;
  /** Diff left pane (Before). Independent from `content` after first Diff open. */
  diffContentLeft?: string;
  /** Diff right pane (After). */
  diffContent?: string;
  language: 'json' | 'yaml';
  updatedAt: string;
}

export type StructuredTextMode = 'edit' | 'diff';

/**
 * A single JSON / YAML editor tab. Every tab owns a fully isolated state
 * (its own content, diff panes, language and edit/diff mode) so switching
 * tabs never mutates another tab's buffer.
 */
export interface UtilityStructuredTab extends ArchiveStamp {
  id: string;
  /** User-facing tab label (e.g. "Untitled 1"). Renamed via double-click. */
  title: string;
  /** Edit-mode buffer. */
  content: string;
  /** Diff left pane (Before). Independent from `content` after first Diff open. */
  diffContentLeft?: string;
  /** Diff right pane (After). */
  diffContent?: string;
  language: 'json' | 'yaml';
  /**
   * Language of the two Diff panes, which are separate from `content`. Optional and additive:
   * absent (every tab saved before it existed) means the same as `language`.
   */
  diffLanguage?: 'json' | 'yaml';
  /** Which pane is shown for this tab. Persisted per-tab. */
  mode: StructuredTextMode;
  updatedAt: string;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function selfPersonIdForTeam(teamId: string): string {
  return `__self__${teamId}`;
}

export function leaderPersonIdForTeam(teamId: string): string {
  return `__leader__${teamId}`;
}

/** Skip-level / upper manager workspace (one per team). */
export function skipLevelPersonIdForTeam(teamId: string): string {
  return `__skiplevel__${teamId}`;
}

export function isSelfPerson(p: Pick<Person, 'isSelf' | 'id'>): boolean {
  if (p.isSelf) return true;
  return p.id.startsWith('__self__');
}

export function isLeaderPerson(p: Pick<Person, 'id'>): boolean {
  return p.id.startsWith('__leader__');
}

export function isSkipLevelPerson(p: Pick<Person, 'id'>): boolean {
  return p.id.startsWith('__skiplevel__');
}

/** Me, My leader, and Skip-level — auto-scaffolded, not deletable roster rows. */
export function isSyntheticPerson(p: Pick<Person, 'isSelf' | 'id'>): boolean {
  return isSelfPerson(p) || isLeaderPerson(p) || isSkipLevelPerson(p);
}

export function getSelfPerson(data: Pick<AppData, 'people'>, teamId: string): Person | undefined {
  return data.people.find((p) => p.teamId === teamId && isSelfPerson(p));
}

export function getLeaderPerson(data: Pick<AppData, 'people'>, teamId: string): Person | undefined {
  return data.people.find((p) => p.teamId === teamId && isLeaderPerson(p));
}

export function getSkipLevelPerson(data: Pick<AppData, 'people'>, teamId: string): Person | undefined {
  return data.people.find((p) => p.teamId === teamId && isSkipLevelPerson(p));
}

/** Team members excluding Me / My leader / Skip-level scaffold rows. */
export function teamPeople(data: Pick<AppData, 'people'>, teamId: string): Person[] {
  return data.people.filter((p) => p.teamId === teamId && !isSyntheticPerson(p));
}

/** Count of real roster members (excludes synthetic Me / leader / skip-level). */
export function teamMemberCount(data: Pick<AppData, 'people'>, teamId: string): number {
  return teamPeople(data, teamId).length;
}

export function emptyData(): AppData {
  const t = nowIso();
  const teamId = uuid();
  const selfId = selfPersonIdForTeam(teamId);
  const leaderId = leaderPersonIdForTeam(teamId);
  const skipLevelId = skipLevelPersonIdForTeam(teamId);
  return {
    version: DATA_VERSION,
    teams: [{ id: teamId, name: 'My first team', createdAt: t, status: 'active' }],
    people: [
      {
        id: selfId,
        teamId,
        name: 'Me',
        isSelf: true,
        scratchpad: '',
        createdAt: t,
      },
      {
        id: leaderId,
        teamId,
        name: 'My leader',
        scratchpad: '',
        createdAt: t,
      },
      {
        id: skipLevelId,
        teamId,
        name: 'Skip-level leader',
        scratchpad: '',
        createdAt: t,
      },
    ],
    items: [],
    notifiedReminderIds: [],
    lastTeamId: teamId,
    profile: { displayName: 'Me', favoriteTeamIds: [] },
    ...defaultNoteBundle(),
    ...defaultTodoBundle(),
    noteTodoLinks: [],
    utilityErdDocuments: [],
    utilitySketchDocuments: [],
  };
}

function defaultNoteBundle(): { noteGroups: NoteGroup[]; notes: Note[] } {
  return {
    noteGroups: [],
    notes: [],
  };
}

function defaultTodoBundle(): { todoGroups: TodoGroup[]; todoItems: TodoItem[] } {
  const id = uuid();
  const t = nowIso();
  return {
    todoGroups: [{ id, name: 'General', sortOrder: 0, createdAt: t }],
    todoItems: [],
  };
}

/**
 * Forward-compatibility passthrough.
 *
 * A workspace file written by a NEWER Cadence build may carry top-level
 * keys or per-entity fields that this (older) build does not understand
 * yet. The defensive parsers in this module only copy the fields they
 * recognise, so a naive load → save round-trip on an older build would
 * silently DROP the newer data — and, via LAN / cloud sync, propagate
 * that loss to every other device sharing the workspace.
 *
 * `withExtras` prevents that: after a parser has produced its known-shape
 * object, we copy back any own-keys from the raw input that the parser
 * did not emit. Known fields are spread LAST, so they always win — this
 * helper can never override, corrupt, or re-introduce a value we already
 * understand (including fields we deliberately strip, e.g. a locked
 * note's plaintext body, which the parser still emits as a present key).
 * It only carries genuinely-unknown extras through untouched.
 *
 * SCOPE — this is a TOP-LEVEL / unknown-KEY passthrough only. The merge is
 * shallow: extras are preserved for keys the parser never emits, but newer
 * SUB-fields nested inside a known key (e.g. a future field added inside
 * `cipher` or `profile`) are still dropped, because the parser rebuilds
 * those objects field-by-field under a key that already exists in `parsed`.
 * Deep forward-compat would require per-parser `withExtras` at each level.
 *
 * CONFIDENTIALITY INVARIANT — safety against re-injecting stripped secrets
 * (e.g. a locked note's plaintext `body` / `bodyPlainText`) relies on every
 * intentionally-dropped field being emitted as an EXPLICIT key on `parsed`
 * (set to `''` / `undefined`), so `key in parsed` is true and the raw value
 * is not copied back. Do not change a parser to omit such a key conditionally
 * without keeping it present, or `withExtras` would resurrect the secret.
 * This invariant is locked down by a regression test (see model.test.ts).
 *
 * The result is a forward-compatible round-trip for top-level keys: an older
 * build opening a newer file keeps those newer fields intact when it saves.
 */
function withExtras<T extends object>(raw: Record<string, unknown>, parsed: T): T {
  let extra: Record<string, unknown> | null = null;
  for (const key of Object.keys(raw)) {
    if (!(key in parsed)) {
      if (!extra) extra = {};
      extra[key] = raw[key];
    }
  }
  return extra ? ({ ...extra, ...parsed } as T) : parsed;
}

/** An ISO timestamp string, or undefined for anything else. */
function parseArchivedAt(value: unknown): string | undefined {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined;
}

/** Read the archive marker defensively: `archived` only when exactly `true`. */
function parseArchiveStamp(o: Record<string, unknown>): ArchiveStamp {
  return {
    archived: o.archived === true ? true : undefined,
    archivedAt: parseArchivedAt(o.archivedAt),
  };
}

function parsePeople(raw: unknown[]): Person[] {
  return raw
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
    .map((p) => withExtras(p, {
      id: typeof p.id === 'string' ? p.id : uuid(),
      teamId: typeof p.teamId === 'string' ? p.teamId : '',
      name: typeof p.name === 'string' && p.name.trim() ? p.name : 'Unnamed',
      title: typeof p.title === 'string' ? p.title : undefined,
      isSelf: !!p.isSelf || (typeof p.id === 'string' && p.id.startsWith('__self__')),
      scratchpad: typeof p.scratchpad === 'string' ? p.scratchpad : '',
      scratchpadFormat:
        p.scratchpadFormat === 'markdown' || p.scratchpadFormat === 'prosemirror'
          ? p.scratchpadFormat
          : undefined,
      scratchpadPlainText:
        typeof p.scratchpadPlainText === 'string' && p.scratchpadPlainText.trim()
          ? p.scratchpadPlainText
          : undefined,
      agenda: typeof p.agenda === 'string' ? p.agenda : '',
      agendaFormat:
        p.agendaFormat === 'markdown' || p.agendaFormat === 'prosemirror'
          ? p.agendaFormat
          : undefined,
      agendaPlainText:
        typeof p.agendaPlainText === 'string' && p.agendaPlainText.trim()
          ? p.agendaPlainText
          : undefined,
      createdAt: typeof p.createdAt === 'string' ? p.createdAt : nowIso(),
    }));
}

function parseTeams(raw: unknown[]): Team[] {
  const statuses: TeamStatus[] = ['active', 'paused', 'archived'];
  return raw
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .map((t) => {
      const st = t.status;
      const status = statuses.includes(st as TeamStatus) ? (st as TeamStatus) : 'active';
      return withExtras(t, {
        id: typeof t.id === 'string' ? t.id : uuid(),
        name: typeof t.name === 'string' && t.name.trim() ? t.name : 'Team',
        createdAt: typeof t.createdAt === 'string' ? t.createdAt : nowIso(),
        status,
      });
    });
}

function parseItems(raw: unknown[]): Item[] {
  const goals: GoalStatus[] = ['planned', 'active', 'completed', 'cancelled'];
  const feedbackKinds: FeedbackKind[] = ['praise', 'coaching', 'concern'];
  const repeats: ReminderRepeat[] = ['daily', 'weekly', 'monthly'];
  const knownKinds: ItemKind[] = ['task', 'note', 'goal', 'document', 'feedback'];
  return raw
    .filter((it): it is Record<string, unknown> => !!it && typeof it === 'object')
    .map((it) => {
      const kind: ItemKind = knownKinds.includes(it.kind as ItemKind) ? (it.kind as ItemKind) : 'note';
      const goalStatusRaw = it.goalStatus;
      const goalStatus =
        kind === 'goal' && typeof goalStatusRaw === 'string' && goals.includes(goalStatusRaw as GoalStatus)
          ? (goalStatusRaw as GoalStatus)
          : undefined;
      const feedbackRaw = it.feedbackKind;
      const feedbackKind =
        kind === 'feedback' && typeof feedbackRaw === 'string' && feedbackKinds.includes(feedbackRaw as FeedbackKind)
          ? (feedbackRaw as FeedbackKind)
          : kind === 'feedback'
            ? 'coaching'
            : undefined;
      const repeatRaw = it.remindRepeat;
      const remindRepeat =
        typeof repeatRaw === 'string' && repeats.includes(repeatRaw as ReminderRepeat)
          ? (repeatRaw as ReminderRepeat)
          : undefined;
      return withExtras(it, {
        id: typeof it.id === 'string' ? it.id : uuid(),
        personId: typeof it.personId === 'string' ? it.personId : '',
        kind,
        title: typeof it.title === 'string' ? it.title : '',
        body: typeof it.body === 'string' ? it.body : '',
        bodyFormat:
          it.bodyFormat === 'markdown' || it.bodyFormat === 'prosemirror'
            ? it.bodyFormat
            : undefined,
        bodyPlainText:
          typeof it.bodyPlainText === 'string' && it.bodyPlainText.trim()
            ? it.bodyPlainText
            : undefined,
        dueAt: typeof it.dueAt === 'string' ? it.dueAt : undefined,
        startAt: typeof it.startAt === 'string' ? it.startAt : undefined,
        goalStatus,
        feedbackKind,
        remindAt: typeof it.remindAt === 'string' ? it.remindAt : undefined,
        remindRepeat,
        ...parseArchiveStamp(it),
        done: !!it.done,
        doneAt: typeof it.doneAt === 'string' ? it.doneAt : undefined,
        url: typeof it.url === 'string' ? it.url : undefined,
        category: typeof it.category === 'string' && it.category.trim() ? it.category.trim() : undefined,
        createdAt: typeof it.createdAt === 'string' ? it.createdAt : nowIso(),
        updatedAt: typeof it.updatedAt === 'string' ? it.updatedAt : nowIso(),
      });
    });
}

const KNOWN_PRIORITIES: Priority[] = ['low', 'normal', 'high', 'urgent'];

function parsePriority(value: unknown): Priority | undefined {
  return typeof value === 'string' && KNOWN_PRIORITIES.includes(value as Priority)
    ? (value as Priority)
    : undefined;
}

function parseTodoGroups(raw: unknown[]): TodoGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((g): g is Record<string, unknown> => !!g && typeof g === 'object')
    .map((g, i) => withExtras(g, {
      id: typeof g.id === 'string' ? g.id : uuid(),
      name: typeof g.name === 'string' && g.name.trim() ? g.name.trim() : 'List',
      sortOrder: typeof g.sortOrder === 'number' ? g.sortOrder : i,
      pinned: g.pinned === true ? true : undefined,
      ...parseArchiveStamp(g),
      priority: parsePriority(g.priority),
      createdAt: typeof g.createdAt === 'string' ? g.createdAt : nowIso(),
    }));
}

function parseTodoStatus(raw: unknown, done: boolean): TodoStatus {
  // Accept any string that matches one of the known statuses. Anything
  // else (older files, hand-edited JSON, future statuses we don't know)
  // falls back to deriving from `done` so the row at least lands in
  // the right open / closed bucket.
  if (typeof raw === 'string') {
    const candidate = raw as TodoStatus;
    if (TODO_STATUS_OPTIONS.some((o) => o.value === candidate)) return candidate;
  }
  return done ? 'done' : 'todo';
}

/** A quick capture id is kept only as a non-empty string; it is a dedupe marker, never user content. */
const QUICK_CAPTURE_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
function parseQuickCaptureId(value: unknown): string | undefined {
  // Same shape main accepts (electron/quickCapture/validation.cjs); only such ids are ever written.
  return typeof value === 'string' && QUICK_CAPTURE_ID_RE.test(value) ? value : undefined;
}

/** Every id is kept, also one whose label is not here; only what is no id goes. */
function parseLabelIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = [...new Set(value.filter((id): id is string => typeof id === 'string' && id !== ''))];
  return ids.length ? ids : undefined;
}

function parseLabels(raw: unknown): Label[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const labels = raw
    .filter((l): l is Record<string, unknown> => !!l && typeof l === 'object' && typeof (l as { id?: unknown }).id === 'string' && (l as { id: string }).id !== '')
    .map((l) =>
      withExtras<Label>(l, {
        id: l.id as string,
        // Not cut or cleaned: what is stored is shown as it is.
        name: typeof l.name === 'string' && l.name.trim() ? l.name : 'Label',
        color: typeof l.color === 'string' ? l.color : 'slate',
        createdAt: typeof l.createdAt === 'string' ? l.createdAt : nowIso(),
        updatedAt: typeof l.updatedAt === 'string' ? l.updatedAt : nowIso(),
      }),
    );
  return labels.length ? labels : undefined;
}

function parseOptionalBoolean(value: unknown): boolean | undefined {
  if (value === true || value === false) return value;
  return undefined;
}

function parseTodoItems(raw: unknown[]): TodoItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x, i) => {
      const done = !!x.done;
      const status = parseTodoStatus(x.status, done);
      // Keep the legacy `done` flag in lockstep with `status === 'done'`.
      // This matters for backups written by older builds being re-read:
      // if someone manually edits status to 'done' but leaves done:false,
      // we still want the row to behave as completed.
      const resolvedDone = status === 'done';
      const repeatRaw = x.remindRepeat;
      const repeats: ReminderRepeat[] = ['daily', 'weekly', 'monthly'];
      const remindRepeat =
        typeof repeatRaw === 'string' && repeats.includes(repeatRaw as ReminderRepeat)
          ? (repeatRaw as ReminderRepeat)
          : undefined;
      // Trim whitespace-only bodies down to undefined: a markdown editor
      // that's been opened-and-closed without any input would otherwise
      // leave an empty string in the file. Empty strings and undefined
      // mean the same thing in UI terms, so we normalise to one
      // representation here and keep the file lean for sync diffs.
      const rawBody = typeof x.body === 'string' ? x.body : undefined;
      const initialBody = rawBody && rawBody.trim() ? rawBody : undefined;
      const sourceNoteId =
        typeof x.sourceNoteId === 'string' && x.sourceNoteId.trim() ? x.sourceNoteId : undefined;
      // Multi-line title repair. Older builds (and any future paste-into-
      // title accident) could land a multi-line blob into the `title`
      // field with the actual body trapped inside it after newlines.
      // The closed-view CSS uses `white-space: pre-wrap` and a 2-line
      // clamp, which makes those rows look "broken" (the title gets
      // truncated mid-content with no body chip), and once expanded
      // the body lines render in title typography instead of through
      // MarkdownView. We split on the first newline here on every load
      // so the row matches the same shape as a freshly-created task:
      // single-line title + Markdown body. Any pre-existing body is
      // preserved by appending it after the rescued lines.
      const rawTitle = typeof x.title === 'string' ? x.title : '';
      let title = rawTitle;
      let body = initialBody;
      if (rawTitle.includes('\n')) {
        const titleLines = rawTitle.split('\n');
        let firstNonEmpty = -1;
        for (let li = 0; li < titleLines.length; li++) {
          if (titleLines[li].trim()) {
            firstNonEmpty = li;
            break;
          }
        }
        if (firstNonEmpty >= 0) {
          title = titleLines[firstNonEmpty].trim().replace(/^#+\s+/, '');
          const trailing = titleLines
            .slice(firstNonEmpty + 1)
            .join('\n')
            .replace(/^\n+/, '')
            .replace(/\n+$/, '');
          if (trailing) {
            body = initialBody && initialBody.trim()
              ? `${trailing}\n\n${initialBody}`
              : trailing;
          }
        }
      }
      return withExtras(x, {
        id: typeof x.id === 'string' ? x.id : uuid(),
        groupId: typeof x.groupId === 'string' ? x.groupId : '',
        title,
        body,
        bodyFormat:
          x.bodyFormat === 'markdown' || x.bodyFormat === 'prosemirror' ? x.bodyFormat : undefined,
        bodyPlainText: typeof x.bodyPlainText === 'string' ? x.bodyPlainText : undefined,
        status,
        done: resolvedDone,
        doneAt: typeof x.doneAt === 'string' ? x.doneAt : undefined,
        // An older build carries it along when it opens the task again.
        cancelledAt: status === 'cancelled' && typeof x.cancelledAt === 'string' ? x.cancelledAt : undefined,
        dueAt: typeof x.dueAt === 'string' ? x.dueAt : undefined,
        priority: parsePriority(x.priority),
        remindAt: typeof x.remindAt === 'string' ? x.remindAt : undefined,
        remindRepeat,
        sortOrder: typeof x.sortOrder === 'number' ? x.sortOrder : i,
        sourceNoteId,
        planInHub: parseOptionalBoolean(x.planInHub),
        planImportant: parseOptionalBoolean(x.planImportant),
        planUrgent: parseOptionalBoolean(x.planUrgent),
        planFocusToday: parseOptionalBoolean(x.planFocusToday),
        planOrder: typeof x.planOrder === 'number' && Number.isFinite(x.planOrder) ? x.planOrder : undefined,
        archived: parseOptionalBoolean(x.archived) === true ? true : undefined,
        archivedAt: parseArchivedAt(x.archivedAt),
        quickCaptureId: parseQuickCaptureId(x.quickCaptureId),
        parentId: typeof x.parentId === 'string' && x.parentId ? x.parentId : undefined,
        labelIds: parseLabelIds(x.labelIds),
        createdAt: typeof x.createdAt === 'string' ? x.createdAt : nowIso(),
        updatedAt: typeof x.updatedAt === 'string' ? x.updatedAt : nowIso(),
      });
    });
}

/** v1 -> v2 migration: single implicit team, assign teamId to every person, __self -> __self__{team}. */
function migrateV1ToV2(o: Record<string, unknown>): AppData {
  const t = nowIso();
  const teamId = uuid();
  const newSelfId = selfPersonIdForTeam(teamId);
  const rawPeople = Array.isArray(o.people) ? o.people : [];
  const people: Person[] = rawPeople
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
    .map((p) => {
      const oldId = typeof p.id === 'string' ? p.id : uuid();
      const id = oldId === LEGACY_SELF_PERSON_ID ? newSelfId : oldId;
      const isSelf = oldId === LEGACY_SELF_PERSON_ID;
      return {
        id,
        teamId,
        name: typeof p.name === 'string' && p.name.trim() ? p.name : 'Unnamed',
        title: typeof p.title === 'string' ? p.title : undefined,
        isSelf,
        scratchpad: typeof p.scratchpad === 'string' ? p.scratchpad : '',
        agenda: typeof p.agenda === 'string' ? p.agenda : '',
        createdAt: typeof p.createdAt === 'string' ? p.createdAt : t,
      };
    });

  if (!people.some((p) => p.id === newSelfId)) {
    people.unshift({
      id: newSelfId,
      teamId,
      name: 'Me',
      isSelf: true,
      scratchpad: '',
      createdAt: t,
    });
  }

  const rawItems = Array.isArray(o.items) ? o.items : [];
  const items = parseItems(rawItems).map((it) => ({
    ...it,
    personId: it.personId === LEGACY_SELF_PERSON_ID ? newSelfId : it.personId,
  }));

  const notified = Array.isArray(o.notifiedReminderIds) ? o.notifiedReminderIds : [];

  return ensureProfile(
    ensureTeamsHaveSkipLevel(
      ensureTeamsHaveLeader(
        ensureTeamsHaveSelf({
          version: DATA_VERSION,
          teams: [{ id: teamId, name: 'Default team', createdAt: t, status: 'active' }],
          people,
          items,
          notifiedReminderIds: [...notified].filter((x): x is string => typeof x === 'string'),
          lastTeamId: teamId,
          ...defaultNoteBundle(),
          ...defaultTodoBundle(),
        }),
      ),
    ),
  );
}

function ensureTeamsHaveSelf(data: AppData): AppData {
  const t = nowIso();
  let { teams, people } = data;
  const additions: Person[] = [];

  for (const team of teams) {
    const hasSelf = people.some((p) => p.teamId === team.id && isSelfPerson(p));
    if (!hasSelf) {
      additions.push({
        id: selfPersonIdForTeam(team.id),
        teamId: team.id,
        name: 'Me',
        isSelf: true,
        scratchpad: '',
        createdAt: t,
      });
    }
  }

  if (additions.length) {
    people = [...people, ...additions];
  }

  /** Attach orphaned people (missing teamId) to the first available team. */
  const missingTeam = people.filter((p) => !p.teamId || !teams.some((x) => x.id === p.teamId));
  if (missingTeam.length) {
    let fallbackTeamId = teams[0]?.id;
    if (!fallbackTeamId) {
      fallbackTeamId = uuid();
      teams = [...teams, { id: fallbackTeamId, name: 'Team', createdAt: t, status: 'active' as TeamStatus }];
    }
    people = people.map((p) =>
      !p.teamId || !teams.some((x) => x.id === p.teamId) ? { ...p, teamId: fallbackTeamId! } : p,
    );
  }

  return { ...data, teams, people };
}

function ensureTeamsHaveLeader(data: AppData): AppData {
  const t = nowIso();
  let { teams, people } = data;
  const additions: Person[] = [];

  for (const team of teams) {
    const lid = leaderPersonIdForTeam(team.id);
    if (!people.some((p) => p.id === lid)) {
      additions.push({
        id: lid,
        teamId: team.id,
        name: 'My leader',
        scratchpad: '',
        createdAt: t,
      });
    }
  }

  if (additions.length) {
    people = [...people, ...additions];
  }

  return { ...data, teams, people };
}

function ensureTeamsHaveSkipLevel(data: AppData): AppData {
  const t = nowIso();
  let { teams, people } = data;
  const additions: Person[] = [];

  for (const team of teams) {
    const sid = skipLevelPersonIdForTeam(team.id);
    if (!people.some((p) => p.id === sid)) {
      additions.push({
        id: sid,
        teamId: team.id,
        name: 'Skip-level leader',
        scratchpad: '',
        createdAt: t,
      });
    }
  }

  if (additions.length) {
    people = [...people, ...additions];
  }

  return { ...data, teams, people };
}

function normalizeGoalItem(it: Item): Item {
  if (it.kind !== 'goal') {
    const { goalStatus: _g, startAt: _s, ...rest } = it;
    void _g;
    void _s;
    return rest as Item;
  }
  const allowed: GoalStatus[] = ['planned', 'active', 'completed', 'cancelled'];
  const goalStatus: GoalStatus =
    it.goalStatus && allowed.includes(it.goalStatus) ? it.goalStatus : it.done ? 'completed' : 'planned';
  const done = goalStatus === 'completed';
  return {
    ...it,
    goalStatus,
    done,
    startAt: typeof it.startAt === 'string' ? it.startAt : undefined,
  };
}

function ensureTodoDomain(data: AppData): AppData {
  let todoGroups = [...(data.todoGroups ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  let todoItems = [...(data.todoItems ?? [])];
  if (todoGroups.length === 0) {
    const id = uuid();
    todoGroups = [{ id, name: 'Genel', sortOrder: 0, createdAt: nowIso() }];
  }
  const firstId = todoGroups[0]!.id;
  todoItems = todoItems.map((x) => ({
    ...x,
    groupId: todoGroups.some((g) => g.id === x.groupId) ? x.groupId : firstId,
  }));
  return { ...data, todoGroups, todoItems };
}

function ensureNoteDomain(data: AppData): AppData {
  // Backward compatible: never create default lists or assign groupId on load.
  // Only strip groupId when it points at a list that no longer exists.
  const noteGroups = [...(data.noteGroups ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const validIds = new Set(noteGroups.map((g) => g.id));
  const notes = (data.notes ?? []).map((n) => ({
    ...n,
    groupId: n.groupId && validIds.has(n.groupId) ? n.groupId : undefined,
  }));
  return { ...data, noteGroups, notes };
}

/**
 * Disk/sync snapshot. Omits unused note-list fields so workspaces created
 * before grouping stay byte-compatible until the user opts in.
 */
/**
 * `lockedBodySignature` is derived from a locked note's plaintext: it is memory-only and never
 * serialized (owner decision 2026-12-06). Every disk and backup exit goes through
 * `compactAppDataForPersist`, which calls this; exits that send the plain model (sync push) call it directly.
 */
export function withoutLockedBodySignatures(data: AppData): AppData {
  if (!(data.notes ?? []).some((n) => n.lockedBodySignature !== undefined)) return data;
  return {
    ...data,
    notes: data.notes.map((n) => {
      if (n.lockedBodySignature === undefined) return n;
      const { lockedBodySignature: _plain, ...rest } = n;
      return rest;
    }),
  };
}

/** For sync between devices: `agentAccessStamp` belongs to one device's settings and is no edit of the workspace. */
export function withoutDeviceFields(data: AppData): AppData {
  if (!Object.hasOwn(data, 'agentAccessStamp')) return data;
  const { agentAccessStamp: _own, ...rest } = data;
  return rest;
}

export function compactAppDataForPersist(input: AppData): Record<string, unknown> {
  const data = withoutLockedBodySignatures(input);
  const notes = data.notes.map((n) => {
    if (n.groupId) return n;
    const { groupId: _drop, ...rest } = n;
    return rest;
  });
  // Omit empty optional collections so workspaces that never used them stay
  // byte-compatible with older builds (unknown keys are preserved on load via
  // withExtras; writing an empty array is unnecessary noise).
  let out: Record<string, unknown> =
    data.noteGroups.length === 0
      ? (() => {
          const { noteGroups: _drop, ...rest } = data;
          return { ...rest, notes };
        })()
      : { ...data, notes };
  if (!data.noteTodoLinks || data.noteTodoLinks.length === 0) {
    const { noteTodoLinks: _drop, ...rest } = out;
    out = rest;
  }
  // Omit empty diagram libraries so upgrades that never Save stay byte-quiet
  // for older builds (optional keys; withExtras still preserves populated ones).
  if (!data.utilityErdDocuments || data.utilityErdDocuments.length === 0) {
    const { utilityErdDocuments: _drop, ...rest } = out;
    out = rest;
  }
  if (!data.utilitySketchDocuments || data.utilitySketchDocuments.length === 0) {
    const { utilitySketchDocuments: _drop, ...rest } = out;
    out = rest;
  }
  if (data.labels && data.labels.length === 0) {
    const { labels: _drop, ...rest } = out;
    out = rest;
  }
  return out;
}

export function appDataToPersistJson(data: AppData): string {
  return JSON.stringify(compactAppDataForPersist(data));
}

function patchDataToV3(data: AppData): AppData {
  let d: AppData = { ...data, version: DATA_VERSION };
  d = ensureTodoDomain(d);
  d = ensureNoteDomain(d);
  d = { ...d, items: d.items.map(normalizeGoalItem) };
  return d;
}

export function normalizeData(raw: unknown): AppData {
  const base = emptyData();
  if (!raw || typeof raw !== 'object') return base;

  const o = raw as Record<string, unknown>;
  let ver = typeof o.version === 'number' ? o.version : 1;
  // Hand-edited or partial exports may omit `version` but still carry v2+ collections.
  if (ver < 2 && (Array.isArray(o.teams) || Array.isArray(o.todoGroups) || Array.isArray(o.todoItems) || Array.isArray(o.notes))) {
    ver = 2;
  }

  if (ver > DATA_VERSION) {
    throw new UnsupportedDataVersionError(ver, DATA_VERSION);
  }

  if (ver < 2) {
    return patchDataToV3(migrateV1ToV2(o));
  }

  let teams = parseTeams(Array.isArray(o.teams) ? o.teams : []);
  let people = parsePeople(Array.isArray(o.people) ? o.people : []);
  const items = parseItems(Array.isArray(o.items) ? o.items : []);
  const notified = [...(Array.isArray(o.notifiedReminderIds) ? o.notifiedReminderIds : [])].filter(
    (x): x is string => typeof x === 'string',
  );
  const lastTeamId = typeof o.lastTeamId === 'string' ? o.lastTeamId : undefined;
  const todoGroups = parseTodoGroups(Array.isArray(o.todoGroups) ? o.todoGroups : []);
  const todoItems = parseTodoItems(Array.isArray(o.todoItems) ? o.todoItems : []);

  if (teams.length === 0) {
    const tid = uuid();
    teams = [{ id: tid, name: 'My first team', createdAt: nowIso(), status: 'active' }];
    people = people.map((p) => ({ ...p, teamId: p.teamId || tid }));
  }

  const notes = parseNotes(o.notes);
  const noteGroups = parseNoteGroups(Array.isArray(o.noteGroups) ? o.noteGroups : []);
  let notesLock = parseNotesLock(o.notesLock);
  const utilityDocument = parseUtilityDocument(o.utilityDocument);
  const utilityDocumentTabs = parseUtilityDocumentTabs(o.utilityDocumentTabs);
  const activeDocumentTabId =
    typeof o.activeDocumentTabId === 'string' ? o.activeDocumentTabId : undefined;
  const utilityDocumentLegacySeenAt =
    typeof o.utilityDocumentLegacySeenAt === 'string' ? o.utilityDocumentLegacySeenAt : undefined;
  const utilityStructuredText = parseUtilityStructuredText(o.utilityStructuredText);
  const utilityStructuredTabs = parseUtilityStructuredTabs(o.utilityStructuredTabs);
  const activeStructuredTabId =
    typeof o.activeStructuredTabId === 'string' ? o.activeStructuredTabId : undefined;
  const utilityErdDocuments = parseUtilityErdDocuments(o.utilityErdDocuments);
  const utilitySketchDocuments = parseUtilitySketchDocuments(o.utilitySketchDocuments);
  const noteTodoLinks = parseNoteTodoLinks(o.noteTodoLinks);

  // Defensive: orphan notesLock cleanup. The lock object can survive on
  // disk after the user clears the notes passphrase if the corresponding
  // write was interrupted, or after a sync pull from a device that had
  // already unlocked everything. Keeping the orphan lock around makes
  // the NotesPage prompt the user for a passphrase that no longer
  // unlocks anything, which is indistinguishable from "my data is gone"
  // for a non-technical user. The lock is a UI affordance, not the
  // source of truth, so dropping it here is safe — the only thing it
  // could potentially still decrypt is gone (locked=true notes have
  // already been stripped if their cipher was malformed).
  const hasAnyLockedNote = notes.some((n) => n.locked);
  if (notesLock && !hasAnyLockedNote) {
    notesLock = undefined;
  }

  // `withExtras` keeps any unrecognised top-level keys (e.g. a collection a
  // newer Cadence build added) so an older build round-trips a newer file
  // without dropping data. Known keys below always win.
  let data: AppData = withExtras(o, {
    version: DATA_VERSION,
    teams,
    people,
    items,
    notifiedReminderIds: notified,
    lastTeamId: lastTeamId && teams.some((x) => x.id === lastTeamId) ? lastTeamId : teams[0]?.id,
    todoGroups,
    todoItems,
    aiSettings: parseAISettings(o.aiSettings),
    notes,
    noteGroups,
    notesLock,
    utilityDocument,
    utilityDocumentTabs,
    activeDocumentTabId,
    utilityDocumentLegacySeenAt,
    utilityStructuredText,
    utilityStructuredTabs,
    activeStructuredTabId,
    utilityErdDocuments,
    utilitySketchDocuments,
    noteTodoLinks,
    labels: parseLabels(o.labels),
    agentAccessStamp: typeof o.agentAccessStamp === 'string' ? o.agentAccessStamp : undefined,
    profile: parseProfile(o.profile),
  });

  data = ensureTeamsHaveSelf(data);
  data = ensureTeamsHaveLeader(data);
  data = ensureTeamsHaveSkipLevel(data);
  data = ensureProfile(data);
  data = ensureStructuredTabs(data);
  data = ensureDocumentTabs(data);
  data = ensureNoteTodoLinksFromSourceNoteIds(data);

  return patchDataToV3(data);
}

/**
 * A coarse fingerprint of the user's workspace: how many of each kind of
 * "user-visible thing" the file contains. This is the canonical shape we
 * compare across boots / backups when we suspect data may have been lost.
 *
 * Why this design:
 *   - The numbers themselves are non-sensitive (they don't leak any
 *     content), which means we can safely persist them in localStorage as
 *     a last-known-good marker. localStorage is process-local to the
 *     renderer; it survives Electron restarts but not OS reinstalls.
 *   - "Total" is a single integer that's easy to compare with `<` for
 *     "did we suddenly shrink?". Per-kind values let the integrity banner
 *     tell the user "5 todos before, 0 now" instead of an opaque
 *     "data may be missing".
 *   - We deliberately do NOT include archived/visible distinctions here:
 *     if a user archives every todo group, the total stays the same and
 *     we don't fire a false-positive data-loss banner. The
 *     "all groups archived → empty UI" failure mode is handled by the
 *     TodosPage empty-state hint instead.
 */
export type DataShape = {
  teams: number;
  people: number;
  items: number;
  todoGroups: number;
  todoItems: number;
  notes: number;
  total: number;
};

export function shapeOfData(d: AppData | null | undefined): DataShape {
  if (!d) return { teams: 0, people: 0, items: 0, todoGroups: 0, todoItems: 0, notes: 0, total: 0 };
  const teams = d.teams.length;
  // Synthetic auto-people (Me / leader / skip-level) don't count — they're an
  // empty-workspace convenience scaffold, not actual user content. We strip
  // them so the shape matches what a user would call "my data".
  const people = d.people.filter((p) => !isSyntheticPerson(p)).length;
  const items = d.items.length;
  const todoGroups = d.todoGroups.length;
  const todoItems = d.todoItems.length;
  const notes = d.notes.length;
  const total = teams - 1 /* default "My first team" */ + people + items + todoGroups + todoItems + notes;
  return { teams, people, items, todoGroups, todoItems, notes, total: Math.max(0, total) };
}

function parseAISettings(raw: unknown): AISettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const providers: AIProvider[] = ['anthropic', 'openai', 'gemini', 'gateway'];
  const provider =
    typeof o.provider === 'string' && providers.includes(o.provider as AIProvider)
      ? (o.provider as AIProvider)
      : undefined;
  const apiKey = typeof o.apiKey === 'string' && o.apiKey.trim() ? o.apiKey.trim() : undefined;
  const model = typeof o.model === 'string' && o.model.trim() ? o.model.trim() : undefined;
  const baseUrl = typeof o.baseUrl === 'string' && o.baseUrl.trim() ? o.baseUrl.trim() : undefined;
  const gatewayFormat = GATEWAY_FORMAT_OPTIONS.some((f) => f.value === o.gatewayFormat)
    ? (o.gatewayFormat as GatewayFormat)
    : undefined;
  const authScheme: GatewayAuthScheme | undefined =
    o.authScheme === 'bearer' || o.authScheme === 'raw' || o.authScheme === 'none' ? o.authScheme : undefined;
  const authHeader = typeof o.authHeader === 'string' && o.authHeader.trim() ? o.authHeader.trim() : undefined;
  const requestPath = typeof o.requestPath === 'string' && o.requestPath.trim() ? o.requestPath.trim() : undefined;
  const maxTokensField: GatewayTokenField | undefined =
    o.maxTokensField === 'max_tokens' || o.maxTokensField === 'max_completion_tokens' ? o.maxTokensField : undefined;
  const extraHeaders = parseGatewayHeaders(o.extraHeaders);
  const embeddingModel = typeof o.embeddingModel === 'string' && o.embeddingModel.trim() ? o.embeddingModel.trim() : undefined;
  const { connections, unread: unreadConnections } = parseAIConnections(o.connections, o.unreadConnections);
  const routing = parseAIRouting(o.routing);
  const defaultMeta = parseAIDefaultMeta(o.defaultMeta);
  const systemPrompt = typeof o.systemPrompt === 'string' ? o.systemPrompt : undefined;
  const extractionGuidance =
    typeof o.extractionGuidance === 'string' ? o.extractionGuidance : undefined;
  if (
    !provider && !apiKey && !model && !baseUrl && !gatewayFormat && !authHeader && !authScheme &&
    !requestPath && !maxTokensField && !embeddingModel && !extraHeaders && !connections && !unreadConnections && !routing && !defaultMeta &&
    !systemPrompt && !extractionGuidance
  ) {
    return undefined;
  }
  return withExtras(o, {
    provider, apiKey, model, baseUrl, gatewayFormat, authHeader, authScheme, requestPath, maxTokensField, embeddingModel,
    extraHeaders, connections, unreadConnections, routing, defaultMeta, systemPrompt, extractionGuidance,
  });
}

/** More than this are dropped on load, so the UI and the actions stop at the same number. */
export const MAX_AI_CONNECTIONS = 20;

function parseCapabilities(raw: unknown): AICapability[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = AI_CAPABILITIES.filter((c) => raw.includes(c));
  return out.length ? out : undefined;
}

function trimmed(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/**
 * Valid entries (id, name, provider required); unknown keys inside an entry are kept. Entries
 * that cannot be read are returned in `unread` (objects only, at most 20) so they can be written
 * back instead of being lost. Entries kept aside earlier are tried again each time.
 */
function parseAIConnections(
  raw: unknown,
  previouslyUnread: unknown,
): { connections: AIConnection[] | undefined; unread: Record<string, unknown>[] | undefined } {
  const list = [
    ...(Array.isArray(raw) ? raw : []),
    ...(Array.isArray(previouslyUnread) ? previouslyUnread : []),
  ];
  const providers: AIProvider[] = ['anthropic', 'openai', 'gemini', 'gateway'];
  const seen = new Set<string>([DEFAULT_CONNECTION_ID]);
  const out: AIConnection[] = [];
  const unread: Record<string, unknown>[] = [];
  const setAside = (o: Record<string, unknown>) => {
    if (unread.length < MAX_AI_CONNECTIONS) unread.push(o);
  };
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const id = trimmed(o.id);
    const name = trimmed(o.name);
    const provider = providers.find((p) => p === o.provider);
    if (out.length >= MAX_AI_CONNECTIONS || !id || !name || !provider || seen.has(id)) {
      setAside(o);
      continue;
    }
    seen.add(id);
    const parsed: AIConnection = {
      id,
      name,
      provider,
      apiKey: trimmed(o.apiKey),
      model: trimmed(o.model),
      baseUrl: trimmed(o.baseUrl),
      gatewayFormat: GATEWAY_FORMAT_OPTIONS.find((f) => f.value === o.gatewayFormat)?.value,
      authHeader: trimmed(o.authHeader),
      authScheme: o.authScheme === 'bearer' || o.authScheme === 'raw' || o.authScheme === 'none' ? o.authScheme : undefined,
      requestPath: trimmed(o.requestPath),
      maxTokensField:
        o.maxTokensField === 'max_tokens' || o.maxTokensField === 'max_completion_tokens' ? o.maxTokensField : undefined,
      extraHeaders: parseGatewayHeaders(o.extraHeaders),
      embeddingModel: trimmed(o.embeddingModel),
      capabilities: parseCapabilities(o.capabilities),
      probedAt: trimmed(o.probedAt),
      allowPeopleData: typeof o.allowPeopleData === 'boolean' ? o.allowPeopleData : undefined,
      jsonOverride: o.jsonOverride === true ? true : undefined,
    };
    out.push(withExtras(o, parsed));
  }
  return { connections: out.length ? out : undefined, unread: unread.length ? unread : undefined };
}

function parseAIRouting(raw: unknown): AIRouting | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const routing: AIRouting = {};
  const content = trimmed(o.content);
  const people = trimmed(o.people);
  if (content) routing.content = content;
  if (people) routing.people = people;
  if (o.tasks && typeof o.tasks === 'object' && !Array.isArray(o.tasks)) {
    const tasks: Record<string, string> = {};
    for (const [taskId, value] of Object.entries(o.tasks as Record<string, unknown>)) {
      const id = trimmed(value);
      if (taskId.trim() && id) tasks[taskId.trim()] = id;
    }
    if (Object.keys(tasks).length) routing.tasks = tasks;
  }
  return Object.keys(routing).length ? routing : undefined;
}

function parseAIDefaultMeta(raw: unknown): AIDefaultMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const meta: AIDefaultMeta = {};
  const name = trimmed(o.name);
  const capabilities = parseCapabilities(o.capabilities);
  if (name) meta.name = name;
  if (capabilities) meta.capabilities = capabilities;
  const probedAt = trimmed(o.probedAt);
  if (probedAt) meta.probedAt = probedAt;
  if (typeof o.allowPeopleData === 'boolean') meta.allowPeopleData = o.allowPeopleData;
  if (o.jsonOverride === true) meta.jsonOverride = true;
  return Object.keys(meta).length ? meta : undefined;
}

/** Keeps well-formed `{ name, value }` string pairs; `undefined` when none remain. */
function parseGatewayHeaders(raw: unknown): GatewayHeader[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: GatewayHeader[] = [];
  for (const h of raw) {
    if (!h || typeof h !== 'object') continue;
    const { name, value } = h as Record<string, unknown>;
    if (typeof name !== 'string' || typeof value !== 'string') continue;
    if (!name.trim()) continue;
    out.push({ name: name.trim(), value });
  }
  return out.length ? out : undefined;
}

/**
 * Compatibility contract (pinned by noteGroupCompat.test.ts):
 *  - A list is a flat object and `parentId` an ordinary key on it, so a build
 *    that keeps unknown keys (`withExtras`, since bdb1e73) carries `parentId`
 *    through its own load → save. Do not move the hierarchy into a side table
 *    or a nested structure: builds that predate `withExtras` drop every unknown
 *    key anywhere, so nothing stored outside the fields they know can survive
 *    them, and it would hide `parentId` from the builds that do keep it.
 *  - Keys this build does not know are kept (`withExtras`); known keys always win.
 *  - A `parentId` that dangles is kept verbatim (the tree helpers read it as
 *    root), so a restore or sync can make it valid again.
 */
function parseNoteGroups(raw: unknown[]): NoteGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((g): g is Record<string, unknown> => !!g && typeof g === 'object')
    .map((g, i) => withExtras(g, {
      id: typeof g.id === 'string' ? g.id : uuid(),
      name: typeof g.name === 'string' && g.name.trim() ? g.name.trim() : 'Notes',
      sortOrder: typeof g.sortOrder === 'number' ? g.sortOrder : i,
      pinned: g.pinned === true ? true : undefined,
      ...parseArchiveStamp(g),
      // Kept verbatim even when it dangles: the tree helpers treat a bad parent
      // as root at read time, and a restore/sync can make it valid again.
      parentId: typeof g.parentId === 'string' && g.parentId ? g.parentId : undefined,
      createdAt: typeof g.createdAt === 'string' ? g.createdAt : nowIso(),
    }));
}

function parseNotes(raw: unknown): Note[] {
  if (!Array.isArray(raw)) return [];
  const out: Note[] = [];
  for (const n of raw) {
    if (!n || typeof n !== 'object') continue;
    const o = n as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id) continue;
    const lockedFlag = !!o.locked;
    const cipher = lockedFlag && o.cipher && typeof o.cipher === 'object'
      ? (() => {
          const c = o.cipher as Record<string, unknown>;
          if (typeof c.ivB64 === 'string' && typeof c.cipherB64 === 'string') {
            return { ivB64: c.ivB64, cipherB64: c.cipherB64 };
          }
          return undefined;
        })()
      : undefined;
    // Data-loss guard: a note that claims to be locked but carries no usable
    // cipher cannot be decrypted, and the lock/disable flows skip such rows
    // (they require `n.cipher`). If we still stripped its plaintext `body`
    // here, an interrupted lock-write (cipher not yet persisted) or a sync
    // from a broken peer would turn recoverable plaintext into a permanently
    // empty locked shell. So we only honour `locked` when a valid cipher is
    // present; otherwise we keep whatever plaintext remains and treat the row
    // as unlocked, preserving the content instead of discarding it.
    const locked = lockedFlag && !!cipher;
    out.push(withExtras(o, {
      id: o.id,
      title: typeof o.title === 'string' ? o.title : '',
      body: typeof o.body === 'string' && !locked ? o.body : '',
      bodyFormat:
        o.bodyFormat === 'markdown' || o.bodyFormat === 'prosemirror' ? o.bodyFormat : undefined,
      bodyPlainText:
        !locked && typeof o.bodyPlainText === 'string' ? o.bodyPlainText : undefined,
      locked,
      cipher,
      attachmentRefs: locked && Array.isArray(o.attachmentRefs)
        ? o.attachmentRefs.filter((id): id is string => typeof id === 'string' && !!id.trim())
        : undefined,
      // A stored value is a plaintext copy of the locked body (older builds wrote it): never carried on.
      // The key stays (as undefined) so `withExtras` does not re-add the raw value as an unknown key.
      lockedBodySignature: undefined,
      pinned: !!o.pinned,
      sortOrder: typeof o.sortOrder === 'number' ? o.sortOrder : undefined,
      lastOpenedAt: typeof o.lastOpenedAt === 'string' ? o.lastOpenedAt : undefined,
      ...parseArchiveStamp(o),
      groupId: typeof o.groupId === 'string' && o.groupId ? o.groupId : undefined,
      quickCaptureId: parseQuickCaptureId(o.quickCaptureId),
      labelIds: parseLabelIds(o.labelIds),
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : nowIso(),
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : nowIso(),
    }));
  }
  return out;
}

function parseUtilityDocument(raw: unknown): UtilityDocument | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.body !== 'string') return undefined;
  return withExtras<UtilityDocument>(o, {
    body: o.body,
    bodyFormat:
      o.bodyFormat === 'markdown' || o.bodyFormat === 'prosemirror' ? o.bodyFormat : undefined,
    bodyPlainText: typeof o.bodyPlainText === 'string' ? o.bodyPlainText : undefined,
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : nowIso(),
  });
}

function parseUtilityStructuredText(raw: unknown): UtilityStructuredText | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.content !== 'string') return undefined;
  return withExtras<UtilityStructuredText>(o, {
    content: o.content,
    diffContentLeft: typeof o.diffContentLeft === 'string' ? o.diffContentLeft : undefined,
    diffContent: typeof o.diffContent === 'string' ? o.diffContent : undefined,
    language: o.language === 'yaml' ? 'yaml' : 'json',
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : nowIso(),
  });
}

/** Shared default seed for a freshly-created JSON / YAML tab. */
export const DEFAULT_STRUCTURED_CONTENT = '{\n}\n';

function parseUtilityStructuredTab(raw: unknown, index: number): UtilityStructuredTab | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  // A tab is only meaningful with a string content buffer; anything else is
  // corrupt and dropped defensively rather than crashing the whole load.
  if (typeof o.content !== 'string') return undefined;
  const title =
    typeof o.title === 'string' && o.title.trim() ? o.title : `Untitled ${index + 1}`;
  return withExtras<UtilityStructuredTab>(o, {
    id: typeof o.id === 'string' && o.id ? o.id : uuid(),
    title,
    content: o.content,
    diffContentLeft: typeof o.diffContentLeft === 'string' ? o.diffContentLeft : undefined,
    diffContent: typeof o.diffContent === 'string' ? o.diffContent : undefined,
    language: o.language === 'yaml' ? 'yaml' : 'json',
    diffLanguage: o.diffLanguage === 'json' || o.diffLanguage === 'yaml' ? o.diffLanguage : undefined,
    mode: o.mode === 'diff' ? 'diff' : 'edit',
    ...parseArchiveStamp(o),
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : nowIso(),
  });
}

function parseUtilityDocumentTabs(raw: unknown): UtilityDocumentTab[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  // An empty array is meaningful ("migrated, nothing open"), so it is kept.
  const out: UtilityDocumentTab[] = [];
  const usedIds = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    // A tab without an id, or repeating one, is still a document: give it a fresh
    // id rather than dropping it, and so that closing one cannot close its twin.
    const id = typeof o.id === 'string' && o.id && !usedIds.has(o.id) ? o.id : uuid();
    usedIds.add(id);
    out.push(
      withExtras(o, {
        id,
        title: typeof o.title === 'string' && o.title.trim() ? o.title : 'Untitled',
        body: typeof o.body === 'string' ? o.body : '',
        bodyFormat:
          o.bodyFormat === 'markdown' || o.bodyFormat === 'prosemirror' ? o.bodyFormat : undefined,
        bodyPlainText: typeof o.bodyPlainText === 'string' ? o.bodyPlainText : undefined,
        ...parseArchiveStamp(o),
        updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : nowIso(),
      }),
    );
  }
  return out;
}

function parseUtilityStructuredTabs(raw: unknown): UtilityStructuredTab[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  // Same marker as document tabs: `[]` written by a move means "nothing open",
  // so the legacy buffer must not be migrated again.
  if (raw.length === 0) return [];
  // A non-empty array of unreadable entries yields `undefined` on purpose: the
  // legacy buffer is then migrated, so the only readable copy is not left hidden.
  const tabs = raw
    .map((r, i) => parseUtilityStructuredTab(r, i))
    .filter((t): t is UtilityStructuredTab => Boolean(t));
  return tabs.length > 0 ? tabs : undefined;
}

function parseUtilityErdDocument(raw: unknown): UtilityErdDocument | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  // Require a document object shell so we never invent empty diagrams — but do
  // NOT drop the named library row when nested parse fails (newer ERD_DOC_VERSION,
  // partial corruption). Round-trips must preserve user libraries; Open validates.
  if (!o.document || typeof o.document !== 'object' || Array.isArray(o.document)) {
    return undefined;
  }
  const parsed = parseErdDocument(o.document);
  const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : 'Untitled ERD';
  return withExtras<UtilityErdDocument>(o, {
    id: typeof o.id === 'string' && o.id ? o.id : uuid(),
    title,
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : nowIso(),
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : nowIso(),
    document: parsed.ok ? parsed.doc : (o.document as ErdDocument),
    ...parseArchiveStamp(o),
  });
}

function parseUtilityErdDocuments(raw: unknown): UtilityErdDocument[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => parseUtilityErdDocument(r))
    .filter((d): d is UtilityErdDocument => Boolean(d));
}

function parseUtilitySketchDocument(raw: unknown): UtilitySketchDocument | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.sceneJson !== 'string' || !o.sceneJson.trim()) return undefined;
  const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : 'Untitled sketch';
  return withExtras<UtilitySketchDocument>(o, {
    id: typeof o.id === 'string' && o.id ? o.id : uuid(),
    title,
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : nowIso(),
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : nowIso(),
    sceneJson: o.sceneJson,
    ...parseArchiveStamp(o),
  });
}

function parseUtilitySketchDocuments(raw: unknown): UtilitySketchDocument[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => parseUtilitySketchDocument(r))
    .filter((d): d is UtilitySketchDocument => Boolean(d));
}

function noteTodoPairKey(noteId: string, todoId: string): string {
  return `${noteId}\0${todoId}`;
}

function parseNoteTodoLinks(raw: unknown): NoteTodoLink[] {
  if (!Array.isArray(raw)) return [];
  const out: NoteTodoLink[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const o = row as Record<string, unknown>;
    const noteId = typeof o.noteId === 'string' ? o.noteId.trim() : '';
    const todoId = typeof o.todoId === 'string' ? o.todoId.trim() : '';
    if (!noteId || !todoId) continue;
    const key = noteTodoPairKey(noteId, todoId);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(
      withExtras<NoteTodoLink>(o, {
        id: typeof o.id === 'string' && o.id ? o.id : uuid(),
        noteId,
        todoId,
        createdAt: typeof o.createdAt === 'string' ? o.createdAt : nowIso(),
      }),
    );
  }
  return out;
}

/**
 * Expand-only: copy legacy `sourceNoteId` into `noteTodoLinks` when the pair
 * is missing AND the note still exists. Never deletes `sourceNoteId`
 * (downgrade / AI extract / backup-undo of a deleted note still use it).
 */
function ensureNoteTodoLinksFromSourceNoteIds(data: AppData): AppData {
  const noteIds = new Set(data.notes.map((n) => n.id));
  const links = [...(data.noteTodoLinks ?? [])];
  const seen = new Set(links.map((l) => noteTodoPairKey(l.noteId, l.todoId)));
  let changed = false;
  for (const todo of data.todoItems) {
    const noteId = todo.sourceNoteId?.trim();
    if (!noteId || !noteIds.has(noteId)) continue;
    const key = noteTodoPairKey(noteId, todo.id);
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      id: uuid(),
      noteId,
      todoId: todo.id,
      createdAt: todo.createdAt || nowIso(),
    });
    changed = true;
  }
  if (!changed) {
    return data.noteTodoLinks ? data : { ...data, noteTodoLinks: links };
  }
  return { ...data, noteTodoLinks: links };
}

/**
 * Guarantee the multi-tab JSON / YAML editor has at least one tab and a
 * valid active id, migrating the legacy single-buffer field on first upgrade.
 *
 * Data-safety contract (0% loss):
 *   - If tabs already exist, they win; we only repair a dangling active id.
 *   - Otherwise the legacy `utilityStructuredText` (if any) is migrated into
 *     tab #1 verbatim — no content, diff panes or language are dropped.
 *   - The legacy field itself is intentionally NOT deleted here so a
 *     downgrade still finds the user's data (destructive contract deferred).
 *   - A brand-new workspace (no tabs, no legacy) is left untouched; the
 *     editor page seeds its first tab lazily on open.
 */
function ensureStructuredTabs(data: AppData): AppData {
  const tabs = data.utilityStructuredTabs;
  if (tabs && tabs.length === 0) return data;
  if (tabs && tabs.length > 0) {
    // The active tab must be a visible (non-archived) one. When every tab is
    // archived there is nothing to select: the id is cleared and the tabs stay
    // (never mistaken for "no tabs", so the legacy buffer is not migrated again).
    const activeOk = tabs.some((t) => t.id === data.activeStructuredTabId && t.archived !== true);
    if (activeOk) return data;
    const firstVisible = tabs.find((t) => t.archived !== true)?.id;
    if (firstVisible === data.activeStructuredTabId) return data;
    return { ...data, activeStructuredTabId: firstVisible };
  }

  const legacy = data.utilityStructuredText;
  if (!legacy) return data;

  const migrated: UtilityStructuredTab = {
    id: uuid(),
    title: 'Untitled 1',
    content: legacy.content,
    diffContentLeft: legacy.diffContentLeft,
    diffContent: legacy.diffContent,
    language: legacy.language,
    mode: 'edit',
    updatedAt: legacy.updatedAt || nowIso(),
  };
  return {
    ...data,
    utilityStructuredTabs: [migrated],
    activeStructuredTabId: migrated.id,
  };
}

/**
 * Documents in Utilities → Document are tabs now. Data-safety contract (0% loss):
 *   - `utilityDocumentTabs` PRESENT (even `[]`) is authoritative and the legacy
 *     document is never migrated again — otherwise a document moved to Notes
 *     would come back as a tab on the next load.
 *   - Absent + legacy present: the legacy document becomes tab #1 verbatim.
 *   - The legacy field is never written or deleted (a downgrade still finds it).
 *   - An older build may keep editing the legacy field after migration. When it
 *     is newer than `utilityDocumentLegacySeenAt` and its content is in no tab,
 *     it is added as a recovery tab instead of being ignored.
 *   - A workspace with neither field is left untouched (the page seeds lazily).
 */
const EMPTY_RICH_NODE_TYPES = new Set(['doc', 'paragraph', 'text', 'hardBreak']);

function richNodeHasContent(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  const n = node as { type?: unknown; text?: unknown; content?: unknown };
  if (n.type === 'text') return typeof n.text === 'string' && n.text.trim() !== '';
  // Any structure the user built (image, table, rule, code block, list, heading…)
  // counts even when it holds no text yet.
  if (typeof n.type === 'string' && !EMPTY_RICH_NODE_TYPES.has(n.type)) return true;
  return Array.isArray(n.content) && n.content.some(richNodeHasContent);
}

/**
 * Whether a document holds anything the user made. A rich-text body is a
 * non-empty JSON string even when blank, and a body of only a table or an image
 * has no text; both are judged by structure. When a rich body cannot be read it
 * counts as content: asking one confirmation too many beats discarding a document.
 */
export function utilityDocumentHasContent(
  doc: Pick<UtilityDocument, 'body' | 'bodyFormat'> & { bodyPlainText?: string },
): boolean {
  if (doc.bodyFormat !== 'prosemirror') return doc.body.trim() !== '';
  if ((doc.bodyPlainText ?? '').trim() !== '') return true;
  try {
    return richNodeHasContent(JSON.parse(doc.body));
  } catch {
    return true;
  }
}

function ensureDocumentTabs(data: AppData): AppData {
  const legacy = data.utilityDocument;
  let tabs = data.utilityDocumentTabs;
  let seenAt = data.utilityDocumentLegacySeenAt;
  let activeId = data.activeDocumentTabId;

  if (tabs === undefined) {
    if (!legacy) return data;
    const migrated: UtilityDocumentTab = {
      id: uuid(),
      title: 'Document',
      body: legacy.body,
      bodyFormat: legacy.bodyFormat,
      bodyPlainText: legacy.bodyPlainText,
      updatedAt: legacy.updatedAt || nowIso(),
    };
    return {
      ...data,
      utilityDocumentTabs: [migrated],
      activeDocumentTabId: migrated.id,
      utilityDocumentLegacySeenAt: legacy.updatedAt,
    };
  }

  if (legacy) {
    const legacyMs = Date.parse(legacy.updatedAt);
    const seenMs = seenAt === undefined ? NaN : Date.parse(seenAt);
    // Nothing recorded as seen while tabs exist means the legacy field is new
    // since then (e.g. a downgrade wrote the first legacy document): treat it as
    // unseen so the text does not sit in the file and never show.
    const unseen = seenAt === undefined && utilityDocumentHasContent(legacy);
    const newer = seenAt !== undefined && Number.isFinite(legacyMs) && Number.isFinite(seenMs) && legacyMs > seenMs;
    if (seenAt === undefined && !unseen) {
      seenAt = legacy.updatedAt;
    } else if (unseen || newer) {
      if (!tabs.some((t) => t.body === legacy.body)) {
        tabs = [
          ...tabs,
          {
            id: uuid(),
            title: 'Document (from older version)',
            body: legacy.body,
            bodyFormat: legacy.bodyFormat,
            bodyPlainText: legacy.bodyPlainText,
            updatedAt: legacy.updatedAt,
          },
        ];
      }
      seenAt = legacy.updatedAt;
    }
  }

  // Same rule as the structured tabs: only a non-archived tab can be active, and
  // an all-archived list leaves it undefined instead of re-selecting an archived tab.
  if (tabs.length > 0 && !tabs.some((t) => t.id === activeId && t.archived !== true)) {
    activeId = tabs.find((t) => t.archived !== true)?.id;
  }
  if (tabs === data.utilityDocumentTabs && seenAt === data.utilityDocumentLegacySeenAt && activeId === data.activeDocumentTabId) {
    return data;
  }
  return { ...data, utilityDocumentTabs: tabs, activeDocumentTabId: activeId, utilityDocumentLegacySeenAt: seenAt };
}

function parseNotesLock(raw: unknown): NotesLock | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.saltB64 !== 'string' ||
    typeof o.verifierIvB64 !== 'string' ||
    typeof o.verifierCipherB64 !== 'string'
  ) {
    return undefined;
  }
  let recovery: NotesLock['recovery'] | undefined;
  if (o.recovery && typeof o.recovery === 'object') {
    const r = o.recovery as Record<string, unknown>;
    if (
      typeof r.saltB64 === 'string' &&
      typeof r.ivB64 === 'string' &&
      typeof r.cipherB64 === 'string'
    ) {
      recovery = {
        saltB64: r.saltB64,
        ivB64: r.ivB64,
        cipherB64: r.cipherB64,
        ...(typeof r.accountId === 'string' && r.accountId ? { accountId: r.accountId } : {}),
      };
    }
  }
  return {
    saltB64: o.saltB64,
    verifierIvB64: o.verifierIvB64,
    verifierCipherB64: o.verifierCipherB64,
    ...(recovery ? { recovery } : {}),
  };
}

/**
 * Parse the workspace `profile` object from on-disk JSON.
 *
 * This MUST run inside `normalizeData` — without it, every launch would
 * call `ensureProfile` on an object that never copied `o.profile` off the
 * wire, so `displayName` (and avatar, job title, etc.) would silently
 * reset to the scaffold defaults even though the file on disk still
 * contained the user's edits. That was the "Profile'da kaydettim, restart
 * sonrası Me'ye döndü / sağ üst eski isim" bug.
 */
function parseProfile(raw: unknown): UserProfile | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const fav = Array.isArray(o.favoriteTeamIds)
    ? o.favoriteTeamIds.filter((x): x is string => typeof x === 'string')
    : [];
  const avatar =
    typeof o.avatarDataUrl === 'string' && o.avatarDataUrl.startsWith('data:')
      ? o.avatarDataUrl
      : undefined;
  return withExtras(o, {
    displayName: typeof o.displayName === 'string' && o.displayName.trim() ? o.displayName.trim() : 'Me',
    favoriteTeamIds: fav,
    jobTitle: typeof o.jobTitle === 'string' && o.jobTitle.trim() ? o.jobTitle.trim() : undefined,
    department: typeof o.department === 'string' && o.department.trim() ? o.department.trim() : undefined,
    phone: typeof o.phone === 'string' && o.phone.trim() ? o.phone.trim() : undefined,
    bio: typeof o.bio === 'string' && o.bio.trim() ? o.bio.trim() : undefined,
    avatarDataUrl: avatar,
  });
}

function ensureProfile(data: AppData): AppData {
  const raw = data.profile ?? {
    displayName: 'Me',
    favoriteTeamIds: [],
  };
  const fav = (raw.favoriteTeamIds ?? []).filter((id) => data.teams.some((t) => t.id === id));
  const teams = data.teams.map((t) => ({
    ...t,
    status: t.status && ['active', 'paused', 'archived'].includes(t.status) ? t.status : 'active',
  }));
  const avatar =
    typeof raw.avatarDataUrl === 'string' && raw.avatarDataUrl.startsWith('data:')
      ? raw.avatarDataUrl
      : undefined;
  // Preserve any forward-compat extras carried on the profile (parseProfile
  // keeps unknown keys; rebuilding the object here must not drop them).
  const profile: UserProfile = withExtras(raw as unknown as Record<string, unknown>, {
    displayName: raw.displayName?.trim() ? raw.displayName.trim() : 'Me',
    favoriteTeamIds: fav,
    jobTitle: raw.jobTitle?.trim() || undefined,
    department: raw.department?.trim() || undefined,
    phone: raw.phone?.trim() || undefined,
    bio: raw.bio?.trim() || undefined,
    avatarDataUrl: avatar,
  });
  return { ...data, profile, teams };
}

export * from './noteGroupTree';
export * from './todoTree';
