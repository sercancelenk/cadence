/**
 * Desktop quick capture: text typed in the small always-on-top window reaches this renderer (the
 * only writer of workspace data) and becomes a NEW note or a NEW task. Nothing existing is read
 * for writing, changed or removed, and the created rows have exactly the shape the in-app Quick
 * add dialog and "Open file as a new note" create (same AppData actions, same fields), plus the
 * optional `quickCaptureId` marker that lets a retry of the same capture find it.
 */
import { deriveStoredTitleFromPlainText } from '../notes/noteDisplay';
import { pickQuickAddGroupId, todoBodyExtras } from '../../lib/quickAddTarget';
import { clampTaskTitle } from '../../lib/richTextSelectionTask';
import type { RichTextBodyFields } from '../../lib/richTextBody';
import type { AppData } from '../../model';
import type { QuickCaptureCreateRequest } from '../../vite-env';

/** Same cap main applies to the quick capture text. */
export const QUICK_CAPTURE_TEXT_MAX = 20000;

/** Error codes sent back to main in `quick-capture:result`. */
export type QuickCaptureError =
  | 'locked'
  | 'invalid'
  | 'empty'
  | 'not-ready'
  | 'not-writable'
  | 'no-list'
  | 'failed';

export type QuickCaptureOutcome = { ok: true } | { ok: false; error: QuickCaptureError };

/** Plain text → stored rich body fields (the "Open file" .txt import pipeline). */
export type PlainTextToBodyFields = (text: string) => RichTextBodyFields;

/** The request when it is well formed; main validates too, this side does not trust it blindly. */
export function parseQuickCaptureRequest(raw: unknown): QuickCaptureCreateRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.requestId !== 'string' || !r.requestId || r.requestId.length > 200) return null;
  if (typeof r.captureId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(r.captureId)) return null;
  if (r.mode !== 'note' && r.mode !== 'task') return null;
  if (typeof r.text !== 'string' || r.text.length > QUICK_CAPTURE_TEXT_MAX) return null;
  return { requestId: r.requestId, captureId: r.captureId, mode: r.mode, text: r.text };
}

/** How many created capture ids are remembered; a retry comes within seconds, so a short memory is enough. */
export const HANDLED_CAPTURE_IDS_MAX = 200;

export type CaptureLedger = {
  /**
   * Runs `create` for a capture id at most once with success: a repeat of an id already created answers
   * ok without creating, and a repeat while the first is still running waits for and shares its outcome.
   * A failed attempt is forgotten, so its retry creates.
   */
  run: (captureId: string, create: () => Promise<QuickCaptureOutcome>) => Promise<QuickCaptureOutcome>;
};

/**
 * In-memory record of the capture ids this window created. Main may give up waiting on an attempt that
 * was in fact created (a slow answer, a reload) and the quick capture window then retries with the same
 * id. Kept per signed-in account by its owner (the bridge mounts once per account) and never stored.
 * A reload empties it; the retry then finds the created item by its `quickCaptureId` instead
 * (`workspaceHasQuickCapture`, checked in `applyQuickCapture`).
 */
export function createCaptureLedger(max = HANDLED_CAPTURE_IDS_MAX): CaptureLedger {
  const created = new Set<string>();
  const running = new Map<string, Promise<QuickCaptureOutcome>>();
  return {
    run(captureId, create) {
      if (created.has(captureId)) return Promise.resolve({ ok: true });
      const inFlight = running.get(captureId);
      if (inFlight) return inFlight;
      const attempt = (async (): Promise<QuickCaptureOutcome> => {
        try {
          const outcome = await create();
          if (outcome.ok) {
            created.add(captureId);
            if (created.size > max) created.delete(created.values().next().value as string);
          }
          return outcome;
        } catch {
          return { ok: false, error: 'failed' };
        } finally {
          running.delete(captureId);
        }
      })();
      running.set(captureId, attempt);
      return attempt;
    },
  };
}

/** The request id to answer, even when the rest of the request is malformed. */
export function quickCaptureRequestId(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = (raw as Record<string, unknown>).requestId;
  return typeof id === 'string' && id && id.length <= 200 ? id : null;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export type QuickCaptureNoteFields = {
  title: string;
  body: string;
  bodyFormat: RichTextBodyFields['bodyFormat'];
  bodyPlainText?: string;
};

/**
 * Note fields for `patchNote`, like the Quick add dialog: notes have no separate title, so the
 * stored title is the body's first line. Null when there is no text.
 */
export function quickCaptureNoteFields(
  text: string,
  toBodyFields: PlainTextToBodyFields,
): QuickCaptureNoteFields | null {
  const clean = normalizeNewlines(text);
  if (!clean.trim()) return null;
  const fields = toBodyFields(clean);
  return {
    title: deriveStoredTitleFromPlainText(fields.bodyPlainText ?? ''),
    body: fields.body,
    bodyFormat: fields.bodyFormat,
    bodyPlainText: fields.bodyPlainText,
  };
}

export type QuickCaptureTaskArgs = {
  title: string;
  extras: ReturnType<typeof todoBodyExtras>;
};

/**
 * `addTodoItem` arguments: the first non-empty line is the title, the lines after it the task's
 * description. A first line longer than the task title cap is cut for the title and the whole
 * text is kept as the description, so no typed text is dropped. Null when there is no text.
 */
export function quickCaptureTaskArgs(
  text: string,
  toBodyFields: PlainTextToBodyFields,
): QuickCaptureTaskArgs | null {
  const lines = normalizeNewlines(text).split('\n');
  const first = lines.findIndex((line) => line.trim() !== '');
  if (first === -1) return null;
  const firstLine = lines[first]!.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
  if (!firstLine) return null;
  const title = clampTaskTitle(firstLine);
  const rest = lines.slice(first + 1).join('\n').trim();
  const description = title === firstLine ? rest : normalizeNewlines(text).trim();
  const extras = description ? todoBodyExtras(toBodyFields(description)) : undefined;
  return { title, extras };
}

/** The capture's id, stored on the note or task it creates (`quickCaptureId`) and on nothing else. */
type QuickCaptureMarker = { quickCaptureId: string };

/** The AppData actions quick capture uses — the same ones the Quick add dialog uses. */
export type QuickCaptureDeps = {
  addNote: () => string;
  patchNote: (id: string, patch: QuickCaptureNoteFields & QuickCaptureMarker) => boolean;
  addTodoItem: (
    groupId: string,
    title: string,
    extras: NonNullable<QuickCaptureTaskArgs['extras']> | QuickCaptureMarker,
  ) => boolean;
  getLatestSnapshot: () => Pick<AppData, 'notes' | 'todoGroups' | 'todoItems'>;
  isPersistBlocked: () => boolean;
  readStoredGroupId: () => string | null;
  toBodyFields: PlainTextToBodyFields;
};

/**
 * True when the loaded workspace already holds the note or task this capture created. The id is stored on
 * the item in the same update that creates it, so it is saved (or lost, by a reload before the save) together
 * with the item: a retry after a main window reload finds it only when the item really is there.
 */
export function workspaceHasQuickCapture(
  snapshot: Partial<Pick<AppData, 'notes' | 'todoItems'>>,
  captureId: string,
): boolean {
  if (!captureId) return false;
  return (
    (snapshot.notes ?? []).some((n) => n.quickCaptureId === captureId) ||
    (snapshot.todoItems ?? []).some((t) => t.quickCaptureId === captureId)
  );
}

/** Create the note or task. Callers check the lock and that the workspace has loaded first. */
export function applyQuickCapture(
  request: Pick<QuickCaptureCreateRequest, 'mode' | 'text' | 'captureId'>,
  deps: QuickCaptureDeps,
): QuickCaptureOutcome {
  if (deps.isPersistBlocked()) return { ok: false, error: 'not-writable' };
  // A retry of a capture this workspace already has (the first answer was lost to a reload): nothing to create.
  if (workspaceHasQuickCapture(deps.getLatestSnapshot(), request.captureId)) return { ok: true };
  const marker: QuickCaptureMarker = { quickCaptureId: request.captureId };

  if (request.mode === 'note') {
    const fields = quickCaptureNoteFields(request.text, deps.toBodyFields);
    if (!fields) return { ok: false, error: 'empty' };
    const id = deps.addNote();
    // `addNote` hands back an id even when the workspace refused the write.
    if (!deps.getLatestSnapshot().notes.some((n) => n.id === id)) return { ok: false, error: 'not-writable' };
    return deps.patchNote(id, { ...fields, ...marker }) ? { ok: true } : { ok: false, error: 'not-writable' };
  }

  const args = quickCaptureTaskArgs(request.text, deps.toBodyFields);
  if (!args) return { ok: false, error: 'empty' };
  const groupId = pickQuickAddGroupId(deps.getLatestSnapshot().todoGroups, deps.readStoredGroupId());
  // `addTodoItem` reports success even when there is no list to add to, so check first.
  if (!groupId) return { ok: false, error: 'no-list' };
  return deps.addTodoItem(groupId, args.title, { ...args.extras, ...marker })
    ? { ok: true }
    : { ok: false, error: 'not-writable' };
}
