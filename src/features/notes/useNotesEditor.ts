import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { RichTextPayload, RichTextBodyFormat } from '../../lib/richText';
import {
  noteBodyPatchIsNoOp,
  richBodyFieldsFromPayload,
  type RichTextBodyFields,
} from '../../lib/richTextBody';
import { encryptBodyWithMaster } from '../../lib/notesCrypto';
import { attachmentRefsFromAnyBody } from '../../lib/richTextAttachmentIndex';
import { canonicalDocSignature } from '../../lib/richTextBody';
import { patchNoteLockState } from '../../core/actions';
import type { AppData } from '../../model';
import { noteSnapshotFromNote } from '../../lib/noteRevision/noteRevisionStore';
import type { NoteRevisionSnapshot } from '../../lib/noteRevision/types';
import type { NotesUnlockApi } from '../../providers/NotesUnlockContext';
import type { Note } from '../../model';
import type { NoteRevisionTrigger } from '../../lib/noteRevision/types';
import {
  beginUserOperation,
  DRAFT_UNSAVED,
  registerBeforeFlushHook,
  runBeforeFlushHooks,
} from '../../lib/pendingSaveFlush';
import type { SaveKind } from '../../lib/saveTiming';
import { deriveStoredTitleFromPlainText, noteOwnTitle } from './noteDisplay';
import { t } from '../../lib/i18n';

/**
 * How many previously selected notes stay eligible to receive a late flush.
 * Bounded because each entry pins a full note body in memory, and a flush that
 * has not arrived within this many switches is never going to.
 */
const FLUSH_TARGET_HISTORY = 8;

export type NoteRevisionCapture = (
  prev: Note,
  next: Note,
  trigger: NoteRevisionTrigger,
  options?: { force?: boolean; label?: string },
) => void;

function noteForRevisionSnapshot(note: Note, fields?: RichTextBodyFields): Note {
  if (!fields) return note;
  const attachmentRefs = attachmentRefsFromAnyBody(fields.body, fields.bodyFormat);
  if (note.locked) {
    return {
      ...note,
      body: '',
      bodyFormat: fields.bodyFormat,
      bodyPlainText: undefined,
      // Always an array (even empty) so orphan GC can trust it: a present
      // attachmentRefs list means "these are all the attachments this locked
      // note uses", which is the signal GC needs to safely prune the rest.
      attachmentRefs,
      lockedBodySignature: canonicalDocSignature(fields.body, fields.bodyFormat),
    };
  }
  return {
    ...note,
    ...fields,
    attachmentRefs: undefined,
    lockedBodySignature: undefined,
  };
}

/** Same encrypted body (compared by content: a reload yields new objects for the same bytes). */
function sameCipher(a: Note['cipher'], b: Note['cipher']): boolean {
  if (!a || !b) return a === b;
  return a.ivB64 === b.ivB64 && a.cipherB64 === b.cipherB64;
}

export function useNotesEditor(
  selected: Note | null,
  patchNote: (id: string, patch: Partial<Note>, opts?: { typing?: boolean }) => void,
  /** `false`: refused (the workspace is blocked or sealed); the change was not applied. */
  update: (fn: (d: AppData) => AppData, kind?: SaveKind) => boolean | void,
  unlock: NotesUnlockApi,
  captureRevision?: NoteRevisionCapture,
  createNoteEditIntentRef?: MutableRefObject<string | null>,
  onEncryptError?: (message: string) => void,
) {
  const [decrypted, setDecrypted] = useState<
    ({ noteId: string } & RichTextBodyFields) | null
  >(null);
  const [editorAutoFocus, setEditorAutoFocus] = useState(false);
  const lastSelectedIdRef = useRef<string | null>(null);
  const encryptGenByNote = useRef(new Map<string, number>());
  const latestRevisionNoteRef = useRef<Note | null>(null);
  const latestBodyFieldsRef = useRef<({ noteId: string } & RichTextBodyFields) | null>(null);
  const pendingLockedNoteRef = useRef<Note | null>(null);
  /**
   * Set when the workspace refused the encrypted body and it was kept for a retry: the note's encrypted
   * body at that moment. The retry writes only over that same body; if the note was replaced from
   * outside meanwhile (import, reload), the kept body is let go instead of overwriting what came in.
   */
  const keptDraftBaseRef = useRef<{ noteId: string; cipher: Note['cipher'] } | null>(null);
  const selectedRef = useRef(selected);
  /**
   * Notes selected earlier in this session, oldest first.
   *
   * The body editor is keyed by note id, so switching notes unmounts it — and
   * its cleanup flushes the debounced buffer *after* this render has already
   * pointed `selectedRef` at the new note. That flush still carries the old
   * note's text, so the old note has to stay reachable to receive it.
   *
   * The flush arrives from a passive effect cleanup. React normally drains
   * those before the next commit, but nothing in the contract promises it, so
   * two quick switches can leave the first note's flush still queued while the
   * selection has already moved on twice. Remembering only the immediately
   * previous note would drop that edit; a short history cannot.
   */
  const recentlySelectedRef = useRef(new Map<string, Note>());
  if (selectedRef.current?.id !== selected?.id) {
    const leaving = selectedRef.current;
    if (leaving) {
      const recent = recentlySelectedRef.current;
      // Re-inserted rather than updated in place so the map stays ordered
      // oldest-first and eviction always drops the least recent note.
      recent.delete(leaving.id);
      recent.set(leaving.id, leaving);
      while (recent.size > FLUSH_TARGET_HISTORY) {
        const oldest = recent.keys().next().value;
        if (oldest === undefined) break;
        recent.delete(oldest);
      }
    }
  }
  selectedRef.current = selected;
  // Kept in a ref so the encrypt callbacks below don't need it in their
  // dependency arrays (which would re-register the flush hook on every render).
  const onEncryptErrorRef = useRef(onEncryptError);
  onEncryptErrorRef.current = onEncryptError;

  const ENCRYPT_FAIL_MESSAGE = t(
    'Could not encrypt this locked note — your latest changes are NOT saved. Copy them elsewhere and try again.',
  );

  /**
   * Encrypt the pending locked-note body into the workspace. Returns `DRAFT_UNSAVED` when a body is
   * still held here afterwards (no session key, encryption failed, refused by the workspace, or a newer
   * encrypt of the same note is still running), so the sign-out seal does not end the session over it.
   */
  const flushPendingLockedBody = useCallback(async (): Promise<typeof DRAFT_UNSAVED | void> => {
    const pending = latestBodyFieldsRef.current;
    const note = pendingLockedNoteRef.current;
    if (!pending || !note || pending.noteId !== note.id || !note.locked) return;
    if (noteBodyPatchIsNoOp(note, pending)) {
      latestBodyFieldsRef.current = null;
      return;
    }
    // No key: the note was locked again (or "view" asked for the passphrase) after this body was typed.
    // The body stays here for a flush after the next unlock.
    const key = unlock.read();
    if (!key) return DRAFT_UNSAVED;
    const noteId = note.id;
    const myGen = (encryptGenByNote.current.get(noteId) ?? 0) + 1;
    encryptGenByNote.current.set(noteId, myGen);
    let cipher: Note['cipher'];
    try {
      cipher = await encryptBodyWithMaster(key, pending.body);
    } catch (err) {
      // Leave latestBodyFieldsRef / pendingLockedNoteRef intact so a later flush
      // retries this body instead of silently dropping the user's edit.
      console.error('[cadence] locked-note encrypt failed during flush', err);
      onEncryptErrorRef.current?.(ENCRYPT_FAIL_MESSAGE);
      return DRAFT_UNSAVED;
    }
    // A newer encrypt of this note is running and will write; until it has, the body is not saved.
    if (encryptGenByNote.current.get(noteId) !== myGen) return DRAFT_UNSAVED;
    const attachmentRefs = attachmentRefsFromAnyBody(pending.body, pending.bodyFormat);
    const lockedBodySignature = canonicalDocSignature(pending.body, pending.bodyFormat);
    const kept = keptDraftBaseRef.current?.noteId === noteId ? keptDraftBaseRef.current : null;
    let replacedFromOutside = false;
    // Merge only the lock-state fields onto the live note so a title/pin/archive
    // change made while we were encrypting is preserved (see patchNoteLockState).
    const applied = update((d) => {
      if (kept && !sameCipher(d.notes.find((n) => n.id === noteId)?.cipher, kept.cipher)) {
        replacedFromOutside = true;
        return d;
      }
      return patchNoteLockState(d, noteId, {
        cipher,
        bodyFormat: pending.bodyFormat,
        attachmentRefs,
        lockedBodySignature,
      });
    });
    if (replacedFromOutside) {
      // The note was replaced since the body was kept: let the body go (as before the retry existed);
      // what the editor shows is written again by the next keystroke.
      keptDraftBaseRef.current = null;
      latestBodyFieldsRef.current = null;
      pendingLockedNoteRef.current = null;
      return;
    }
    if (applied === false) {
      // Refused: keep the body so a later flush can retry it, over the note's encrypted body as it is now.
      if (!kept) {
        const live = selectedRef.current?.id === noteId ? selectedRef.current : note;
        keptDraftBaseRef.current = { noteId, cipher: live.cipher };
      }
      return DRAFT_UNSAVED;
    }
    keptDraftBaseRef.current = null;
    const nextNote: Note = {
      ...note,
      body: '',
      locked: true,
      cipher,
      bodyFormat: pending.bodyFormat,
      bodyPlainText: undefined,
      attachmentRefs,
      lockedBodySignature,
    };
    latestRevisionNoteRef.current = nextNote;
    captureRevision?.(note, nextNote, 'autosave');
    latestBodyFieldsRef.current = null;
    pendingLockedNoteRef.current = null;
  }, [unlock, update, captureRevision]);

  useEffect(() => {
    return registerBeforeFlushHook(() => flushPendingLockedBody());
  }, [flushPendingLockedBody]);

  const decryptedForSelected = useMemo(() => {
    if (!selected || !decrypted || decrypted.noteId !== selected.id) return null;
    return decrypted;
  }, [selected, decrypted]);

  /**
   * What this page last knew about a note's title: whether it is its own, apart from the first line (lib/noteTitle.ts).
   * `titles`: the one it had and the one written, since the page may not have drawn the newest yet, or the write may have
   * been refused. `body`: the text it was known with, so a note replaced from outside is looked at anew.
   */
  const titleRef = useRef(new Map<string, { titles: string[]; body: string | undefined; own: boolean }>());
  const ownsTitle = useCallback((note: Note): boolean => {
    const title = note.title ?? '';
    const known = titleRef.current.get(note.id);
    const same = known?.titles.includes(title) ? known : undefined;
    // The text of a locked note may be gone again when its last edit arrives. Never seen open: nothing says the title may go.
    if (note.locked) return same?.own ?? true;
    // It stays its own when the first line comes to read the same for a moment while typing.
    return noteOwnTitle(note) !== null || (same?.own === true && same.body === note.body);
  }, []);
  useEffect(() => {
    if (!selected?.locked || !decryptedForSelected) return;
    const title = selected.title ?? '';
    const known = titleRef.current.get(selected.id);
    // Also when only the title is new: the field above the text, or an assistant, gave it.
    if (known?.body === decryptedForSelected.body && known.titles.includes(title)) return;
    titleRef.current.set(selected.id, {
      titles: [title],
      body: decryptedForSelected.body,
      own: noteOwnTitle(selected, decryptedForSelected) !== null,
    });
  }, [selected, decryptedForSelected]);

  const editorReady = !!selected && (!selected.locked || !!decryptedForSelected);

  // Unlocked notes read body/format only from `selected` so a debounced
  // `setDecrypted` cannot run ahead of `patchNote` and flash prosemirror
  // format with an empty body (that echo resets the caret mid-type).
  const editorBodyFormat: RichTextBodyFormat | 'auto' = selected?.locked
    ? (decryptedForSelected?.bodyFormat ?? selected?.bodyFormat ?? 'auto')
    : (selected?.bodyFormat ?? 'auto');

  const editorBody = !selected
    ? ''
    : selected.locked
      ? decryptedForSelected?.body ?? ''
      : selected.body ?? '';

  useEffect(() => {
    latestRevisionNoteRef.current = selected;
  }, [selected]);

  useEffect(() => {
    return () => {
      void flushPendingLockedBody();
    };
  }, [selected?.id, flushPendingLockedBody]);

  useEffect(() => {
    if (!selected) {
      setDecrypted(null);
      latestRevisionNoteRef.current = null;
      latestBodyFieldsRef.current = null;
      pendingLockedNoteRef.current = null;
      keptDraftBaseRef.current = null;
      return;
    }
    if (decrypted && decrypted.noteId !== selected.id) {
      setDecrypted(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  useEffect(() => {
    if (!selected?.id) {
      lastSelectedIdRef.current = null;
      setEditorAutoFocus(false);
      return;
    }

    const intentId = createNoteEditIntentRef?.current ?? null;
    const selectionChanged = lastSelectedIdRef.current !== selected.id;
    lastSelectedIdRef.current = selected.id;

    if (intentId === selected.id) {
      setEditorAutoFocus(true);
      if (createNoteEditIntentRef) createNoteEditIntentRef.current = null;
      return;
    }

    if (selectionChanged) {
      setEditorAutoFocus(false);
    }
  }, [selected?.id, createNoteEditIntentRef]);

  const clearEditorAutoFocus = useCallback(() => {
    setEditorAutoFocus(false);
  }, []);

  const rememberRevisionNote = useCallback((next: Note) => {
    latestRevisionNoteRef.current = next;
  }, []);

  const getRevisionSnapshot = useCallback((): NoteRevisionSnapshot | null => {
    const note = latestRevisionNoteRef.current;
    if (!note) return null;
    return noteSnapshotFromNote(note);
  }, []);

  /**
   * The note a flush belongs to.
   *
   * An editor that tags its flush with a note id is authoritative: that is the
   * document the user was typing into, whatever has been selected since. An id
   * matching neither the current note nor one selected recently is dropped —
   * losing the last few hundred milliseconds of typing is recoverable, writing
   * it over a different note is not.
   */
  const noteForFlush = useCallback((noteId?: string): Note | null => {
    const current = selectedRef.current;
    if (!noteId) return current;
    if (current?.id === noteId) return current;
    const recent = recentlySelectedRef.current.get(noteId);
    if (recent) return recent;
    // No known way to reach this, but a discarded edit must never be invisible:
    // this is the only trace a field report would have to go on.
    console.error('[cadence] dropped editor flush for unreachable note', noteId);
    return null;
  }, []);

  /**
   * Stable across renders so the editor subtree can be memoized, which is why
   * the note comes from `noteForFlush` rather than a closure: by the time an
   * unmounting editor flushes, the render that replaced it has already moved
   * the selection on.
   */
  const onChangeBody = useCallback((payload: RichTextPayload, flushedNoteId?: string) => {
    const selected = noteForFlush(flushedNoteId);
    if (!selected) return;
    const fields = richBodyFieldsFromPayload(payload);
    const own = ownsTitle(selected);
    const nextTitle = own ? (selected.title ?? '') : deriveStoredTitleFromPlainText(payload.plainText);
    const titleChanged = (selected.title ?? '') !== nextTitle;
    const rememberTitle = () => titleRef.current.set(selected.id, { titles: [selected.title ?? '', nextTitle], body: fields.body, own });
    if (noteBodyPatchIsNoOp(selected, fields, { nextBodyIsCanonical: true }) && !titleChanged) {
      return;
    }
    latestBodyFieldsRef.current = { noteId: selected.id, ...fields };
    const prev = selected;
    if (!selected.locked) {
      rememberTitle();
      const nextNote = noteForRevisionSnapshot(
        { ...selected, title: nextTitle },
        fields,
      );
      rememberRevisionNote(nextNote);
      patchNote(selected.id, titleChanged ? { ...fields, title: nextTitle } : fields, { typing: true });
      captureRevision?.(prev, nextNote, 'autosave');
      return;
    }
    const key = unlock.read();
    if (!key) {
      // Keep the plaintext and the pending refs so a later flush (quit, unlock)
      // can retry. Clearing `decrypted` would set editorBody to '' for a locked
      // note — and if this flush belongs to a *previous* locked note, it would
      // blank the note currently on screen. The user must be told the last
      // keystrokes are not on disk yet, or they will close the window thinking
      // they are.
      pendingLockedNoteRef.current = selected;
      onEncryptErrorRef.current?.(ENCRYPT_FAIL_MESSAGE);
      return;
    }
    rememberTitle();
    setDecrypted({ noteId: selected.id, ...fields });
    if (titleChanged) {
      patchNote(selected.id, { title: nextTitle });
      rememberRevisionNote({ ...selected, title: nextTitle });
    }
    // NOTE: do NOT publish a revision snapshot with the new plaintext signature
    // yet — the matching ciphertext is still encrypting below. Until it lands,
    // latestRevisionNoteRef must keep the previous (cipher ↔ signature
    // consistent) note so a mid-flight session/restore flush can never persist a
    // revision whose signature disagrees with its cipher.
    pendingLockedNoteRef.current = selected;
    const noteId = selected.id;
    const myGen = (encryptGenByNote.current.get(noteId) ?? 0) + 1;
    encryptGenByNote.current.set(noteId, myGen);
    // Typed text reaches the workspace only after the encrypt: a sign-out waits for it.
    const endOperation = beginUserOperation();
    void (async () => {
      try {
        let cipher: Note['cipher'];
        try {
          cipher = await encryptBodyWithMaster(key, fields.body);
        } catch (err) {
          // The plaintext is held in `decrypted` and the pending refs still point
          // at this edit, so a later autosave / flush retries. Tell the user their
          // change is not yet persisted instead of failing silently.
          console.error('[cadence] locked-note encrypt failed', err);
          onEncryptErrorRef.current?.(ENCRYPT_FAIL_MESSAGE);
          return;
        }
        if (encryptGenByNote.current.get(noteId) !== myGen) return;
        const attachmentRefs = attachmentRefsFromAnyBody(fields.body, fields.bodyFormat);
        const lockedBodySignature = canonicalDocSignature(fields.body, fields.bodyFormat);
        const applied = update((d) =>
          patchNoteLockState(d, noteId, {
            cipher,
            bodyFormat: fields.bodyFormat,
            attachmentRefs,
            lockedBodySignature,
          }),
          'typing',
        );
        // This hook's own write changes the note's encrypted body: a body kept earlier is not compared
        // against it (the newest typing is what the next flush writes).
        if (applied !== false && keptDraftBaseRef.current?.noteId === noteId) keptDraftBaseRef.current = null;
        const nextNote: Note = {
          ...selected,
          title: nextTitle,
          body: '',
          locked: true,
          cipher,
          bodyFormat: fields.bodyFormat,
          bodyPlainText: undefined,
          attachmentRefs,
          lockedBodySignature,
        };
        rememberRevisionNote(nextNote);
        captureRevision?.(prev, nextNote, 'autosave');
      } finally {
        endOperation();
      }
    })();
  }, [captureRevision, noteForFlush, ownsTitle, patchNote, rememberRevisionNote, unlock, update]);

  const hideSelected = async () => {
    if (!selected || !selected.locked) return;
    // Flush the debounced editor buffer AND encrypt the pending locked body
    // before dropping the session key / unmounting into NotesLockedView.
    // Order is critical: unlock.clear() before flush would drop up to one
    // debounce of edits (editor onChangeBody bails with no key).
    await runBeforeFlushHooks();
    setDecrypted(null);
    unlock.clear();
  };

  return {
    decrypted,
    setDecrypted,
    editorAutoFocus,
    clearEditorAutoFocus,
    decryptedForSelected,
    editorReady,
    editorBodyFormat,
    editorBody,
    onChangeBody,
    hideSelected,
    getRevisionSnapshot,
    getLatestBodyFields: () => latestBodyFieldsRef.current,
  };
}
