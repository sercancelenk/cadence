import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { registerSignOutGuard } from '../../providers/AccountContext';
import {
  acknowledgeExternalFileQuitCheck,
  answerExternalFileQuitCheck,
  onExternalFileQuitCancelled,
  onExternalFileQuitCheck,
  reportExternalFilesDirty,
} from './externalFileBridge';
import {
  discardFileSessions,
  dirtyFileSessions,
  dirtyFileSessionsOf,
  endFileSessionsOf,
  saveFileSessionAfterRunning,
  setGuardQuestionOpen,
  subscribeFileSessions,
  type FileSession,
} from './fileSessions';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';

type Pending = { requestId: string; reason: 'quit' | 'close'; locked: boolean };
type SignOutPending = { accountId: string; resolve: (proceed: boolean) => void };

/**
 * Main asks before quit / closing the window whether files opened in File mode have unsaved text.
 * Mounted once at the app root (outside the lock gate and the signed-in shell), so the question is
 * answered on the lock screen too. The dialog names no file, only how many. While Cadence is locked main
 * refuses saves, so the dialog offers Don't save / Cancel and says to unlock first.
 *
 * Every check gets exactly one answer: proceed only after a successful save of every file or the
 * user's "Don't save"; Cancel, Escape or a failed save keep the app open and the text as it is. A check
 * main stopped waiting for (`quit-cancelled`) closes the dialog without an answer and without changes.
 *
 * Sign-out asks the same question for the signed-in account's files (registerSignOutGuard): Save / Don't
 * save / Cancel; Cancel keeps the session. Only that account's files are counted, saved or dropped. When
 * sign-out goes ahead, every session of that account ends and main forgets its files.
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

  const finish = useCallback((proceed: boolean) => {
    const current = pendingRef.current;
    if (!current) return;
    pendingRef.current = null;
    setPending(null);
    setError(null);
    setBusy(false);
    answerExternalFileQuitCheck(current.requestId, proceed);
  }, []);

  /** `discard`: the user chose "Don't save", so unsaved text of that account ends too. */
  const finishSignOut = useCallback((proceed: boolean, discard = false) => {
    const current = signOutRef.current;
    if (!current) return;
    signOutRef.current = null;
    setSignOut(null);
    setError(null);
    setBusy(false);
    if (proceed) endFileSessionsOf(current.accountId, { discard });
    current.resolve(proceed);
  }, []);

  // One dialog at a time: FileModeHost's leave question steps aside while this one is on screen (both listen
  // for Escape and trap Tab). Layout effect, so they are never painted together.
  const questionOpen = pending !== null || signOut !== null;
  useLayoutEffect(() => {
    setGuardQuestionOpen(questionOpen);
  }, [questionOpen]);
  useLayoutEffect(() => () => setGuardQuestionOpen(false), []);

  // Main asks before quit / close only while this says yes (yes/no only, never what or which file).
  useEffect(() => {
    let last: boolean | null = null;
    const report = () => {
      const dirty = dirtyFileSessions().length > 0;
      if (dirty === last) return;
      last = dirty;
      reportExternalFilesDirty(dirty);
    };
    report();
    return subscribeFileSessions(report);
  }, []);

  // A reload (View › Reload, ⌘R) or any unload main did not ask about would drop the text: hold it, as
  // Profile and Sketch do for their drafts. Read live, so a "Don't save" or a save just before main closes
  // the window never blocks that close.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyFileSessions().length === 0) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    const off = onExternalFileQuitCheck((request) => {
      if (dirtyFileSessions().length === 0) {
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
        if (dirtyFileSessionsOf(accountId).length === 0) {
          endFileSessionsOf(accountId);
          return Promise.resolve(true);
        }
        // A quit question is on screen: that one is answered first; this sign-out does not go ahead.
        if (pendingRef.current) return Promise.resolve(false);
        return new Promise<boolean>((resolve) => {
          signOutRef.current?.resolve(false);
          const next = { accountId, resolve };
          signOutRef.current = next;
          setError(null);
          setBusy(false);
          setSignOut(next);
        });
      }),
    [],
  );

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

  const onSave = useCallback(async () => {
    setBusy(true);
    setError(null);
    const failed = await saveAll(dirtyFileSessions);
    if (!pendingRef.current) return;
    if (failed === null) {
      finish(true);
      return;
    }
    setBusy(false);
    setError(failed);
  }, [finish, saveAll]);

  const onDiscard = useCallback(() => {
    discardFileSessions(dirtyFileSessions().map((s) => s.id));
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
      finishSignOut(true);
      return;
    }
    setBusy(false);
    setError(failed);
  }, [finishSignOut, saveAll]);

  const onSignOutDiscard = useCallback(() => {
    if (!signOutRef.current) return;
    finishSignOut(true, true);
  }, [finishSignOut]);

  const what = (count: number) => (count === 1 ? 'A file opened from Finder has' : `${count} files opened from Finder have`);

  if (pending) {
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
