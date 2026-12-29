import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAppDataActions } from '../../providers/AppDataContext';
import { AppModal } from '../../components/ui/AppModal';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import { useToast } from '../../components/ui/Toast';
import { PATH_NOTES } from '../../lib/routes';
import { createNoteFromText, type ImportedNoteFields } from '../notes/noteFileActions';
import { importExternalFile, isExternalFileId, showExternalFileInFolder } from './externalFileBridge';
import { claimSaveShortcut } from './fileModeSaveRoute';
import {
  fileErrorText,
  fileFormatLabel,
  isMarkdownFileName,
  readOnlyReasonText,
  savedAtLabel,
} from './fileModeText';
import {
  dismissFileRecovery,
  fileSessionsVersion,
  getFileSession,
  isFileEnded,
  lastNonFilePage,
  isSessionDirty,
  loadFileSession,
  readDiskText,
  releaseFileSessionIfClean,
  reloadFileSessionFromDisk,
  saveFileSession,
  saveFileSessionAs,
  sessionNeedsAnswer,
  isReloadingFromDisk,
  signOutInProgress,
  takeOpenBackupsRequest,
  setFileSessionText,
  subscribeFileSessions,
  dropUnsavedText,
  endFileSession,
} from './fileSessions';
import { RecoveredCopyDialog } from './RecoveredCopyDialog';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { FileBackupsDialog } from './FileBackupsDialog';
import { FileModePreview } from './FileModePreview';
import { t, tc, tx } from '../../lib/i18n';

const FileDiffView = lazy(() => import('./FileDiffView'));

/**
 * Whether "back" stays inside the app. React Router's HashRouter / BrowserRouter keep the entry's index in
 * `history.state.idx` (0 = the app's first entry, where going back does nothing); without it, fall back to
 * the history length.
 */
function canGoBack(): boolean {
  const state: unknown = window.history.state;
  const idx = typeof state === 'object' && state !== null && 'idx' in state ? state.idx : undefined;
  return typeof idx === 'number' ? idx > 0 : window.history.length > 1;
}

type LoadState = { status: 'loading' } | { status: 'ready' } | { status: 'error'; error: string };

/**
 * File mode: a .md / .markdown / .txt file opened from Finder, edited in place as source text. Saving is
 * ⌘S or the Save button only (decision K5); the file is never written without the user saving. The text
 * lives in fileSessions so it survives this page unmounting while the URL still shows it (the lock
 * screen). Leaving the page ends the session; FileModeHost asks first when text is unsaved.
 */
export function FileModePage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { confirm } = useConfirm();
  const { addNote, patchNote, getLatestSnapshot } = useAppDataActions();
  useSyncExternalStore(subscribeFileSessions, fileSessionsVersion);
  const session = getFileSession(id);

  const [load, setLoad] = useState<LoadState>(() =>
    getFileSession(id) ? { status: 'ready' } : { status: 'loading' },
  );
  const [showPreview, setShowPreview] = useState(true);
  const [diff, setDiff] = useState<{ disk: string; mine: string } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  /** Close asks first: about unsaved text, then (or only) about the text kept by "Load the disk version". */
  const [closing, setClosing] = useState<'unsaved' | 'recovered' | null>(null);
  const [showBackups, setShowBackups] = useState(false);
  // The route element is reused for another file (Finder, Close walking back): this page's dialogs and
  // busy state belonged to the previous one. Reset while rendering, so a stale dialog never shows the new
  // file (the page is not remounted: the Close walk lives in this instance).
  const [stateFor, setStateFor] = useState(id);
  if (stateFor !== id) {
    setStateFor(id);
    setClosing(null);
    setDiff(null);
    setShowBackups(false);
    setBusyAction(false);
  }
  /** The file this page shows now, read after an await: an answer for another file must not act here. */
  const shownIdRef = useRef<string | null>(id);
  shownIdRef.current = id;
  useEffect(() => {
    shownIdRef.current = id;
    return () => {
      shownIdRef.current = null;
    };
  }, [id]);
  const stillShowing = (fileId: string) => shownIdRef.current === fileId;
  /** Set while this page itself removes the session (save-as, "Don't save") and is about to leave. */
  const leavingRef = useRef(false);
  /**
   * Close is walking back through history from this location (key) to the nearest page that is not a file
   * page; null when not leaving by Close.
   */
  const closingFromRef = useRef<string | null>(null);

  /** A file main no longer knows (its session ended, or Cadence restarted): on to a page, with a notice. */
  const leaveEndedFile = useRef(() => {});
  leaveEndedFile.current = () => {
    // Sign-out ended it: the shell is about to go, no notice and no navigation in the middle of that.
    if (signOutInProgress()) return;
    toast.showInfo(t('This file is no longer open'), t('Open it again from Finder to edit it.'));
    navigate(lastNonFilePage() ?? PATH_NOTES, { replace: true });
  };

  useEffect(() => {
    if (!isExternalFileId(id)) {
      setLoad({ status: 'error', error: 'not-found' });
      return undefined;
    }
    // Close walking back over another file page: nothing to read, the walk goes on (effect below).
    if (closingFromRef.current !== null) return undefined;
    let alive = true;
    leavingRef.current = false;
    if (!getFileSession(id)) setLoad({ status: 'loading' });
    if (isFileEnded(id)) {
      leaveEndedFile.current();
      return undefined;
    }
    void loadFileSession(id).then((res) => {
      if (!alive) return;
      if (!res.ok && res.error === 'unknown-file') {
        leaveEndedFile.current();
        return;
      }
      setLoad(res.ok ? { status: 'ready' } : { status: 'error', error: res.error });
    });
    return () => {
      alive = false;
      // Unsaved text stays in the session until it is answered for (FileModeHost on leaving, the quit
      // guard on the lock screen); a clean file is read again when the page mounts again.
      releaseFileSessionIfClean(id);
    };
  }, [id]);

  // The session can go away while this page shows it ("Don't save" at a quit that was then cancelled):
  // read the file again instead of showing "Opening file…" forever.
  const sessionGone = load.status === 'ready' && !session;
  // A sign-out ended the file; if the sign-out then fails, the hold lifts and this runs again.
  const signingOut = useSyncExternalStore(subscribeFileSessions, signOutInProgress);
  useEffect(() => {
    if (!sessionGone || signingOut || leavingRef.current || closingFromRef.current !== null) return undefined;
    let alive = true;
    void loadFileSession(id).then((res) => {
      if (!alive || res.ok) return;
      if (res.error === 'unknown-file') leaveEndedFile.current();
      else setLoad({ status: 'error', error: res.error });
    });
    return () => {
      alive = false;
    };
  }, [sessionGone, signingOut, id]);

  const save = useCallback(async () => {
    // The user already answered the sign-out question for this text ("Don't save" included): ⌘S, Save and
    // "Try again" write nothing until the sign-out ends or fails. Read live, not from the render.
    // The quit guard's own Save does not come through here.
    if (signOutInProgress()) return;
    const s = getFileSession(id);
    if (!s) return;
    if (s.file.readOnly) {
      toast.showInfo(t('This file is read-only'), readOnlyReasonText(s.file.readOnlyReason));
      return;
    }
    const outcome = await saveFileSession(id);
    if (outcome === 'error') {
      const latest = getFileSession(id);
      toast.showError(
        t('File not saved'),
        t('{error} Your text is still here.', { error: fileErrorText(latest?.error ?? 'write-failed') }),
      );
    }
  }, [id, toast]);

  // ⌘S belongs to this page while it is on screen (Layout's "save now" steps aside).
  useEffect(() => claimSaveShortcut(() => void save()), [save]);

  const onImport = useCallback(async () => {
    // Main answers first: it applies the policy that may forbid bringing files into the workspace
    // (`dataExport`, as for Notes › Open file) and reads only; the file is never touched.
    const gate = await importExternalFile(id);
    if (!gate.ok) {
      toast.showError(t('Could not import note'), fileErrorText(gate.error));
      return;
    }
    const s = getFileSession(id);
    if (!s) return;
    let createdId: string | null = null;
    const ext = isMarkdownFileName(s.file.name) ? 'md' : 'txt';
    // What is on screen is imported (unsaved edits included), the same text main read when nothing is unsaved.
    const outcome = createNoteFromText(s.file.name, ext, s.text, {
      createNote: (fields: ImportedNoteFields) => {
        const noteId = addNote();
        // `addNote` hands back an id even when the workspace refused the write.
        if (!getLatestSnapshot().notes.some((n) => n.id === noteId)) return false;
        patchNote(noteId, fields);
        createdId = noteId;
        return true;
      },
      notify: {
        success: (title, description) => void toast.showSuccess(title, description),
        error: (title, description) => void toast.showError(title, description),
      },
    });
    if (outcome === 'imported' && createdId) navigate(`${PATH_NOTES}?id=${encodeURIComponent(createdId)}`);
  }, [id, addNote, patchNote, getLatestSnapshot, navigate, toast]);

  const onShowInFinder = useCallback(async () => {
    if (!(await showExternalFileInFolder(id))) toast.showError(t('Could not show the file in Finder'));
  }, [id, toast]);

  const onSaveAs = useCallback(async () => {
    setBusyAction(true);
    leavingRef.current = true;
    try {
      const res = await saveFileSessionAs(id);
      if (!res.ok || res.id === id) leavingRef.current = false;
      if (res.ok) {
        toast.showSuccess(t('Saved as a new file'));
        if (res.id !== id && stillShowing(id)) navigate(`/file/${encodeURIComponent(res.id)}`, { replace: true });
      } else if (!res.canceled) {
        toast.showError(t('File not saved'), t('{error} Your text is still here.', { error: fileErrorText(res.error) }));
      }
    } finally {
      setBusyAction(false);
    }
  }, [id, navigate, toast]);

  const onShowDiff = useCallback(async () => {
    const s = getFileSession(id);
    if (!s) return;
    setBusyAction(true);
    try {
      const res = await readDiskText(id);
      // The page moved on to another file meanwhile: this answer is not for it.
      if (!stillShowing(id)) return;
      if (res.ok) setDiff({ disk: res.text, mine: getFileSession(id)?.text ?? s.text });
      else toast.showError(t('Could not read the file on disk'), fileErrorText(res.error));
    } finally {
      setBusyAction(false);
    }
  }, [id, toast]);

  const onLoadDisk = useCallback(async () => {
    const ok = await confirm({
      title: t('Load the version on disk?'),
      description: t(
        'Your text in the editor is replaced by the file on disk. Cadence keeps your text first: it will be in Backups (top bar) until you close this file or quit Cadence, so you can copy it or save it as a new file.',
      ),
      confirmLabel: t('Load disk version'),
      danger: true,
    });
    // The page moved on while the question was open: the file it asked about has been left.
    if (!ok || !stillShowing(id)) return;
    setBusyAction(true);
    try {
      const res = await reloadFileSessionFromDisk(id);
      if (res.ok) {
        toast.showSuccess(t('Disk version loaded'), t('Your text is in Backups.'));
      } else if (!res.canceled) {
        toast.showError(
          t('Could not load the disk version'),
          t('{error} Your text is still here.', { error: fileErrorText(res.error) }),
        );
      }
    } finally {
      setBusyAction(false);
    }
  }, [confirm, id, toast]);

  const stepBack = useCallback(() => {
    if (canGoBack()) navigate(-1);
    else navigate(lastNonFilePage() ?? PATH_NOTES, { replace: true });
  }, [navigate]);

  // Close landed on a file page again (an older entry of this file, or a file that has ended since: every
  // other file in history was left, which ended it): keep going back to the nearest page that is not a file.
  useEffect(() => {
    const from = closingFromRef.current;
    if (from === null || from === location.key) return;
    closingFromRef.current = location.key;
    stepBack();
  }, [location.key, stepBack]);

  const leave = useCallback(() => {
    closingFromRef.current = location.key;
    stepBack();
  }, [location.key, stepBack]);

  const onDismissRecovery = useCallback(async () => {
    const ok = await confirm({
      title: t('Discard the recovery copy?'),
      description: t(
        'Cadence deletes the version it kept from before the save that did not finish. The file itself is not changed.',
      ),
      confirmLabel: tc('fileRecovery', 'Discard'),
      danger: true,
    });
    if (!ok) return;
    const res = await dismissFileRecovery(id);
    if (!res.ok) toast.showError(t('Could not discard the recovery copy'), fileErrorText(res.error));
  }, [confirm, id, toast]);

  const onClose = useCallback(() => {
    // The user answered the sign-out question for this text: no second question, nothing to save or drop.
    if (signOutInProgress()) return;
    const s = getFileSession(id);
    if (s && isSessionDirty(s)) setClosing('unsaved');
    else if (s && sessionNeedsAnswer(s)) setClosing('recovered');
    else leave();
  }, [id, leave]);

  // The leave question's "Open Backups" brought the user here: open them.
  const hasSession = session !== undefined;
  useEffect(() => {
    if (hasSession && takeOpenBackupsRequest(id)) setShowBackups(true);
  });

  const deferredText = useDeferredValue(session?.text ?? '');

  if (load.status === 'error' && !session) {
    return (
      <div className="page file-mode file-mode--empty">
        <div className="file-mode__notice" role="alert">
          <h1 className="file-mode__notice-title">{t('Could not open this file')}</h1>
          <p className="muted">{fileErrorText(load.error)}</p>
          <button type="button" className="btn btn--secondary" onClick={() => navigate(PATH_NOTES)}>
            {t('Go to Notes')}
          </button>
        </div>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="page file-mode file-mode--empty">
        <p className="muted" role="status">
          {t('Opening file…')}
        </p>
      </div>
    );
  }

  const { file } = session;
  const dirty = isSessionDirty(session);
  // A conflict action may still run after a remount (lock screen): the store knows, not only this page.
  const acting = busyAction || session.acting;
  const markdown = isMarkdownFileName(file.name);
  const previewOn = markdown && showPreview;
  let status = '';
  if (session.saving) status = t('Saving…');
  else if (dirty) status = t('Unsaved changes');
  else if (session.savedAt) status = savedAtLabel(session.savedAt);

  return (
    <div className="page file-mode">
      <header className="file-mode__bar">
        <div className="file-mode__title">
          <h1 className="file-mode__name" title={file.name}>
            {file.name}
            {dirty ? <span className="file-mode__dirty-dot" aria-label={t('Unsaved changes')} /> : null}
          </h1>
          {file.dirLabel ? <span className="file-mode__dir muted">{file.dirLabel}</span> : null}
        </div>
        <div className="file-mode__meta">
          <span className="file-mode__pill">{fileFormatLabel(file)}</span>
          {file.readOnly ? <span className="file-mode__pill file-mode__pill--warn">{t('Read-only')}</span> : null}
          {status ? (
            <span className="file-mode__status muted" role="status">
              {status}
            </span>
          ) : null}
        </div>
        <div className="file-mode__actions">
          <button type="button" className="btn btn--secondary btn--small" onClick={() => void onImport()}>
            {t('Import as note')}
          </button>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => void onShowInFinder()}>
            {t('Show in Finder')}
          </button>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => setShowBackups(true)}>
            {t('Backups')}
          </button>
          {markdown ? (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              aria-pressed={showPreview}
              onClick={() => setShowPreview((v) => !v)}
            >
              {t('Preview')}
            </button>
          ) : null}
          <button type="button" className="btn btn--ghost btn--small" onClick={onClose} disabled={signingOut}>
            {t('Close')}
          </button>
          {!file.readOnly ? (
            <button
              type="button"
              className="btn btn--primary btn--small"
              onClick={() => void save()}
              disabled={!dirty || session.saving || signingOut}
              title={t('Save (⌘S)')}
            >
              {t('Save')}
            </button>
          ) : null}
        </div>
      </header>

      {file.readOnly ? (
        <div className="file-mode__banner" role="note">
          {readOnlyReasonText(file.readOnlyReason)}
        </div>
      ) : null}

      {file.interruptedSave || file.damagedSince ? (
        <div className="file-mode__banner file-mode__banner--danger" role="alert">
          <p className="file-mode__banner-text">
            {file.damagedSince
              ? tx(
                  '<b>An earlier save of this file did not finish.</b> The file may be damaged. The version from before that save is in Backups. A save in this session did not finish either, so these copies can’t be discarded until a save goes through.',
                  { b: (c) => <strong>{c}</strong> },
                )
              : tx(
                  '<b>An earlier save of this file did not finish.</b> The file may be damaged. The version from before that save is in Backups.',
                  { b: (c) => <strong>{c}</strong> },
                )}
          </p>
          <div className="file-mode__banner-actions">
            <button type="button" className="btn btn--secondary btn--small" onClick={() => setShowBackups(true)}>
              {t('Open Backups')}
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--small"
              disabled={file.damagedSince === true}
              title={file.damagedSince ? t('Save the file first: the copies stay until a save goes through.') : undefined}
              onClick={() => void onDismissRecovery()}
            >
              {t('Discard recovery copy')}
            </button>
          </div>
        </div>
      ) : null}

      {session.conflict ? (
        <div className="file-mode__banner file-mode__banner--danger" role="alert">
          <p className="file-mode__banner-text">
            {tx('<b>This file changed on disk.</b> It was not saved, so the other change is safe. Your text is still here.', {
              b: (c) => <strong>{c}</strong>,
            })}
          </p>
          <div className="file-mode__banner-actions">
            <button type="button" className="btn btn--secondary btn--small" disabled={acting || signingOut} onClick={() => void onSaveAs()}>
              {t('Save mine as a new file…')}
            </button>
            <button type="button" className="btn btn--secondary btn--small" disabled={acting} onClick={() => void onShowDiff()}>
              {t('Show differences')}
            </button>
            <button type="button" className="btn btn--ghost btn--small" disabled={acting || signingOut} onClick={() => void onLoadDisk()}>
              {t('Load the disk version')}
            </button>
          </div>
        </div>
      ) : session.error ? (
        <div className="file-mode__banner file-mode__banner--danger" role="alert">
          <p className="file-mode__banner-text">
            {tx('<b>Not saved.</b> {error} Your text is still here.', {
              b: (c) => <strong>{c}</strong>,
              error: fileErrorText(session.error),
            })}
          </p>
          <div className="file-mode__banner-actions">
            <button type="button" className="btn btn--secondary btn--small" disabled={acting || session.saving || signingOut} onClick={() => void save()}>
              {t('Try again')}
            </button>
            <button type="button" className="btn btn--secondary btn--small" disabled={acting || signingOut} onClick={() => void onSaveAs()}>
              {t('Save as a new file…')}
            </button>
            {/^(write-failed-partial|write-failed-restored|verify-failed)/.test(session.error) ? (
              <button type="button" className="btn btn--ghost btn--small" onClick={() => setShowBackups(true)}>
                {t('Open Backups')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className={`file-mode__body${previewOn ? ' file-mode__body--split' : ''}`}>
        <textarea
          className="file-mode__editor"
          aria-label={t('Text of {name}', { name: file.name })}
          value={session.text}
          // Signing out: the text stays what the user answered for; editing works again if it fails.
          // "Load the disk version" running: main keeps the text as it was then, so typing waits for it.
          readOnly={file.readOnly || signingOut || isReloadingFromDisk(id)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(e) => setFileSessionText(id, e.target.value)}
        />
        {previewOn ? (
          <div className="file-mode__preview" aria-label={t('Preview')}>
            <FileModePreview fileId={id} value={deferredText} />
          </div>
        ) : null}
      </div>

      {diff ? (
        <AppModal
          title={t('Differences')}
          description={t('Left: the file on disk now. Right: your text in the editor.')}
          onClose={() => setDiff(null)}
          size="xl"
          showCloseButton
        >
          <Suspense fallback={<p className="muted">{t('Loading…')}</p>}>
            <FileDiffView diskText={diff.disk} mineText={diff.mine} />
          </Suspense>
        </AppModal>
      ) : null}

      {showBackups ? <FileBackupsDialog id={id} fileName={file.name} onClose={() => setShowBackups(false)} /> : null}

      {closing === 'unsaved' ? (
        <UnsavedChangesDialog
          title={t('Save changes to {name}?', { name: file.name })}
          description={t('If you don’t save, your changes are lost.')}
          canSave={!file.readOnly}
          busy={session.saving}
          error={session.conflict ? fileErrorText('changed-on-disk') : session.error ? fileErrorText(session.error) : null}
          onSave={() => {
            // Open from before the sign-out was answered: that answer stands, nothing is written.
            if (signOutInProgress()) return;
            void saveFileSession(id).then((outcome) => {
              const latest = getFileSession(id);
              if (!stillShowing(id) || outcome !== 'saved' || !latest || isSessionDirty(latest)) return;
              // Saved; the text kept by "Load the disk version" still gets its own question.
              if (sessionNeedsAnswer(latest)) {
                setClosing('recovered');
                return;
              }
              setClosing(null);
              leave();
            });
          }}
          onDiscard={() => {
            if (signOutInProgress()) return;
            dropUnsavedText([id]);
            if (getFileSession(id)) {
              // A recovered copy stays until it is answered for.
              setClosing('recovered');
              return;
            }
            leavingRef.current = true;
            setClosing(null);
            leave();
          }}
          onCancel={() => setClosing(null)}
        />
      ) : closing === 'recovered' ? (
        <RecoveredCopyDialog
          title={t('Delete your earlier text in {name}?', { name: file.name })}
          description={t(
            'The text you had before the disk version was loaded is in Backups. It will be deleted when this file closes.',
          )}
          deleteLabel={t('Delete it and close')}
          onOpenBackups={() => {
            setClosing(null);
            setShowBackups(true);
          }}
          onDelete={() => {
            leavingRef.current = true;
            setClosing(null);
            endFileSession(id, { discard: true });
            leave();
          }}
          onCancel={() => setClosing(null)}
        />
      ) : null}
    </div>
  );
}

export default FileModePage;
