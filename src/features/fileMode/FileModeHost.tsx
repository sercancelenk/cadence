import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { logoutInProgress, useAccount } from '../../providers/AccountContext';
import { useToast } from '../../components/ui/Toast';
import { isExternalFileId, onExternalFileOpened } from './externalFileBridge';
import { fileErrorText } from './fileModeText';
import {
  addWaitingFile,
  clearSignOutHold,
  dropUnsavedText,
  endFileSession,
  fileSessionsNeedingAnswer,
  fileSessionsVersion,
  getFileSession,
  guardQuestionOpen,
  isFileEnded,
  isSessionDirty,
  leaveFileSession,
  markFileOpenedByMain,
  removeWaitingFile,
  requestOpenBackups,
  saveFileSessionAfterRunning,
  sessionNeedsAnswer,
  setFileSessionsAccount,
  setLastNonFilePath,
  setShownFileId,
  shownFileId,
  signOutInProgress,
  subscribeFileSessions,
  waitingFiles,
} from './fileSessions';
import { RecoveredCopyDialog } from './RecoveredCopyDialog';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { t } from '../../lib/i18n';

export function fileModePath(id: string): string {
  return `/file/${encodeURIComponent(id)}`;
}

/** The file a File mode URL shows, or null for any other page. */
export function fileIdFromPath(pathname: string): string | null {
  const match = /^\/file\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return isExternalFileId(id) ? id : null;
}

/**
 * Signed-in shell side of File mode (temporary by owner decision 2026-12-20: a file is open only while its
 * page shows).
 *
 * - Opens File mode when main hands over a file (Finder, Open File…). Files handed over together with it
 *   wait in a small "Also opened" list of links (kept in the store, so it survives the lock screen): only
 *   id and name, no text is read until one is shown.
 * - Leaving a file page in any way (Close, sidebar, shortcuts, links, back/forward, another file) ends that
 *   file's session. The navigation happens first; a session with unsaved text then gets Save / Don't save /
 *   Cancel over the new page. Cancel and a save that did not go through lead back to the file with the text;
 *   when the page left that way is another file, it goes (back) under "Also opened" and stays open in main.
 *   A session with unsaved text whose page is not showing exists only while that question is open. The
 *   question waits while the quit / sign-out question is on screen (one dialog at a time).
 * - Tells the session store which account is signed in, so only that account's files are shown.
 */
export function FileModeHost() {
  const { user } = useAccount();
  const accountId = user?.id ?? null;
  // Before any File mode page of this account mounts. Not cleared on unmount: the lock screen keeps the
  // account (its unsaved files are still asked about at quit); the next sign-in sets its own.
  useLayoutEffect(() => {
    if (accountId) setFileSessionsAccount(accountId);
  }, [accountId]);
  // The shell is back (sign-in, unlock): file pages handle ended files normally again. Not while a logout
  // still runs (a lock and unlock in the middle of it): the user answered for this text, and that logout
  // lifts the hold itself if it fails (`signOutAborted`), or the shell goes if it succeeds.
  useLayoutEffect(() => {
    if (!logoutInProgress()) clearSignOutHold();
  }, []);
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const live = useRef(navigate);
  live.current = navigate;
  const herePath = useRef(location.pathname);
  herePath.current = location.pathname;
  useSyncExternalStore(subscribeFileSessions, fileSessionsVersion);
  const [saving, setSaving] = useState(false);
  /** Names main gave with each hand-over, for a file parked again before its page read it. */
  const names = useRef(new Map<string, string>());

  useEffect(() => {
    // The preload hands over one batch in a single loop (electron/preload.cjs pullExternalFiles): the first
    // file of a batch opens, the rest wait in the list instead of each replacing the one before.
    let inBatch = false;
    return onExternalFileOpened((file) => {
      markFileOpenedByMain(file.id);
      if (file.name) names.current.set(file.id, file.name);
      if (inBatch) {
        addWaitingFile(file);
        return;
      }
      inBatch = true;
      setTimeout(() => {
        inBatch = false;
      }, 0);
      const target = fileModePath(file.id);
      // Already showing: a second history entry for the same file would make Close land on it again.
      if (herePath.current !== target) live.current(target);
    });
  }, []);

  const here = location.pathname;
  const hereFileId = fileIdFromPath(here);

  // Layout effect: the store knows which file shows before that page's own effects read it. The previous
  // one comes from the store, so a URL that changed while the lock screen had this unmounted still counts.
  useLayoutEffect(() => {
    const previous = shownFileId();
    setShownFileId(hereFileId);
    if (hereFileId !== null) removeWaitingFile(hereFileId);
    if (previous !== null && previous !== hereFileId) void leaveFileSession(previous);
  }, [hereFileId]);

  // Where a file page that turns out to be ended sends the user (FileModePage).
  const isFilePage = /^\/file\//.test(here);
  const hereFull = `${here}${location.search}`;
  useLayoutEffect(() => {
    if (!isFilePage) setLastNonFilePath(hereFull);
  }, [isFilePage, hereFull]);

  // Only a left file can hold unsaved text (or a recovered copy) without its page: that is exactly the
  // question still open. Unsaved text is asked about first, its recovered copy after that.
  // Not during a sign-out either: the user answered for this text already; if the sign-out fails, it comes.
  const asking =
    guardQuestionOpen() || signOutInProgress()
      ? null
      : (fileSessionsNeedingAnswer().find((s) => s.id !== hereFileId) ?? null);
  const opened = waitingFiles().filter((f) => f.id !== hereFileId);

  const backToFile = (id: string) => {
    // The page being left is another file the user had just opened: it stays open, under "Also opened".
    const leaving = hereFileId;
    if (leaving !== null && leaving !== id && !isFileEnded(leaving)) {
      const s = getFileSession(leaving);
      if (!s || !sessionNeedsAnswer(s)) {
        addWaitingFile({ id: leaving, name: s?.file.name ?? names.current.get(leaving) ?? '' });
      }
    }
    navigate(fileModePath(id), { replace: true });
  };

  const onSave = async (id: string) => {
    // The question is not shown during a sign-out; should it still be answered then, it writes nothing.
    if (signOutInProgress()) return;
    setSaving(true);
    try {
      await saveFileSessionAfterRunning(id);
    } finally {
      setSaving(false);
    }
    const s = getFileSession(id);
    if (!s || !isSessionDirty(s)) {
      // Saved: the session ends (unless the file is showing again, or a recovered copy still needs its answer).
      void leaveFileSession(id);
      return;
    }
    // Not saved (failure or changed on disk): back to the file, where the text and the ways out are.
    toast.showError(
      t('File not saved'),
      t('{error} Your text is still here.', { error: fileErrorText(s.error ?? 'write-failed') }),
    );
    backToFile(id);
  };

  return (
    <>
      {opened.length > 0 ? (
        <div className="file-mode-unsaved-notice" role="status">
          <span className="file-mode-unsaved-notice__group">
            <span>{t('Also opened:')}</span>
            {opened.map((f) => (
              <Link key={f.id} className="file-mode-unsaved-notice__link" to={fileModePath(f.id)}>
                {f.name || t('File')}
              </Link>
            ))}
          </span>
        </div>
      ) : null}
      {asking && isSessionDirty(asking) ? (
        <UnsavedChangesDialog
          key={asking.id}
          title={t('Save changes to {name}?', { name: asking.file.name })}
          description={t('You left this file. If you don’t save, your changes are lost. Cancel goes back to the file.')}
          canSave={!asking.file.readOnly}
          busy={saving || asking.saving || asking.acting}
          onSave={() => void onSave(asking.id)}
          onDiscard={() => {
            if (signOutInProgress()) return;
            // A recovered copy is not deleted with the text: its own question comes next.
            dropUnsavedText([asking.id]);
            void leaveFileSession(asking.id);
          }}
          onCancel={() => backToFile(asking.id)}
        />
      ) : asking ? (
        <RecoveredCopyDialog
          key={`recovered-${asking.id}`}
          title={t('Delete your earlier text in {name}?', { name: asking.file.name })}
          description={t(
            'The text you had before the disk version was loaded is in Backups. It will be deleted when this file closes.',
          )}
          deleteLabel={t('Delete it and close')}
          onOpenBackups={() => {
            requestOpenBackups(asking.id);
            backToFile(asking.id);
          }}
          onDelete={() => {
            endFileSession(asking.id, { discard: true });
          }}
          onCancel={() => backToFile(asking.id)}
        />
      ) : null}
    </>
  );
}
