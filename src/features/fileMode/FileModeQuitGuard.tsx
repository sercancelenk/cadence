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
  dropUnsavedText,
  endFileSession,
  endFileSessionsOf,
  fileWorkRunningOf,
  fileWorkSettledOf,
  fileSessionsNeedingAnswer,
  fileSessionsNeedingAnswerOf,
  holdForSignOut,
  isAnsweredSession,
  isSessionDirty,
  saveFileSessionAfterRunning,
  setGuardQuestionOpen,
  signOutInProgress,
  subscribeFileSessions,
  answeredSessionsOf,
  type AnsweredSession,
  type FileSession,
  type SignOutAnswerSnapshot,
} from './fileSessions';
import { RecoveredCopyDialog } from './RecoveredCopyDialog';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { t, tn } from '../../lib/i18n';

/** First unsaved text (Save / Don't save / Cancel), then text kept by "Load the disk version" (delete / Cancel). */
type Step = 'unsaved' | 'recovered';
type Pending = { requestId: string; reason: 'quit' | 'close'; locked: boolean; step: Step };
/**
 * One sign-out question: about exactly the sessions in `asked` (those not answered yet when it was asked).
 * `resolve` gets what the user let go (null: Cancel).
 */
type SignOutPending = {
  accountId: string;
  asked: ReadonlySet<string>;
  resolve: (answered: SignOutAnswerSnapshot | null) => void;
  step: Step;
};

/** The sessions a sign-out question lists that still need an answer (unsaved text or a kept copy). */
function askedOf(p: SignOutPending): FileSession[] {
  return fileSessionsNeedingAnswerOf(p.accountId).filter((s) => p.asked.has(s.id));
}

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
 * after the answer leaves the files, their text and the kept copies as they were. The sign-out says yes only
 * when none of the account's files is being read, saved or reloaded and nothing is left unanswered; work
 * still running is waited for first, and what it changed is asked about (`signOutAnswer`).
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
  /**
   * What the user let go when answering the sign-out now running (`answeredSessionsOf` then, the snapshot
   * `endFileSessionsOf` ends them by). Read only while the hold is on.
   */
  const answeredRef = useRef<{ accountId: string; letGo: SignOutAnswerSnapshot } | null>(null);

  /**
   * Quit / close during a sign-out: a session still exactly as the user answered for it there ("Don't save",
   * "Delete it and sign out": same text on the same saved base, `isAnsweredSession`) is answered. It is not
   * asked about or saved again, and does not hold up the quit; main deletes its backups at quit or close as for any file (externalFiles onQuit /
   * onMainRendererReset). Without the hold every session counts, as before.
   */
  const unanswered = useCallback((list: FileSession[]): FileSession[] => {
    const answered = answeredRef.current;
    if (!answered || !signOutInProgress()) return list;
    return list.filter((s) => !(s.accountId === answered.accountId && isAnsweredSession(s, answered.letGo)));
  }, []);
  const quitNeedingAnswer = useCallback(() => unanswered(fileSessionsNeedingAnswer()), [unanswered]);
  const quitDirty = useCallback(() => unanswered(dirtyFileSessions()), [unanswered]);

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
   * The question is answered. Yes: what it listed and still needs an answer is let go as it is now (text and
   * base), ended only once the sign-out happened. No (Cancel): nothing.
   */
  const finishSignOut = useCallback((proceed: boolean) => {
    const current = signOutRef.current;
    if (!current) return;
    signOutRef.current = null;
    setSignOut(null);
    setError(null);
    setBusy(false);
    current.resolve(proceed ? answeredSessionsOf(current.accountId, current.asked) : null);
  }, []);

  /** After the unsaved step: the kept-text question when there is any, else go ahead. */
  const quitNext = useCallback(() => {
    const current = pendingRef.current;
    if (!current) return;
    if (quitNeedingAnswer().length === 0) {
      finish(true);
      return;
    }
    const next: Pending = { ...current, step: 'recovered' };
    pendingRef.current = next;
    setBusy(false);
    setError(null);
    setPending(next);
  }, [finish, quitNeedingAnswer]);

  const signOutNext = useCallback(() => {
    const current = signOutRef.current;
    if (!current) return;
    // The unsaved text is saved or let go by now (dropped only after the sign-out): kept copies are left.
    if (!askedOf(current).some((s) => s.recoveredBackupId !== null)) {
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
      const needed = quitNeedingAnswer().length > 0;
      if (needed === last) return;
      last = needed;
      reportExternalFilesDirty(needed);
    };
    report();
    return subscribeFileSessions(report);
  }, [quitNeedingAnswer]);

  // A reload (View › Reload, ⌘R) or any unload main did not ask about would drop the text: hold it, as
  // Profile and Sketch do for their drafts. Read live, so a "Don't save" or a save just before main closes
  // the window never blocks that close.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (quitNeedingAnswer().length === 0) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [quitNeedingAnswer]);

  useEffect(() => {
    const off = onExternalFileQuitCheck((request) => {
      if (quitNeedingAnswer().length === 0) {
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
        step: quitDirty().length > 0 ? 'unsaved' : 'recovered',
      };
      pendingRef.current = next;
      setError(null);
      setBusy(false);
      setPending(next);
    });
    return off;
  }, [finishSignOut, quitDirty, quitNeedingAnswer]);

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

  /** Shows the sign-out question for `asked`; resolves with what the user let go, or null for Cancel. */
  const askSignOut = useCallback(
    (accountId: string, asked: ReadonlySet<string>) =>
      new Promise<SignOutAnswerSnapshot | null>((resolve) => {
        signOutRef.current?.resolve(null);
        const next: SignOutPending = { accountId, asked, resolve, step: 'unsaved' };
        next.step = askedOf(next).some(isSessionDirty) ? 'unsaved' : 'recovered';
        signOutRef.current = next;
        setError(null);
        setBusy(false);
        setSignOut(next);
      }),
    [],
  );

  /**
   * File mode's answer to a sign-out, the only way it says yes: (1) wait until none of the account's files is
   * being read, saved or reloaded; (2) with no await between that check and the hold, take what needs an
   * answer and was not answered in this sign-out (same text on the same base, `isAnsweredSession`): nothing
   * → hold and yes; (3) otherwise ask about exactly that; Cancel → no; any other answer → again from (1).
   * So when the hold starts nothing runs, and every session is either answered or clean.
   */
  const signOutAnswer = useCallback(
    async (accountId: string): Promise<SignOutAnswer> => {
      const answered = new Map<string, AnsweredSession>();
      for (;;) {
        await fileWorkSettledOf(accountId);
        // Work that started after the wait ended is waited for too; from here on, no await until the hold.
        if (fileWorkRunningOf(accountId)) continue;
        const open = fileSessionsNeedingAnswerOf(accountId).filter((s) => !isAnsweredSession(s, answered));
        if (open.length === 0) {
          // Before the hold: its change tells main (and the quit check) that this text is answered.
          answeredRef.current = answered.size > 0 ? { accountId, letGo: answered } : null;
          holdForSignOut();
          return { onSignedOut: () => endFileSessionsOf(accountId, { letGo: answered }) };
        }
        // A quit question is on screen: that one is answered first; this sign-out does not go ahead.
        if (pendingRef.current) return false;
        const reply = await askSignOut(accountId, new Set(open.map((s) => s.id)));
        if (reply === null) return false;
        for (const [id, a] of reply) answered.set(id, a);
      }
    },
    [askSignOut],
  );

  useEffect(() => registerSignOutGuard(signOutAnswer), [signOutAnswer]);

  // The sign-out did not happen after all: the hold set on yes lifts, file pages act normally again.
  useEffect(
    () =>
      registerSignOutAbortedListener(() => {
        answeredRef.current = null;
        clearSignOutHold();
      }),
    [],
  );

  // Unmounting must not leave main, or a sign-out, waiting.
  useEffect(
    () => () => {
      const current = pendingRef.current;
      if (current) answerExternalFileQuitCheck(current.requestId, false);
      signOutRef.current?.resolve(null);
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
      ? t('A file changed on disk, so it was not saved. Choose Cancel to compare it, or Don’t save.')
      : t('Some changes could not be saved. Your text is still in Cadence.');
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
    const failed = await saveAll(quitDirty);
    if (!pendingRef.current) return;
    if (failed === null) {
      quitNext();
      return;
    }
    setBusy(false);
    setError(failed);
  }, [quitDirty, quitNext, saveAll]);

  const onDiscard = useCallback(() => {
    dropTexts(quitDirty());
    quitNext();
  }, [dropTexts, quitDirty, quitNext]);

  const onDeleteKept = useCallback(() => {
    // Quit / close goes ahead: main deletes the kept copies with everything else.
    discardFileSessions(quitNeedingAnswer().map((s) => s.id));
    finish(true);
  }, [finish, quitNeedingAnswer]);

  const onSignOutSave = useCallback(async () => {
    const current = signOutRef.current;
    if (!current) return;
    setBusy(true);
    setError(null);
    const failed = await saveAll(() => askedOf(current).filter(isSessionDirty));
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

  const unsavedText = (count: number, locked: boolean) =>
    locked
      ? tn(
          count,
          'A file opened from Finder has unsaved changes. Unlock Cadence to save your changes. If you don’t save, your changes are lost.',
          '{n} files opened from Finder have unsaved changes. Unlock Cadence to save your changes. If you don’t save, your changes are lost.',
        )
      : tn(
          count,
          'A file opened from Finder has unsaved changes. If you don’t save, your changes are lost.',
          '{n} files opened from Finder have unsaved changes. If you don’t save, your changes are lost.',
        );
  const keptText = (count: number, when: 'close' | 'quit' | 'signOut') =>
    when === 'close'
      ? tn(
          count,
          'The text you had before loading the disk version of a file opened from Finder is in Backups. It will be deleted when the window closes. Choose Cancel to keep it and open Backups first.',
          'The text you had before loading the disk version of {n} files opened from Finder is in Backups. It will be deleted when the window closes. Choose Cancel to keep it and open Backups first.',
        )
      : when === 'quit'
        ? tn(
            count,
            'The text you had before loading the disk version of a file opened from Finder is in Backups. It will be deleted when Cadence quits. Choose Cancel to keep it and open Backups first.',
            'The text you had before loading the disk version of {n} files opened from Finder is in Backups. It will be deleted when Cadence quits. Choose Cancel to keep it and open Backups first.',
          )
        : tn(
            count,
            'The text you had before loading the disk version of a file opened from Finder is in Backups. It will be deleted when you sign out. Choose Cancel to keep it and open Backups first.',
            'The text you had before loading the disk version of {n} files opened from Finder is in Backups. It will be deleted when you sign out. Choose Cancel to keep it and open Backups first.',
          );

  if (pending) {
    if (pending.step === 'recovered') {
      const count = quitNeedingAnswer().length;
      return (
        <RecoveredCopyDialog
          title={
            pending.reason === 'close'
              ? t('Delete your earlier text before closing?')
              : t('Delete your earlier text before quitting?')
          }
          description={keptText(count, pending.reason === 'close' ? 'close' : 'quit')}
          deleteLabel={pending.reason === 'close' ? t('Delete it and close') : t('Delete it and quit')}
          onDelete={onDeleteKept}
          onCancel={() => finish(false)}
        />
      );
    }
    const count = quitDirty().length;
    return (
      <UnsavedChangesDialog
        title={pending.reason === 'close' ? t('Save changes before closing?') : t('Save changes before quitting?')}
        description={unsavedText(count, pending.locked)}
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
      const count = askedOf(signOut).filter((s) => s.recoveredBackupId !== null).length;
      return (
        <RecoveredCopyDialog
          title={t('Delete your earlier text before signing out?')}
          description={keptText(count, 'signOut')}
          deleteLabel={t('Delete it and sign out')}
          onDelete={() => finishSignOut(true)}
          onCancel={() => finishSignOut(false)}
        />
      );
    }
    const count = askedOf(signOut).filter(isSessionDirty).length;
    return (
      <UnsavedChangesDialog
        title={t('Save changes before signing out?')}
        description={unsavedText(count, false)}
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
