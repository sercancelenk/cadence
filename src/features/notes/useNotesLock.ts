import { useCallback, useState } from 'react';
import { useAccount } from '../../AccountContext';
import type { AppData } from '../../model';
import {
  createNotesLock,
  decryptBodyWithMaster,
  encryptBodyWithMaster,
  unlockMaster,
  unwrapPassphraseFromRecovery,
  wrapPassphraseForRecovery,
} from '../../lib/notesCrypto';
import type { NotesUnlockApi } from '../../providers/NotesUnlockContext';
import type { Note, NotesLock } from '../../model';
import { purgeNoteRevisionHistory } from '../../lib/noteRevision/noteRevisionStore';
import { attachmentRefsFromAnyBody } from '../../lib/richTextAttachmentIndex';
import { backfillBodyPlainText, canonicalDocSignature } from '../../lib/richTextBody';
import type { RichTextBodyFields } from '../../lib/richTextBody';
import type { NoteRevisionCapture } from './useNotesEditor';
import { FORCE_RESET_PHRASE, MIN_NOTES_PASSPHRASE_LENGTH, type PendingIntent } from './noteLockTypes';
import { prepareForRemoteApply } from '../../lib/syncApplyGuard';
import { notesRecoveryRenewalStep } from '../../lib/notesRecovery';
import { runBeforeFlushHooks, trackUserOperation } from '../../lib/pendingSaveFlush';
import { patchNoteLockState } from '../../core/actions';
import { PLACEHOLDER_TITLE } from './notePreferences';

/**
 * Notes lock / passphrase flows for the Notes page.
 *
 * Strict per-note unlock UX:
 *   - Lock encrypts the body, clears in-memory plaintext, and drops the session master key.
 *   - Hide on a viewed locked note clears plaintext and session key.
 *   - Unlock to view ALWAYS prompts for the passphrase (requestAction('view') calls unlock.clear() first).
 *   - performAction callers must pass a freshly-derived CryptoKey — not unlock.read() right after remember().
 */
type UseNotesLockArgs = {
  data: AppData;
  selected: Note | null;
  decrypted: ({ noteId: string } & RichTextBodyFields) | null;
  setDecrypted: React.Dispatch<
    React.SetStateAction<({ noteId: string } & RichTextBodyFields) | null>
  >;
  unlock: NotesUnlockApi;
  replaceNote: (note: Note) => void;
  setNotesLock: (lock: NotesLock | undefined) => void;
  update: (fn: (d: AppData) => AppData) => void;
  removeNote: (id: string) => void;
  captureRevision?: NoteRevisionCapture;
  getLatestBodyFields?: () => ({ noteId: string } & RichTextBodyFields) | null;
  onEncryptError?: (message: string) => void;
};

export function useNotesLock({
  data,
  selected,
  decrypted,
  setDecrypted,
  unlock,
  replaceNote,
  setNotesLock,
  update,
  removeNote,
  captureRevision,
  getLatestBodyFields,
  onEncryptError,
}: UseNotesLockArgs) {
  const account = useAccount();

  const [setupOpen, setSetupOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [pendingIntent, setPendingIntent] = useState<PendingIntent | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmDisableLock, setConfirmDisableLock] = useState(false);

  const [setupPw1, setSetupPw1] = useState('');
  const [setupPw2, setSetupPw2] = useState('');
  const [setupEnableRecovery, setSetupEnableRecovery] = useState(true);
  const [setupAccountPw, setSetupAccountPw] = useState('');
  const [unlockPw, setUnlockPw] = useState('');
  const [setupErr, setSetupErr] = useState<string | null>(null);
  const [unlockErr, setUnlockErr] = useState<string | null>(null);
  const [disableErr, setDisableErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forceResetOpen, setForceResetOpen] = useState(false);
  const [forceResetInput, setForceResetInput] = useState('');
  const [recoverOpen, setRecoverOpen] = useState(false);
  const [recoverPw, setRecoverPw] = useState('');
  const [recoverErr, setRecoverErr] = useState<string | null>(null);
  const [addRecoveryOpen, setAddRecoveryOpen] = useState(false);
  const [addRecoveryNotesPw, setAddRecoveryNotesPw] = useState('');
  const [addRecoveryAccountPw, setAddRecoveryAccountPw] = useState('');
  const [addRecoveryErr, setAddRecoveryErr] = useState<string | null>(null);

  // Lock / unlock / remove locking: the workspace changes only after the encrypt or decrypt, so a
  // sign-out waits for these (`trackUserOperation`), as for the dialog submits below.
  const performAction = useCallback(
    (intent: PendingIntent, key: CryptoKey, targetNote: Note | null) => trackUserOperation(async () => {
      switch (intent) {
        case 'view': {
          if (targetNote?.locked && targetNote.cipher) {
            setBusy(true);
            try {
              const body = await decryptBodyWithMaster(key, targetNote.cipher);
              if (body === null) {
                setUnlockErr('That passphrase does not unlock this note.');
                setUnlockOpen(true);
                setPendingIntent('view');
                return;
              }
              setDecrypted({
                noteId: targetNote.id,
                body,
                bodyFormat: targetNote.bodyFormat,
                bodyPlainText: targetNote.bodyPlainText,
              });
              // Heal attachment bookkeeping for orphan GC. Legacy locked notes
              // (and notes synced from older peers) may be missing an
              // attachmentRefs array, which the conservative GC treats as
              // "opaque" and refuses to prune around. Now that we have the
              // plaintext, derive the accurate refs and persist them — metadata
              // only (cipher/body untouched, updatedAt preserved) — so GC can
              // run again without risking a locked note's images.
              const healed = attachmentRefsFromAnyBody(body, targetNote.bodyFormat);
              const current = Array.isArray(targetNote.attachmentRefs)
                ? targetNote.attachmentRefs
                : null;
              const unchanged =
                current !== null &&
                current.length === healed.length &&
                healed.every((id) => current.includes(id));
              if (!unchanged) {
                replaceNote({ ...targetNote, attachmentRefs: healed });
              }
            } finally {
              setBusy(false);
            }
          }
          return;
        }
        case 'lock': {
          if (!targetNote) return;
          setBusy(true);
          try {
            const pending = getLatestBodyFields?.();
            const bodyToLock =
              pending?.noteId === targetNote.id
                ? pending.body
                : targetNote.locked
                  ? decrypted?.noteId === targetNote.id
                    ? decrypted.body
                    : targetNote.body
                  : targetNote.body;
            const bodyFormat =
              pending?.noteId === targetNote.id
                ? (pending.bodyFormat ?? targetNote.bodyFormat)
                : targetNote.bodyFormat ?? decrypted?.bodyFormat;
            const attachmentRefs = attachmentRefsFromAnyBody(bodyToLock, bodyFormat);
            let cipher: Note['cipher'];
            try {
              cipher = await encryptBodyWithMaster(key, bodyToLock);
            } catch (err) {
              // Encryption failed: leave the note UNLOCKED with its plaintext
              // intact (decrypted state + session key untouched) so nothing is
              // lost, and tell the user the lock did not take instead of failing
              // silently (the button would otherwise appear to do nothing).
              console.error('[cadence] locked-note encrypt failed during lock', err);
              onEncryptError?.(
                'Could not lock this note — encryption failed. Your note is still unlocked and unchanged; try again.',
              );
              return;
            }
            const lockedBodySignature = canonicalDocSignature(bodyToLock, bodyFormat);
            // Merge onto the live note (preserve concurrent title/pin/archive).
            update((d) =>
              patchNoteLockState(d, targetNote.id, {
                cipher,
                bodyFormat,
                attachmentRefs,
                lockedBodySignature,
              }),
            );
            const nextNote: Note = {
              ...targetNote,
              body: '',
              locked: true,
              cipher,
              bodyFormat,
              bodyPlainText: undefined,
              attachmentRefs,
              lockedBodySignature,
            };
            captureRevision?.(targetNote, nextNote, 'lock', { force: true });
            setDecrypted(null);
            unlock.clear();
          } finally {
            setBusy(false);
          }
          return;
        }
        case 'unlock-selected': {
          if (!targetNote || !targetNote.cipher) return;
          setBusy(true);
          try {
            const body = await decryptBodyWithMaster(key, targetNote.cipher);
            if (body === null) {
              setUnlockErr('That passphrase does not unlock this note.');
              setUnlockOpen(true);
              setPendingIntent('unlock-selected');
              return;
            }
            // Rebuild the denormalised plaintext now that we hold the cleartext,
            // so search/AI index this note without waiting for the next edit.
            const { bodyPlainText } = backfillBodyPlainText({
              body,
              bodyFormat: targetNote.bodyFormat,
            });
            replaceNote({
              ...targetNote,
              body,
              locked: false,
              cipher: undefined,
              bodyFormat: targetNote.bodyFormat,
              bodyPlainText,
              attachmentRefs: undefined,
              lockedBodySignature: undefined,
            });
            setDecrypted({
              noteId: targetNote.id,
              body,
              bodyFormat: targetNote.bodyFormat,
              bodyPlainText,
            });
          } finally {
            setBusy(false);
          }
          return;
        }
        case 'disable-locking': {
          setBusy(true);
          setDisableErr(null);
          try {
            const lockedNotes = data.notes.filter((n) => n.locked && n.cipher);
            const decryptedPairs: { id: string; body: string; bodyPlainText?: string }[] = [];
            for (const n of lockedNotes) {
              const body = await decryptBodyWithMaster(key, n.cipher!);
              if (body === null) {
                setDisableErr(
                  `Could not decrypt "${n.title || PLACEHOLDER_TITLE}" with the current passphrase. ` +
                    `If this is a leftover from an earlier broken attempt, delete that note (the Delete button works even when locked) ` +
                    `and try "Remove lock" again.`,
                );
                return;
              }
              const { bodyPlainText } = backfillBodyPlainText({ body, bodyFormat: n.bodyFormat });
              decryptedPairs.push({ id: n.id, body, bodyPlainText });
            }
            update((d) => {
              const lookup = new Map(decryptedPairs.map((p) => [p.id, p]));
              const now = new Date().toISOString();
              const nextNotes = d.notes.map((n) => {
                const restored = lookup.get(n.id);
                return restored
                  ? {
                      ...n,
                      body: restored.body,
                      bodyPlainText: restored.bodyPlainText,
                      locked: false,
                      cipher: undefined,
                      attachmentRefs: undefined,
                      lockedBodySignature: undefined,
                      updatedAt: now,
                    }
                  : n;
              });
              const { notesLock: _drop, ...rest } = d;
              return { ...(rest as typeof d), notes: nextNotes };
            });
            setNotesLock(undefined);
            unlock.clear();
            setConfirmDisableLock(false);
          } finally {
            setBusy(false);
          }
        }
      }
    }),
    [data.notes, decrypted, replaceNote, setNotesLock, unlock, update, setDecrypted, getLatestBodyFields, captureRevision],
  );

  const requestAction = useCallback(
    (intent: PendingIntent) => {
      const run = async () => {
        if (intent === 'lock') {
          try {
            await prepareForRemoteApply();
          } catch {
            /* best effort */
          }
        }
        if (intent === 'view') {
          unlock.clear();
        }
        const key = intent === 'view' ? null : unlock.read();
        if (key) {
          await performAction(intent, key, selected);
          return;
        }
        if (!data.notesLock) {
          setSetupErr(null);
          setSetupPw1('');
          setSetupPw2('');
          setPendingIntent(intent);
          setSetupOpen(true);
          return;
        }
        setUnlockErr(null);
        setUnlockPw('');
        setPendingIntent(intent);
        setUnlockOpen(true);
      };
      void run();
    },
    [unlock, performAction, selected, data.notesLock],
  );

  const confirmDelete = () => {
    if (!confirmRemoveId) return;
    const note = data.notes.find((n) => n.id === confirmRemoveId);
    if (note?.locked) {
      setConfirmRemoveId(null);
      return;
    }
    const id = confirmRemoveId;
    setConfirmRemoveId(null);
    void (async () => {
      // Commit any in-flight edits (editor debounce buffer + a locked note still
      // encrypting) BEFORE we mutate the workspace, so deleting one note can't
      // race away another note's unsaved keystrokes.
      try {
        await runBeforeFlushHooks();
      } catch {
        /* best effort — never block a delete on a flush hook */
      }
      void purgeNoteRevisionHistory(id);
      removeNote(id);
    })();
  };

  const submitSetup = () => trackUserOperation(async () => {
    setSetupErr(null);
    const a = setupPw1;
    const b = setupPw2;
    if (a.length < MIN_NOTES_PASSPHRASE_LENGTH) {
      setSetupErr(`Choose a passphrase of at least ${MIN_NOTES_PASSPHRASE_LENGTH} characters.`);
      return;
    }
    if (a !== b) {
      setSetupErr('Passphrases do not match.');
      return;
    }
    const wantsRecovery = setupEnableRecovery;
    const accountPw = setupAccountPw;
    if (wantsRecovery && !accountPw) {
      setSetupErr('Enter your account password (or untick "Enable recovery").');
      return;
    }
    setBusy(true);
    try {
      let recovery: NotesLock['recovery'] | undefined;
      if (wantsRecovery) {
        const v = await account.verifyPassword(accountPw);
        if (!v.ok) {
          setSetupErr(v.error ?? 'Could not verify account password.');
          return;
        }
        recovery = await wrapPassphraseForRecovery(a, accountPw, account.user?.id);
      }
      const { lock, masterKey } = await createNotesLock(a);
      const fullLock: NotesLock = recovery ? { ...lock, recovery } : lock;
      setNotesLock(fullLock);
      unlock.remember(masterKey);
      setSetupOpen(false);
      setSetupPw1('');
      setSetupPw2('');
      setSetupAccountPw('');
      const intent = pendingIntent;
      setPendingIntent(null);
      if (intent) await performAction(intent, masterKey, selected);
    } catch (e) {
      setSetupErr(e instanceof Error ? e.message : 'Could not set passphrase.');
    } finally {
      setBusy(false);
    }
  });

  const submitRecover = () => trackUserOperation(async () => {
    setRecoverErr(null);
    if (!data.notesLock?.recovery) {
      setRecoverErr('There is no recovery envelope on this workspace.');
      return;
    }
    const accountPw = recoverPw;
    if (!accountPw) return;
    setBusy(true);
    try {
      const passphrase = await unwrapPassphraseFromRecovery(data.notesLock.recovery, accountPw);
      if (!passphrase) {
        setRecoverErr(
          'That account password does not open this recovery. If these notes came from a backup of another account, enter that account\u2019s password; otherwise the recovery may be corrupt.',
        );
        return;
      }
      const key = await unlockMaster(passphrase, data.notesLock);
      if (!key) {
        setRecoverErr('Recovery envelope decrypted but the passphrase did not unlock the notes.');
        return;
      }
      unlock.remember(key);
      setRecoverOpen(false);
      setRecoverPw('');
      setUnlockOpen(false);
      setUnlockPw('');
      // The recovery was made for another account (a restored backup): offer to tie it to this account now,
      // with the Notes passphrase we just recovered filled in, so the user only types the current account password.
      const renewal = account.user ? notesRecoveryRenewalStep(data.notesLock, account.user.id) : 'none';
      if (account.user && renewal !== 'none') {
        // An envelope that does not say whose it is may be this account's own (made before the account was
        // recorded): if the password that opened it is this account's, stamp it quietly. One that says it is
        // another account's is never tested against this account (that would count as a wrong guess here);
        // either way, when it is not this account's, offer to tie it to this one with the passphrase filled in.
        const own = renewal === 'check-own' ? await account.verifyPassword(accountPw) : { ok: false as const };
        if (own.ok) {
          const recovery = await wrapPassphraseForRecovery(passphrase, accountPw, account.user.id);
          setNotesLock({ ...data.notesLock, recovery });
        } else {
          setAddRecoveryNotesPw(passphrase);
          setAddRecoveryAccountPw('');
          setAddRecoveryErr(null);
          setAddRecoveryOpen(true);
        }
      }
      const intent = pendingIntent;
      setPendingIntent(null);
      if (intent === 'disable-locking') {
        setConfirmDisableLock(true);
        return;
      }
      if (intent) await performAction(intent, key, selected);
    } finally {
      setBusy(false);
    }
  });

  const submitAddRecovery = () => trackUserOperation(async () => {
    setAddRecoveryErr(null);
    if (!data.notesLock) {
      setAddRecoveryErr('There is no Notes passphrase to recover.');
      return;
    }
    const notesPw = addRecoveryNotesPw;
    const accountPw = addRecoveryAccountPw;
    if (!notesPw || !accountPw) return;
    setBusy(true);
    try {
      const key = await unlockMaster(notesPw, data.notesLock);
      if (!key) {
        setAddRecoveryErr('That is not the current Notes passphrase.');
        return;
      }
      const v = await account.verifyPassword(accountPw);
      if (!v.ok) {
        setAddRecoveryErr(v.error ?? 'Incorrect account password.');
        return;
      }
      const recovery = await wrapPassphraseForRecovery(notesPw, accountPw, account.user?.id);
      setNotesLock({ ...data.notesLock, recovery });
      unlock.remember(key);
      setAddRecoveryOpen(false);
      setAddRecoveryNotesPw('');
      setAddRecoveryAccountPw('');
    } finally {
      setBusy(false);
    }
  });

  const forceReset = useCallback(() => {
    update((d) => {
      const nextNotes = d.notes.filter((n) => !n.locked);
      const { notesLock: _drop, ...rest } = d;
      return { ...(rest as typeof d), notes: nextNotes };
    });
    setNotesLock(undefined);
    unlock.clear();
    setForceResetOpen(false);
    setForceResetInput('');
    setUnlockOpen(false);
    setConfirmDisableLock(false);
    setPendingIntent(null);
    setUnlockErr(null);
    setUnlockPw('');
  }, [update, setNotesLock, unlock]);

  const submitUnlock = () => trackUserOperation(async () => {
    setUnlockErr(null);
    const pw = unlockPw;
    if (!pw) return;
    if (!data.notesLock) return;
    setBusy(true);
    try {
      const key = await unlockMaster(pw, data.notesLock);
      if (!key) {
        setUnlockErr('That passphrase is not correct.');
        return;
      }
      unlock.remember(key);
      setUnlockOpen(false);
      setUnlockPw('');
      const intent = pendingIntent;
      setPendingIntent(null);
      if (intent === 'disable-locking') {
        setConfirmDisableLock(true);
        return;
      }
      if (intent) await performAction(intent, key, selected);
    } finally {
      setBusy(false);
    }
  });

  const openDisableLocking = () => {
    setDisableErr(null);
    setUnlockErr(null);
    setUnlockPw('');
    if (unlock.read()) {
      setConfirmDisableLock(true);
      return;
    }
    setPendingIntent('disable-locking');
    setUnlockOpen(true);
  };

  const openAddRecovery = () => {
    setAddRecoveryErr(null);
    setAddRecoveryNotesPw('');
    setAddRecoveryAccountPw('');
    setAddRecoveryOpen(true);
  };

  const confirmDisableLockAction = () => {
    const key = unlock.read();
    if (!key) {
      setUnlockErr(null);
      setUnlockPw('');
      setPendingIntent('disable-locking');
      setConfirmDisableLock(false);
      setUnlockOpen(true);
      return;
    }
    void performAction('disable-locking', key, null);
  };

  return {
    busy,
    hasLock: !!data.notesLock,
    hasRecovery: !!data.notesLock?.recovery,
    setupOpen,
    setSetupOpen,
    unlockOpen,
    setUnlockOpen,
    pendingIntent,
    setPendingIntent,
    confirmRemoveId,
    setConfirmRemoveId,
    confirmDisableLock,
    setConfirmDisableLock,
    setupPw1,
    setSetupPw1,
    setupPw2,
    setSetupPw2,
    setupEnableRecovery,
    setSetupEnableRecovery,
    setupAccountPw,
    setSetupAccountPw,
    unlockPw,
    setUnlockPw,
    setupErr,
    setSetupErr,
    unlockErr,
    setUnlockErr,
    disableErr,
    setDisableErr,
    forceResetOpen,
    setForceResetOpen,
    forceResetInput,
    setForceResetInput,
    recoverOpen,
    setRecoverOpen,
    recoverPw,
    setRecoverPw,
    recoverErr,
    setRecoverErr,
    addRecoveryOpen,
    setAddRecoveryOpen,
    addRecoveryNotesPw,
    setAddRecoveryNotesPw,
    addRecoveryAccountPw,
    setAddRecoveryAccountPw,
    addRecoveryErr,
    setAddRecoveryErr,
    requestAction,
    performAction,
    confirmDelete,
    submitSetup,
    submitRecover,
    submitAddRecovery,
    forceReset,
    submitUnlock,
    openDisableLocking,
    openAddRecovery,
    confirmDisableLockAction,
    FORCE_RESET_PHRASE,
  };
}
