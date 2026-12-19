/**
 * Ticking a task box on a desktop sticky note. The sticky window never writes data: main relays the tick
 * here, to the main window's renderer (the only writer of workspace data), which applies it with the same
 * `patchNote` action the editor saves with, and answers main with `{ requestId, ok, error? }`.
 *
 * Zero data loss: the tick is applied only when the note still is the revision the sticky showed
 * (`updatedAt === baseRevision`) and task number `taskIndex` still is a task item; anything else is
 * refused as `stale` and the sticky gets fresh content. The change is exactly one `checked` attribute of
 * one task item, on a ProseMirror body: the new body is checked against the old one (same JSON tree but
 * for that one attribute) before it is saved. Locked notes and legacy markdown bodies are never changed.
 */
import { parseRichDoc, serializeRichDoc, type RichTextDoc } from '../../lib/richText';
import { isNoteEffectivelyArchived } from '../../core/model/noteGroupTree';
import type { AppData, Note } from '../../model';
import { collectTaskItems, stickyBodyKind, stickyRevision, STICKY_TASK_INDEX_MAX } from './stickyDisplayModel';

/** Error codes main accepts in `stickies:toggle-result` (electron/stickies/validation.cjs TOGGLE_ERRORS). */
export type StickyToggleError = 'stale' | 'busy' | 'locked' | 'not-found' | 'unavailable' | 'failed' | 'invalid';

export type StickyToggleOutcome = { ok: true } | { ok: false; error: StickyToggleError };

/** Main -> main renderer: tick or untick task number `taskIndex` of a pinned note. */
export type StickyToggleRequest = {
  requestId: string;
  noteId: string;
  taskIndex: number;
  checked: boolean;
  baseRevision: string;
};

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function isId(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !CONTROL_CHARS.test(value);
}

/** The request when well formed. Main validates it too; this side does not trust it blindly. */
export function parseStickyToggleRequest(raw: unknown): StickyToggleRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isId(r.requestId, 100)) return null;
  if (!isId(r.noteId, 200)) return null;
  if (typeof r.taskIndex !== 'number' || !Number.isInteger(r.taskIndex)) return null;
  if (r.taskIndex < 0 || r.taskIndex > STICKY_TASK_INDEX_MAX) return null;
  if (typeof r.checked !== 'boolean') return null;
  if (!isId(r.baseRevision, 100)) return null;
  return {
    requestId: r.requestId,
    noteId: r.noteId,
    taskIndex: r.taskIndex,
    checked: r.checked,
    baseRevision: r.baseRevision,
  };
}

/** The request id to answer, even when the rest of the request is malformed. */
export function stickyToggleRequestId(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = (raw as Record<string, unknown>).requestId;
  return isId(id, 100) ? id : null;
}

export type BodyToggleResult =
  | { ok: true; changed: false }
  | { ok: true; changed: true; body: string }
  | { ok: false; error: 'stale' | 'invalid' };

/** Deep equality of two JSON values (plain objects, arrays, primitives). */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => jsonEqual(v, bb[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  const bk = Object.keys(bo);
  return ak.length === bk.length && ak.every((k) => Object.prototype.hasOwnProperty.call(bo, k) && jsonEqual(ao[k], bo[k]));
}

/**
 * True when `after` is `before` with task item number `taskIndex` set to `checked` and nothing else
 * different: the guard run on every toggled body before it is saved.
 */
export function onlyTaskCheckedDiffers(before: string, after: string, taskIndex: number, checked: boolean): boolean {
  const a = parseRichDoc(before);
  const b = parseRichDoc(after);
  if (!a || !b) return false;
  const target = collectTaskItems(a)[taskIndex];
  const toggled = collectTaskItems(b)[taskIndex];
  if (!target || !toggled || toggled.attrs?.checked !== checked) return false;
  // Put the old value back on the new tree and compare whole trees.
  const restored = parseRichDoc(after)!;
  const node = collectTaskItems(restored)[taskIndex]!;
  if (target.attrs && Object.prototype.hasOwnProperty.call(target.attrs, 'checked')) {
    node.attrs = { ...node.attrs, checked: target.attrs.checked };
  } else {
    const rest: Record<string, unknown> = { ...node.attrs };
    delete rest.checked;
    if (target.attrs) node.attrs = rest;
    else delete node.attrs;
  }
  return jsonEqual(a, restored);
}

/**
 * Sets `checked` on task item number `taskIndex` of a ProseMirror JSON body. Every other node, attribute
 * and key order is left as parsed. `stale` when there is no such task item, `invalid` when the body is
 * not a ProseMirror document.
 */
export function toggleTaskInProseMirrorBody(body: string, taskIndex: number, checked: boolean): BodyToggleResult {
  const doc = parseRichDoc(body);
  if (!doc) return { ok: false, error: 'invalid' };
  const task: RichTextDoc | undefined = collectTaskItems(doc)[taskIndex];
  if (!task) return { ok: false, error: 'stale' };
  if ((task.attrs?.checked === true) === checked) return { ok: true, changed: false };
  task.attrs = { ...task.attrs, checked };
  const next = serializeRichDoc(doc);
  if (!onlyTaskCheckedDiffers(body, next, taskIndex, checked)) return { ok: false, error: 'invalid' };
  return { ok: true, changed: true, body: next };
}

/** What the toggle needs from AppData: the live workspace and the editor's own save action. */
export type StickyToggleDeps = {
  getLatestSnapshot: () => Pick<AppData, 'notes' | 'noteGroups'>;
  isPersistBlocked: () => boolean;
  /** `patchNote(id, { body })`: false when nothing could be saved (no workspace, saving blocked). */
  patchNoteBody: (noteId: string, body: string) => boolean;
};

/** The pinned note a tick may change, or why not. */
export function findToggleTarget(
  snapshot: Pick<AppData, 'notes' | 'noteGroups'>,
  noteId: string,
): { ok: true; note: Note } | { ok: false; error: StickyToggleError } {
  const note = snapshot.notes.find((n) => n.id === noteId);
  if (!note || isNoteEffectivelyArchived(note, snapshot.noteGroups ?? [])) return { ok: false, error: 'not-found' };
  if (note.locked) return { ok: false, error: 'locked' };
  return { ok: true, note };
}

/**
 * Applies one tick. Synchronous from reading the note to saving it, so nothing can change the note in
 * between. Callers check that the app is unlocked and the workspace loaded first.
 */
export function applyStickyToggle(
  request: Pick<StickyToggleRequest, 'noteId' | 'taskIndex' | 'checked' | 'baseRevision'>,
  deps: StickyToggleDeps,
): StickyToggleOutcome {
  if (deps.isPersistBlocked()) return { ok: false, error: 'unavailable' };
  const target = findToggleTarget(deps.getLatestSnapshot(), request.noteId);
  if (!target.ok) return target;
  const { note } = target;
  if (stickyRevision(note) !== request.baseRevision) return { ok: false, error: 'stale' };
  if (stickyBodyKind(note) !== 'prosemirror') return { ok: false, error: 'invalid' };
  const result = toggleTaskInProseMirrorBody(note.body, request.taskIndex, request.checked);
  if (!result.ok) return result;
  if (!result.changed) return { ok: true };
  return deps.patchNoteBody(note.id, result.body) ? { ok: true } : { ok: false, error: 'failed' };
}
