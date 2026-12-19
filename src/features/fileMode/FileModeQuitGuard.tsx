import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { registerSignOutAbortedListener, registerSignOutGuard, type SignOutAnswer } from '../../providers/AccountContext';
import {
  acknowledgeExternalFileQuitCheck,
  answerExternalFileQuitCheck,
  onExternalFileQuitCancelled,
  onExternalFileQuitCheck,
  reportExternalFilesDirty,
} from './externalFileBridge';
import {
  clearSignOutHold,
  discardFileSessions,
  dirtyFileSessions,
  dirtyFileSessionsOf,
  dropUnsavedText,
  endFileSession,
  endFileSessionsOf,
  fileSessionsNeedingAnswer,
  fileSessionsNeedingAnswerOf,
  holdForSignOut,
  saveFileSessionAfterRunning,
  sessionTextsOf,
  setGuardQuestionOpen,
  subscribeFileSessions,
  type FileSession,
} from './fileSessions';
import { RecoveredCopyDialog } from './RecoveredCopyDialog';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';

/** First unsaved text (Save / Don't save / Cancel), then text kept by "Load the disk version" (delete / Cancel). */
type Step = 'unsaved' | 'recovered';
type Pending = { requestId: string; reason: 'quit' | 'close'; locked: boolean; step: Step };
type SignOutPending = { accountId: string; resolve: (answer: SignOutAnswer) => void; step: Step };

/**
 * Main asks before quit / closing the window whether files opened in File mode hold something that would be
 * lost: unsaved text, or the text "Load the disk version" kept in Backups (main deletes it when the file
 * closes). Mounted once at the app root (outside the lock gate and the signed-in shell), so the question is
 * answered on the lock screen too. The dialogs name no file, only how many. While Cadence is locked main
 * refuses saves, so the first dialog offers Don't save / Cancel and says to unlock first.
 *
 * Every check gets exactly one answer: proceed only after every file was saved or let go by the user
 * ("Don't save", then "Delete it…" for kept text). Cancel, Escape or a failed save keep the app open and
 * everything as it is. "Don't save" never deletes kept text: its own question follows. A check main stopped
 * waiting for (`quit-cancelled`) closes the dialog without an answer and without changes.
 *
 * Sign-out asks the same for the signed-in account's files (registerSignOutGuard); Cancel keeps the session.
 * Only that account's files are counted, saved or dropped. "Save" saves at once; everything let go ("Don't
 * save", "Delete it and sign out") is dropped only once the account is signed out: a sign-out that fails
 * after the answer leaves the files, their text and the kept copies as they were.
 */
export function FileModeQuitGuard() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [signOut, setSignOut] = useState<SignOutPending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;
  const signOutRef = useRef<SignOutPending | null>(null);
  signOutRef.current = signOut;

  // One dialog at a time: FileModeHost's leave question steps aside while this one is on screen (both listen
  // for Escape and trap Tab). Layout effect, so they are never painted together.
  const questionOpen = pending !== null || signOut !== null;
  useLayoutEffect(() => {
    setGuardQuestionOpen(questionOpen);
  }, [questionOpen]);
  useLayoutEffect(() => () => setGuardQuestionOpen(false), []);

  const finish = useCallback((proceed: boolean) => {
    const current = pendingRef.current;
    if (!current) return;
    pendingRef.current = null;
    setPending(null);
    setError(null);
    setBusy(false);
    answerExternalFileQuitCheck(current.requestId, proceed);
  }, []);

  /**
   * Yes: what the user answered for (each session's text now) ends, with the account's other files, only
   * once the sign-out happened.
   */
  const finishSignOut = useCallback((proceed: boolean) => {
    const current = signOutRef.current;
    if (!current) return;
    signOutRef.current = null;
    setSignOut(null);
    setError(null);
    setBusy(false);
    if (!proceed) {
      current.resolve(false);
      return;
    }
    const { accountId } = current;
    const letGo = sessionTextsOf(accountId);
    holdForSignOut();
    current.resolve({ onSignedOut: () => endFileSessionsOf(accountId, { letGo }) });
  }, []);

  /** After the unsaved step: the kept-text question when there is any, else go ahead. */
  const quitNext = useCallback(() => {
    const current = pendingRef.current;
    if (!current) return;
    if (fileSessionsNeedingAnswer().length === 0) {
      finish(true);
      return;
    }
    const next: Pending = { ...current, step: 'recovered' };
    pendingRef.current = next;
    setBusy(false);
    setError(null);
    setPending(next);
  }, [finish]);

  const signOutNext = useCallback(() => {
    const current = signOutRef.current;
    if (!current) return;
    // The unsaved text is saved or let go by now (dropped only after the sign-out): kept copies are left.
    if (!fileSessionsNeedingAnswerOf(current.accountId).some((s) => s.recoveredBackupId !== null)) {
      finishSignOut(true);
      return;
    }
    const next: SignOutPending = { ...current, step: 'recovered' };
    signOutRef.current = next;
    setBusy(false);
    setError(null);
    setSignOut(next);
  }, [finishSignOut]);

  // Main asks before quit / close only while this says yes (yes/no only, never what or which file).
  useEffect(() => {
    let last: boolean | null = null;
    const report = () => {
      const needed = fileSessionsNeedingAnswer().length > 0;
      if (needed === last) return;
      last = needed;
      reportExternalFilesDirty(needed);
    };
    report();
    return subscribeFileSessions(report);
  }, []);

  // A reload (View › Reload, ⌘R) or any unload main did not ask about would drop the text: hold it, as
  // Profile and Sketch do for their drafts. Read live, so a "Don't save" or a save just before main closes
  // the window never blocks that close.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (fileSessionsNeedingAnswer().length === 0) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    const off = onExternalFileQuitCheck((request) => {
      if (fileSessionsNeedingAnswer().length === 0) {
        answerExternalFileQuitCheck(request.requestId, true);
        return;
      }
      // A newer check replaces an older one still on screen; the older one is answered "stay".
      const previous = pendingRef.current;
      if (previous) answerExternalFileQuitCheck(previous.requestId, false);
      // One question at a time: a sign-out still asking gives way and stays signed in.
      if (signOutRef.current) finishSignOut(false);
      const next: Pending = {
        requestId: request.requestId,
        reason: request.reason === 'close' ? 'close' : 'quit',
        locked: request.locked === true,
        step: dirtyFileSessions().length > 0 ? 'unsaved' : 'recovered',
      };
      pendingRef.current = next;
      setError(null);
      setBusy(false);
      setPending(next);
    });
    return off;
  }, [finishSignOut]);

  // The question is on screen: main stops its "renderer does not answer" timer and waits for the user,
  // however long they take to decide.
  const shownRequestId = pending?.requestId ?? null;
  useEffect(() => {
    if (shownRequestId !== null) acknowledgeExternalFileQuitCheck(shownRequestId);
  }, [shownRequestId]);

  // Main gave up waiting (the question was not shown in time) and kept the app open: take the dialog
  // down, change nothing.
  useEffect(
    () =>
      onExternalFileQuitCancelled((requestId) => {
        if (pendingRef.current?.requestId !== requestId) return;
        pendingRef.current = null;
        setPending(null);
        setError(null);
        setBusy(false);
      }),
    [],
  );

  useEffect(
    () =>
      registerSignOutGuard((accountId) => {
        if (fileSessionsNeedingAnswerOf(accountId).length === 0) {
          holdForSignOut();
          return Promise.resolve({ onSignedOut: () => endFileSessionsOf(accountId) });
        }
        // A quit question is on screen: that one is answered first; this sign-out does not go ahead.
        if (pendingRef.current) return Promise.resolve(false);
        return new Promise<SignOutAnswer>((resolve) => {
          signOutRef.current?.resolve(false);
          const next: SignOutPending = {
            accountId,
            resolve,
            step: dirtyFileSessionsOf(accountId).length > 0 ? 'unsaved' : 'recovered',
          };
          signOutRef.current = next;
          setError(null);
          setBusy(false);
          setSignOut(next);
        });
      }),
    [],
  );

  // The sign-out did not happen after all: the hold set on yes lifts, file pages act normally again.
  useEffect(() => registerSignOutAbortedListener(clearSignOutHold), []);

  // Unmounting must not leave main, or a sign-out, waiting.
  useEffect(
    () => () => {
      const current = pendingRef.current;
      if (current) answerExternalFileQuitCheck(current.requestId, false);
      signOutRef.current?.resolve(false);
      signOutRef.current = null;
    },
    [],
  );

  /**
   * Saves every unsaved file `list` returns; the error text when any stays unsaved, else null. A save the
   * page started earlier is waited for, so its real result decides.
   */
  const saveAll = useCallback(async (list: () => FileSession[]) => {
    let conflict = false;
    for (const s of list()) {
      if ((await saveFileSessionAfterRunning(s.id)) === 'conflict') conflict = true;
    }
    if (list().length === 0) return null;
    return conflict
      ? 'A file changed on disk, so it was not saved. Choose Cancel to compare it, or Don’t save.'
      : 'Some changes could not be saved. Your text is still in Cadence.';
  }, []);

  /**
   * "Don't save": the unsaved text goes. Text kept by "Load the disk version" stays for the next question.
   * Every other session ends and main forgets a left file now, since Cancel at the next step may keep the
   * app open. Main keeps the file on screen (ending skips the shown file), so its page reads it again.
   */
  const dropTexts = useCallback((list: FileSession[]) => {
    for (const s of list) {
      if (s.recoveredBackupId !== null) dropUnsavedText([s.id]);
      else endFileSession(s.id, { discard: true });
    }
  }, []);

  const onSave = useCallback(async () => {
    setBusy(true);
    setError(null);
    const failed = await saveAll(dirtyFileSessions);
    if (!pendingRef.current) return;
    if (failed === null) {
      quitNext();
      return;
    }
    setBusy(false);
    setError(failed);
  }, [quitNext, saveAll]);

  const onDiscard = useCallback(() => {
    dropTexts(dirtyFileSessions());
    quitNext();
  }, [dropTexts, quitNext]);

  const onDeleteKept = useCallback(() => {
    // Quit / close goes ahead: main deletes the kept copies with everything else.
    discardFileSessions(fileSessionsNeedingAnswer().map((s) => s.id));
    finish(true);
  }, [finish]);

  const onSignOutSave = useCallback(async () => {
    const current = signOutRef.current;
    if (!current) return;
    setBusy(true);
    setError(null);
    const failed = await saveAll(() => dirtyFileSessionsOf(current.accountId));
    if (signOutRef.current !== current) return;
    if (failed === null) {
      signOutNext();
      return;
    }
    setBusy(false);
    setError(failed);
  }, [saveAll, signOutNext]);

  const onSignOutDiscard = useCallback(() => {
    const current = signOutRef.current;
    if (!current) return;
    // Nothing is dropped yet: that waits until the account is signed out (finishSignOut).
    signOutNext();
  }, [signOutNext]);

  const what = (count: number) => (count === 1 ? 'A file opened from Finder has' : `${count} files opened from Finder have`);
  const kept = (count: number) =>
    count === 1
      ? 'The text you had before loading the disk version of a file opened from Finder is in Backups.'
      : `The text you had before loading the disk version of ${count} files opened from Finder is in Backups.`;

  if (pending) {
    if (pending.step === 'recovered') {
      const count = fileSessionsNeedingAnswer().length;
      return (
        <RecoveredCopyDialog
          title={pending.reason === 'close' ? 'Delete your earlier text before closing?' : 'Delete your earlier text before quitting?'}
          description={`${kept(count)} It will be deleted when ${pending.reason === 'close' ? 'the window closes' : 'Cadence quits'}. Choose Cancel to keep it and open Backups first.`}
          deleteLabel={pending.reason === 'close' ? 'Delete it and close' : 'Delete it and quit'}
          onDelete={onDeleteKept}
          onCancel={() => finish(false)}
        />
      );
    }
    const count = dirtyFileSessions().length;
    return (
      <UnsavedChangesDialog
        title={pending.reason === 'close' ? 'Save changes before closing?' : 'Save changes before quitting?'}
        description={
          pending.locked
            ? `${what(count)} unsaved changes. Unlock Cadence to save your changes. If you don’t save, your changes are lost.`
            : `${what(count)} unsaved changes. If you don’t save, your changes are lost.`
        }
        canSave={!pending.locked}
        busy={busy}
        error={error}
        onSave={() => void onSave()}
        onDiscard={onDiscard}
        onCancel={() => finish(false)}
      />
    );
  }
  if (signOut) {
    if (signOut.step === 'recovered') {
      const count = fileSessionsNeedingAnswerOf(signOut.accountId).filter((s) => s.recoveredBackupId !== null).length;
      return (
        <RecoveredCopyDialog
          title="Delete your earlier text before signing out?"
          description={`${kept(count)} It will be deleted when you sign out. Choose Cancel to keep it and open Backups first.`}
          deleteLabel="Delete it and sign out"
          onDelete={() => finishSignOut(true)}
          onCancel={() => finishSignOut(false)}
        />
      );
    }
    const count = dirtyFileSessionsOf(signOut.accountId).length;
    return (
      <UnsavedChangesDialog
        title="Save changes before signing out?"
        description={`${what(count)} unsaved changes. If you don’t save, your changes are lost.`}
        canSave
        busy={busy}
        error={error}
        onSave={() => void onSignOutSave()}
        onDiscard={onSignOutDiscard}
        onCancel={() => finishSignOut(false)}
      />
    );
  }
  return null;
}
