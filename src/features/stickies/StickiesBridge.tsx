import { useEffect, useRef } from 'react';
import { useSession } from '../../providers/AuthContext';
import { useAppDataActions, useAppDataSelector, usePersistStatus } from '../../providers/AppDataContext';
import { isNoteEffectivelyArchived } from '../../core/model/noteGroupTree';
import type { AppData, Note } from '../../model';
import {
  buildStickyDisplayModel,
  stickyBodyKind,
  stickyRevision,
  type MarkdownToDoc,
  type StickyDisplayModel,
} from './stickyDisplayModel';
import {
  applyStickyToggle,
  parseStickyToggleRequest,
  stickyToggleRequestId,
  type StickyToggleError,
  type StickyToggleOutcome,
} from './stickyToggleTask';
import { isNoteEditorBusy } from '../../lib/noteEditorBusy';
import {
  forgetPinnedLocally,
  getStickiesState,
  refreshPinnedStickies,
  stickiesAvailable,
  useStickiesState,
} from './stickiesStore';

export const STICKY_CONTENT_DEBOUNCE_MS = 300;

type Snapshot = Pick<AppData, 'notes' | 'noteGroups'>;

/** What the bridge does with one pinned id against the loaded workspace. */
export type PinnedNoteStatus =
  | { kind: 'show'; note: Note }
  /** The note was in this workspace and is now deleted, archived or locked: close its sticky. */
  | { kind: 'gone' }
  /** Never seen in this workspace (another account's pin on this Mac, say): leave it alone. */
  | { kind: 'unknown' };

/**
 * Classifies a pinned id. `seen` holds the ids found in this workspace since the bridge mounted (once per
 * signed-in account): only a note that was here and is not any more counts as gone, so a pin made under
 * another account on the same Mac is never dropped.
 */
export function pinnedNoteStatus(snapshot: Snapshot, noteId: string, seen: Set<string>): PinnedNoteStatus {
  const note = snapshot.notes.find((n) => n.id === noteId);
  if (!note) return seen.has(noteId) ? { kind: 'gone' } : { kind: 'unknown' };
  seen.add(noteId);
  if (note.locked || isNoteEffectivelyArchived(note, snapshot.noteGroups ?? [])) return { kind: 'gone' };
  return { kind: 'show', note };
}

/** Legacy markdown bodies need the editor's markdown import, loaded only when such a note is pinned. */
let markdownToDoc: MarkdownToDoc | null = null;
let markdownLoad: Promise<void> | null = null;
let markdownLoadFailed = false;

function loadMarkdown(): Promise<void> {
  if (!markdownLoad) {
    markdownLoad = import('../../lib/richTextImport')
      .then((m) => {
        markdownToDoc = m.markdownToRichDoc;
      })
      .catch(() => {
        markdownLoadFailed = true;
      });
  }
  return markdownLoad;
}

/** The model to send, or null while the markdown import is still loading. */
function modelFor(note: Note, onMarkdownReady: () => void): StickyDisplayModel | null {
  if (stickyBodyKind(note) === 'markdown' && !markdownToDoc && !markdownLoadFailed) {
    void loadMarkdown().then(onMarkdownReady);
    return null;
  }
  try {
    return buildStickyDisplayModel(note, markdownToDoc ?? undefined);
  } catch {
    // A body the import cannot read is shown as its lines, never as nothing.
    return buildStickyDisplayModel(note);
  }
}

/**
 * Keeps main's copy of the pinned notes' content in step with the workspace, and tells main when a pinned
 * note is gone. Works only while `active` (app unlocked, workspace loaded, macOS bridge present): nothing
 * is sent while locked, and when the lock comes up main clears and hides the sticky windows itself. A
 * change is sent once it settles for {@link STICKY_CONTENT_DEBOUNCE_MS}; main's `request-content` is
 * answered at once. Content is read from the live workspace (`getLatestSnapshot`), not a render closure.
 */
export function useStickiesContentSync(active: boolean): { pushNow: (noteIds: readonly string[]) => void } {
  const { getLatestSnapshot, isPersistBlocked, isWorkspaceUnreadable } = useAppDataActions();
  const notes = useAppDataSelector((d) => d.notes);
  const noteGroups = useAppDataSelector((d) => d.noteGroups);
  const { pinned } = useStickiesState();
  const lastSent = useRef(new Map<string, string>());
  const seen = useRef(new Set<string>());
  const live = useRef({ active, getLatestSnapshot, isPersistBlocked, isWorkspaceUnreadable });
  live.current = { active, getLatestSnapshot, isPersistBlocked, isWorkspaceUnreadable };
  const pushRef = useRef<(ids: readonly string[], force: boolean) => void>(() => {});

  pushRef.current = (ids, force) => {
    const s = live.current;
    const a = window.cadence;
    if (!s.active || !a?.stickiesContent) return;
    // A workspace that did not load holds no notes; nothing may be judged gone from it.
    const trusted = !s.isPersistBlocked() && !s.isWorkspaceUnreadable();
    const snapshot = s.getLatestSnapshot();
    const gone: string[] = [];
    for (const id of ids) {
      if (!getStickiesState().pinned.includes(id)) continue;
      const status = pinnedNoteStatus(snapshot, id, seen.current);
      if (status.kind === 'gone') {
        if (trusted) gone.push(id);
        continue;
      }
      if (status.kind !== 'show') continue;
      const model = modelFor(status.note, () => pushRef.current([id], false));
      if (!model) continue;
      const revision = stickyRevision(status.note);
      const key = `${revision}\u0000${JSON.stringify(model)}`;
      if (!force && lastSent.current.get(id) === key) continue;
      a.stickiesContent({ noteId: id, model, revision });
      lastSent.current.set(id, key);
    }
    for (const id of gone) {
      a.stickiesDeleted?.({ noteId: id });
      lastSent.current.delete(id);
      seen.current.delete(id);
    }
    forgetPinnedLocally(gone);
  };

  useEffect(() => {
    if (!active) {
      // Main forgets the content when the lock comes up; send it all again after unlock.
      lastSent.current.clear();
      return;
    }
    void refreshPinnedStickies();
  }, [active]);

  useEffect(() => {
    if (!active || pinned.length === 0) return;
    const timer = window.setTimeout(() => pushRef.current(pinned, false), STICKY_CONTENT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [active, pinned, notes, noteGroups]);

  useEffect(() => {
    if (!active) return;
    const subscribe = window.cadence?.onStickiesRequestContent;
    if (!subscribe) return;
    const off = subscribe((request) => {
      const ids = Array.isArray(request?.noteIds)
        ? request.noteIds.filter((id): id is string => typeof id === 'string')
        : [];
      // Main may ask right after a pin made elsewhere (the menu bar): read the list first.
      void refreshPinnedStickies().then(() => pushRef.current(ids, true));
    });
    return () => {
      off?.();
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onFocus = () => {
      void refreshPinnedStickies();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [active]);

  return { pushNow: (ids) => pushRef.current(ids, true) };
}

/**
 * Answers task ticks from sticky windows (relayed by main) while `active`. Each request gets exactly one
 * `stickiesToggleResult`. A refused tick (`stale`, a note changed since the sticky drew it; `busy`, the note
 * is open for editing in the main window) gets fresh content pushed, so the sticky shows the note as it is.
 */
export function useStickiesToggleBridge(active: boolean, pushNow: (noteIds: readonly string[]) => void): void {
  const { getLatestSnapshot, isPersistBlocked, patchNote } = useAppDataActions();
  const live = useRef({ active, getLatestSnapshot, isPersistBlocked, patchNote, pushNow });
  live.current = { active, getLatestSnapshot, isPersistBlocked, patchNote, pushNow };

  useEffect(() => {
    if (!active) return;
    const subscribe = window.cadence?.onStickiesToggleTask;
    if (!subscribe) return;
    const reply = (requestId: string, ok: boolean, error?: StickyToggleError) => {
      window.cadence?.stickiesToggleResult?.(error ? { requestId, ok, error } : { requestId, ok });
    };
    const off = subscribe((raw) => {
      const request = parseStickyToggleRequest(raw);
      if (!request) {
        const id = stickyToggleRequestId(raw);
        if (id) reply(id, false, 'invalid');
        return;
      }
      const s = live.current;
      if (!s.active) {
        reply(request.requestId, false, 'unavailable');
        return;
      }
      let outcome: StickyToggleOutcome;
      if (isNoteEditorBusy(request.noteId)) {
        // The note is open in the editor with focus or unsaved typing: the editor would save its own copy
        // over the tick (richTextExternalSync `drop-stale`). Refuse rather than report a tick that is undone.
        reply(request.requestId, false, 'busy');
        s.pushNow([request.noteId]);
        return;
      }
      try {
        outcome = applyStickyToggle(request, {
          getLatestSnapshot: s.getLatestSnapshot,
          isPersistBlocked: s.isPersistBlocked,
          patchNoteBody: (noteId, body) => s.patchNote(noteId, { body }),
        });
      } catch {
        outcome = { ok: false as const, error: 'failed' as const };
      }
      if (outcome.ok) reply(request.requestId, true);
      else reply(request.requestId, false, outcome.error);
      // Ticked: show the saved note now. Refused: show the note as it is, so the box goes back.
      s.pushNow([request.noteId]);
    });
    return () => {
      off?.();
    };
  }, [active]);
}

/**
 * Desktop sticky notes bridge (macOS). Mounted beside the lock gate, like DesktopBackgroundBridge: it
 * watches the lock itself. Renders nothing; a no-op where sticky notes are not available.
 */
export function StickiesBridge() {
  const { phase } = useSession();
  const { ready } = usePersistStatus();
  const active = phase === 'open' && ready && stickiesAvailable();
  const { pushNow } = useStickiesContentSync(active);
  useStickiesToggleBridge(active, pushNow);
  return null;
}
