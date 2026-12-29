import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useOptionalToast } from '../../components/ui/Toast';
import { DRAFT_UNSAVED, registerBeforeFlushHook } from '../../lib/pendingSaveFlush';
import { plainTextFromBodyFields, type RichTextBodyFields } from '../../lib/richTextBody';
import { registerTodoEditorBusy } from '../../lib/todoEditorBusy';
import { t } from '../../lib/i18n';
import type { TodoItem } from '../../model';
import { itemToBodyFields, todoBodyPatchFromFields } from './todoBody';
import type { TodoRowPatch } from './TodoTaskRow';

export type TodoEditField = 'title' | 'body';

/** The words of one open editor. One object per edit, changed in place, so whoever holds it sees the last keystroke. */
type EditDraft = {
  /** The task as it was when editing began: Cancel goes back to it. */
  base: TodoItem;
  /** What the task holds by this editor's own doing: `base`, and after a flush the words written then. */
  written: TodoItem;
  title: string;
  body: RichTextBodyFields;
  bodyTouched: boolean;
  field: TodoEditField;
};

/** Unsaved words of a row that is being mounted anew elsewhere in the list, for that moment only. */
const movingDrafts = new Map<string, EditDraft>();

const UNDO_MS = 6000;

type Field = 'title' | 'body';
type Words = Pick<TodoItem, 'title' | 'body' | 'bodyFormat' | 'bodyPlainText'>;

const sameWords = (field: Field, a: Words, b: Words): boolean =>
  field === 'title'
    ? a.title === b.title
    : (a.body ?? '') === (b.body ?? '') &&
      (!a.body || (a.bodyFormat ?? undefined) === (b.bodyFormat ?? undefined)) &&
      plainTextFromBodyFields(a) === plainTextFromBodyFields(b);

/** `target` with the words of `from` in these fields. */
function withFields(target: Words, from: Words, fields: readonly Field[]): Words {
  return {
    title: fields.includes('title') ? from.title : target.title,
    ...(fields.includes('body')
      ? { body: from.body, bodyFormat: from.bodyFormat, bodyPlainText: from.bodyPlainText }
      : { body: target.body, bodyFormat: target.bodyFormat, bodyPlainText: target.bodyPlainText }),
  };
}

/** The patch that puts the words of `from` into the task in these fields. */
function patchOf(from: Words, fields: readonly Field[]): TodoRowPatch {
  return {
    ...(fields.includes('title') ? { title: from.title } : {}),
    ...(fields.includes('body') ? todoBodyPatchFromFields(itemToBodyFields(from)) : {}),
  };
}

/** The words in the editor. A title that is empty for now stands for the one the task has; a body nobody typed in is the task's. */
function draftWords(draft: EditDraft): Words {
  const { written, base } = draft;
  const body = draft.bodyTouched
    ? { body: '', bodyFormat: undefined, bodyPlainText: undefined, ...todoBodyPatchFromFields(draft.body) }
    : { body: written.body, bodyFormat: written.bodyFormat, bodyPlainText: written.bodyPlainText };
  return { ...body, title: draft.title === base.title ? base.title : draft.title.trim() || written.title };
}

const FIELDS: readonly Field[] = ['title', 'body'];

/**
 * Editing one task in its row. The rule: words that were typed are never lost by anything but the user's own Cancel,
 * and Cancel can be undone.
 *  - Clicking elsewhere, another window, another app: the editor stays open. Whatever flushes the workspace (blur, ⌘S,
 *    lock, sign-out, sync, quit, closing the window) also writes the words so far, and the editor stays open.
 *  - The row leaves the page (another page, a folded list, a filter): the words are saved, with Undo.
 *  - Escape and Cancel go back to the task as it was, also when a flush had written words meanwhile, with Undo.
 *  - A write that is refused leaves the editor open.
 * And no newer words from elsewhere (another device, a tab, Planning) are replaced behind the user's back: a flush, a
 * Cancel and an Undo leave a field alone that somebody else has changed since. Typed words win over it only where they
 * would be gone otherwise: on the user's own Save, and when the row or the page goes away.
 *
 * `write` returns false when the task could not be changed. `read` is the task as it is stored now.
 */
export function useTodoRowEdit({
  item,
  userId,
  read,
  write,
  editorRef,
  onClosed,
}: {
  item: TodoItem;
  /** Whose tasks these are; words that wait for a row wait for this account only. */
  userId: string;
  read?: () => TodoItem | undefined;
  write: (patch: TodoRowPatch, quiet: boolean) => boolean;
  /** The element around the open editor. */
  editorRef: RefObject<HTMLElement | null>;
  /** After Save or Cancel: focus goes back to the row. */
  onClosed: () => void;
}) {
  const toast = useOptionalToast();
  const draftRef = useRef<EditDraft | null>(null);
  const [editing, setEditing] = useState(false);
  /** Grows with every opening, so an editor that is opened with other words is a new one. */
  const [session, setSession] = useState(0);
  const [title, setTitleState] = useState(item.title);
  const [body, setBodyState] = useState<RichTextBodyFields>(() => itemToBodyFields(item));
  const [titleMissing, setTitleMissing] = useState(false);
  const latest = useRef({ item, read, write, onClosed, toast });
  latest.current = { item, read, write, onClosed, toast };
  /** The task now; undefined when it is gone. */
  const stored = (): TodoItem | undefined => (latest.current.read ? latest.current.read() : latest.current.item);
  const mountedRef = useRef(false);
  /** The words of the last Cancel, while its Undo is offered. */
  const discarded = useRef<{ draft: EditDraft; toastId?: string; until: number } | null>(null);

  const show = (draft: EditDraft) => {
    draftRef.current = draft;
    setTitleState(draft.title);
    setBodyState(draft.body);
    setTitleMissing(false);
    setEditing(true);
    setSession((n) => n + 1);
  };

  // While the row is in edit mode an outside writer (an AI agent) must not change the task under it.
  useEffect(() => (editing ? registerTodoEditorBusy(item.id) : undefined), [editing, item.id]);

  /** The rich text editor hands its words over after a pause in typing; leaving it hands them over now. */
  const drainEditor = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && editorRef.current?.contains(active)) active.blur();
  };

  /** Puts the words of `from` into the task in these fields; what the task then holds counts as written by `draft`. */
  const put = (draft: EditDraft, from: Words, fields: readonly Field[], quiet: boolean): boolean => {
    const now = stored();
    if (!now) return false;
    const changing = fields.filter((f) => !sameWords(f, now, from));
    if (changing.length > 0 && !latest.current.write(patchOf(from, changing), quiet)) return false;
    // Read back where possible: the store may tidy what it is given.
    const after = latest.current.read ? (stored() ?? from) : from;
    draft.written = { ...draft.written, ...withFields(draft.written, after, fields) };
    return true;
  };
  /** Fields with words that are not in the task by this editor's doing. */
  const unwritten = (draft: EditDraft) => FIELDS.filter((f) => !sameWords(f, draftWords(draft), draft.written));
  const changedElsewhere = (draft: EditDraft, field: Field) => {
    const now = stored();
    return !!now && !sameWords(field, now, draft.written);
  };

  /** A flush in the background. False while words are left that it could not or may not write. */
  const flushDraft = (draft: EditDraft): boolean => {
    const open = unwritten(draft);
    const free = open.filter((f) => !changedElsewhere(draft, f));
    return put(draft, draftWords(draft), free, true) && free.length === open.length;
  };

  // Every flush of the workspace takes the words along: blur, ⌘S, lock, sign-out, before a sync, quit.
  useEffect(() => {
    if (!editing) return;
    const flush = () => (draftRef.current && !flushDraft(draftRef.current) ? DRAFT_UNSAVED : undefined);
    const unregister = registerBeforeFlushHook(flush);
    // A page that goes away at once waits for no hook: hand the words over before the workspace is written.
    const leave = () => {
      drainEditor();
      const draft = draftRef.current;
      if (draft) put(draft, draftWords(draft), unwritten(draft), true);
    };
    window.addEventListener('pagehide', leave, true);
    window.addEventListener('beforeunload', leave, true);
    return () => {
      unregister();
      window.removeEventListener('pagehide', leave, true);
      window.removeEventListener('beforeunload', leave, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads refs only
  }, [editing]);

  // A sub-task's row moves in the page when its parent stops or starts being shown, which mounts it anew. The unsaved
  // words go with it: the old row leaves them as it goes, and the new one takes them in the same commit.
  useLayoutEffect(() => {
    mountedRef.current = true;
    const id = `${userId}:${item.id}`;
    const kept = movingDrafts.get(id);
    if (kept) {
      movingDrafts.delete(id);
      show(kept);
    }
    return () => {
      mountedRef.current = false;
      const draft = draftRef.current;
      if (!draft) return;
      drainEditor();
      movingDrafts.set(id, draft);
      window.setTimeout(() => {
        if (movingDrafts.get(id) !== draft) return;
        // The row really left the page: its words are saved, not dropped.
        movingDrafts.delete(id);
        const fields = unwritten(draft);
        const before = stored();
        if (fields.length === 0) return;
        if (!before) {
          // Deleted with the words still open: they wait for the Undo of that delete.
          movingDrafts.set(id, draft);
          return;
        }
        if (!put(draft, draftWords(draft), fields, false)) {
          // Refused: they wait here, and the editor opens with them when the row is shown again.
          movingDrafts.set(id, draft);
          return;
        }
        // Nothing to undo from the lock screen.
        if (document.querySelector('.auth-screen')) return;
        latest.current.toast?.show({
          kind: 'success',
          title: t('Your changes to the task were saved'),
          durationMs: UNDO_MS,
          action: { label: t('Undo'), onClick: () => put(draft, before, fields.filter((f) => !changedElsewhere(draft, f)), false) },
        });
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per row; everything else is read from refs
  }, [item.id, userId]);

  const begin = (field: TodoEditField = 'title') => {
    if (draftRef.current) return;
    show({ base: item, written: item, title: item.title, body: itemToBodyFields(item), bodyTouched: false, field });
  };

  const close = () => {
    draftRef.current = null;
    setEditing(false);
    latest.current.onClosed();
  };

  const save = () => {
    const draft = draftRef.current;
    if (!draft) return;
    if (!draft.title.trim()) {
      setTitleMissing(true);
      return;
    }
    drainEditor();
    // Every field the user worked on, also one that was changed elsewhere after a flush had written it.
    const words = draftWords(draft);
    const mine = FIELDS.filter((f) => !sameWords(f, words, draft.base) || !sameWords(f, draft.written, draft.base));
    if (put(draft, words, mine, false)) close();
  };

  /** Whether the editor holds other words than the task did when it was opened. */
  const typed = (draft: EditDraft) => FIELDS.some((f) => !sameWords(f, draftWords({ ...draft, written: draft.base }), draft.base));

  /** Puts the words of the last Cancel back. */
  const undoCancel = () => {
    const last = discarded.current;
    if (!last) return false;
    discarded.current = null;
    if (last.toastId) latest.current.toast?.dismiss(last.toastId);
    const { draft } = last;
    if (!mountedRef.current) {
      // The row is gone meanwhile: the words go into the task itself.
      put(draft, draftWords(draft), unwritten(draft), false);
      return true;
    }
    const open = draftRef.current;
    if (open) {
      drainEditor();
      // Another edit was begun since: its words are kept the same way, not overwritten.
      if (typed(open)) offerUndo(open);
    }
    show(draft);
    return true;
  };

  const offerUndo = (draft: EditDraft) => {
    const toastId = latest.current.toast?.show({
      kind: 'info',
      title: t('Changes discarded'),
      durationMs: UNDO_MS,
      action: { label: t('Undo'), onClick: undoCancel },
    });
    discarded.current = { draft: { ...draft, field: 'title' }, toastId, until: Date.now() + UNDO_MS };
  };

  const cancel = () => {
    const draft = draftRef.current;
    if (!draft) return;
    drainEditor();
    const changed = typed(draft);
    // Words that a flush wrote meanwhile are taken out of the task again, unless somebody changed them since.
    const back = FIELDS.filter((f) => !sameWords(f, draft.written, draft.base) && !changedElsewhere(draft, f));
    if (back.length > 0 && !put(draft, draft.base, back, false)) return;
    close();
    if (changed) offerUndo(draft);
  };

  const setTitle = (next: string) => {
    if (draftRef.current) draftRef.current.title = next;
    setTitleState(next);
    if (next.trim()) setTitleMissing(false);
  };
  const setBody = (next: RichTextBodyFields) => {
    if (draftRef.current) {
      draftRef.current.body = next;
      draftRef.current.bodyTouched = true;
    }
    setBodyState(next);
  };

  return {
    editing,
    session,
    field: draftRef.current?.field ?? 'title',
    title,
    body,
    titleMissing,
    setTitle,
    setBody,
    begin,
    save,
    cancel,
    /** For ⌘Z on the row while the Undo of a Cancel is offered; false when there is nothing to undo. */
    undoCancel: () => (discarded.current && discarded.current.until > Date.now() ? undoCancel() : false),
  };
}
