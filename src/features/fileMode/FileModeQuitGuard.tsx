import { useCallback, useEffect, useRef, useState } from 'react';
import { answerExternalFileQuitCheck, onExternalFileQuitCheck, reportExternalFilesDirty } from './externalFileBridge';
import { discardFileSessions, dirtyFileSessions, saveFileSession, subscribeFileSessions } from './fileSessions';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';

type Pending = { requestId: string; reason: 'quit' | 'close' };

/**
 * Main asks before quit / closing the window whether files opened in File mode have unsaved text.
 * Mounted once at the app root (outside the lock gate and the signed-in shell), so the question is
 * answered on the lock screen too. While locked the dialog names no file, only how many.
 *
 * Every check gets exactly one answer: proceed only after a successful save of every file or the
 * user's "Don't save"; Cancel, Escape or a failed save keep the app open and the text as it is.
 */
export function FileModeQuitGuard() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;

  const finish = useCallback((proceed: boolean) => {
    const current = pendingRef.current;
    if (!current) return;
    pendingRef.current = null;
    setPending(null);
    setError(null);
    setBusy(false);
    answerExternalFileQuitCheck(current.requestId, proceed);
  }, []);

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
      const next: Pending = { requestId: request.requestId, reason: request.reason === 'close' ? 'close' : 'quit' };
      pendingRef.current = next;
      setError(null);
      setBusy(false);
      setPending(next);
    });
    return off;
  }, []);

  // Unmounting (sign-out tears the tree down) must not leave main waiting.
  useEffect(() => () => {
    const current = pendingRef.current;
    if (current) answerExternalFileQuitCheck(current.requestId, false);
  }, []);

  const onSave = useCallback(async () => {
    setBusy(true);
    setError(null);
    let conflict = false;
    for (const s of dirtyFileSessions()) {
      if ((await saveFileSession(s.id)) === 'conflict') conflict = true;
    }
    if (!pendingRef.current) return;
    if (dirtyFileSessions().length === 0) {
      finish(true);
      return;
    }
    setBusy(false);
    setError(
      conflict
        ? 'A file changed on disk, so it was not saved. Choose Cancel to compare it, or Don’t save.'
        : 'Some changes could not be saved. Your text is still in Cadence.',
    );
  }, [finish]);

  const onDiscard = useCallback(() => {
    discardFileSessions(dirtyFileSessions().map((s) => s.id));
    finish(true);
  }, [finish]);

  if (!pending) return null;
  const count = dirtyFileSessions().length;
  const what = count === 1 ? 'A file opened from Finder has' : `${count} files opened from Finder have`;
  return (
    <UnsavedChangesDialog
      title={pending.reason === 'close' ? 'Save changes before closing?' : 'Save changes before quitting?'}
      description={`${what} unsaved changes. If you don’t save, your changes are lost.`}
      canSave
      busy={busy}
      error={error}
      onSave={() => void onSave()}
      onDiscard={onDiscard}
      onCancel={() => finish(false)}
    />
  );
}
