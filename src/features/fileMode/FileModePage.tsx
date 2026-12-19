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
  fileSessionsVersion,
  getFileSession,
  isSessionDirty,
  loadFileSession,
  readDiskText,
  releaseFileSessionIfClean,
  reloadFileSessionFromDisk,
  saveFileSession,
  saveFileSessionAs,
  setFileSessionText,
  subscribeFileSessions,
  discardFileSessions,
} from './fileSessions';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { FileBackupsDialog } from './FileBackupsDialog';
import { FileModePreview } from './FileModePreview';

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
 * ⌘S or the Save button only (decision K5). The text lives in fileSessions, not in this component, so
 * leaving the page keeps unsaved text; the file is never written without the user saving.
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
  const [closing, setClosing] = useState(false);
  const [showBackups, setShowBackups] = useState(false);
  /** Set while this page itself removes the session (save-as, "Don't save") and is about to leave. */
  const leavingRef = useRef(false);
  /** Close went back from this location (key) while showing this file; null when not leaving by Close. */
  const closedFromRef = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => {
    if (!isExternalFileId(id)) {
      setLoad({ status: 'error', error: 'not-found' });
      return undefined;
    }
    let alive = true;
    leavingRef.current = false;
    if (!getFileSession(id)) setLoad({ status: 'loading' });
    void loadFileSession(id).then((res) => {
      if (!alive) return;
      setLoad(res.ok ? { status: 'ready' } : { status: 'error', error: res.error });
    });
    return () => {
      alive = false;
      // Unsaved text stays in the session (and quit asks about it); a clean file is read again next time.
      releaseFileSessionIfClean(id);
    };
  }, [id]);

  // The session can go away while this page shows it ("Don't save" at a quit that was then cancelled):
  // read the file again instead of showing "Opening file…" forever.
  const sessionGone = load.status === 'ready' && !session;
  useEffect(() => {
    if (!sessionGone || leavingRef.current) return undefined;
    let alive = true;
    void loadFileSession(id).then((res) => {
      if (alive && !res.ok) setLoad({ status: 'error', error: res.error });
    });
    return () => {
      alive = false;
    };
  }, [sessionGone, id]);

  const save = useCallback(async () => {
    const s = getFileSession(id);
    if (!s) return;
    if (s.file.readOnly) {
      toast.showInfo('This file is read-only', readOnlyReasonText(s.file.readOnlyReason));
      return;
    }
    const outcome = await saveFileSession(id);
    if (outcome === 'error') {
      const latest = getFileSession(id);
      toast.showError('File not saved', `${fileErrorText(latest?.error ?? 'write-failed')} Your text is still here.`);
    }
  }, [id, toast]);

  // ⌘S belongs to this page while it is on screen (Layout's "save now" steps aside).
  useEffect(() => claimSaveShortcut(() => void save()), [save]);

  const onImport = useCallback(async () => {
    // Main answers first: it applies the policy that may forbid bringing files into the workspace
    // (`dataExport`, as for Notes › Open file) and reads only; the file is never touched.
    const gate = await importExternalFile(id);
    if (!gate.ok) {
      toast.showError('Could not import note', fileErrorText(gate.error));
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
    if (!(await showExternalFileInFolder(id))) toast.showError('Could not show the file in Finder');
  }, [id, toast]);

  const onSaveAs = useCallback(async () => {
    setBusyAction(true);
    leavingRef.current = true;
    try {
      const res = await saveFileSessionAs(id);
      if (!res.ok || res.id === id) leavingRef.current = false;
      if (res.ok) {
        toast.showSuccess('Saved as a new file');
        if (res.id !== id) navigate(`/file/${encodeURIComponent(res.id)}`, { replace: true });
      } else if (!res.canceled) {
        toast.showError('File not saved', `${fileErrorText(res.error)} Your text is still here.`);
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
      if (res.ok) setDiff({ disk: res.text, mine: getFileSession(id)?.text ?? s.text });
      else toast.showError('Could not read the file on disk', fileErrorText(res.error));
    } finally {
      setBusyAction(false);
    }
  }, [id, toast]);

  const onLoadDisk = useCallback(async () => {
    const ok = await confirm({
      title: 'Load the version on disk?',
      description:
        'Your text in the editor is replaced by the file on disk. Cadence keeps your text first: it will be in Backups (top bar), where you can copy it or save it as a new file.',
      confirmLabel: 'Load disk version',
      danger: true,
    });
    if (!ok) return;
    setBusyAction(true);
    try {
      const res = await reloadFileSessionFromDisk(id);
      if (res.ok) {
        toast.showSuccess('Disk version loaded', 'Your text is in Backups.');
      } else if (!res.canceled) {
        toast.showError('Could not load the disk version', `${fileErrorText(res.error)} Your text is still here.`);
      }
    } finally {
      setBusyAction(false);
    }
  }, [confirm, id, toast]);

  // Close went back but landed on this same file again (an older history entry of it; the page stays
  // mounted): leave File mode for good instead of showing the file, or "Opening file…" after Don't save.
  useEffect(() => {
    const from = closedFromRef.current;
    if (!from || from.key === location.key) return;
    closedFromRef.current = null;
    if (from.id === id) navigate(PATH_NOTES, { replace: true });
  }, [location.key, id, navigate]);

  const leave = useCallback(() => {
    if (!canGoBack()) {
      navigate(PATH_NOTES);
      return;
    }
    closedFromRef.current = { key: location.key, id };
    navigate(-1);
  }, [navigate, location.key, id]);

  const onClose = useCallback(() => {
    const s = getFileSession(id);
    if (s && isSessionDirty(s)) setClosing(true);
    else leave();
  }, [id, leave]);

  const deferredText = useDeferredValue(session?.text ?? '');

  if (load.status === 'error' && !session) {
    return (
      <div className="page file-mode file-mode--empty">
        <div className="file-mode__notice" role="alert">
          <h1 className="file-mode__notice-title">Could not open this file</h1>
          <p className="muted">{fileErrorText(load.error)}</p>
          <button type="button" className="btn btn--secondary" onClick={() => navigate(PATH_NOTES)}>
            Go to Notes
          </button>
        </div>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="page file-mode file-mode--empty">
        <p className="muted" role="status">
          Opening file…
        </p>
      </div>
    );
  }

  const { file } = session;
  const dirty = isSessionDirty(session);
  const markdown = isMarkdownFileName(file.name);
  const previewOn = markdown && showPreview;
  let status = '';
  if (session.saving) status = 'Saving…';
  else if (dirty) status = 'Unsaved changes';
  else if (session.savedAt) status = savedAtLabel(session.savedAt);

  return (
    <div className="page file-mode">
      <header className="file-mode__bar">
        <div className="file-mode__title">
          <h1 className="file-mode__name" title={file.name}>
            {file.name}
            {dirty ? <span className="file-mode__dirty-dot" aria-label="Unsaved changes" /> : null}
          </h1>
          {file.dirLabel ? <span className="file-mode__dir muted">{file.dirLabel}</span> : null}
        </div>
        <div className="file-mode__meta">
          <span className="file-mode__pill">{fileFormatLabel(file)}</span>
          {file.readOnly ? <span className="file-mode__pill file-mode__pill--warn">Read-only</span> : null}
          {status ? (
            <span className="file-mode__status muted" role="status">
              {status}
            </span>
          ) : null}
        </div>
        <div className="file-mode__actions">
          <button type="button" className="btn btn--secondary btn--small" onClick={() => void onImport()}>
            Import as note
          </button>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => void onShowInFinder()}>
            Show in Finder
          </button>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => setShowBackups(true)}>
            Backups
          </button>
          {markdown ? (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              aria-pressed={showPreview}
              onClick={() => setShowPreview((v) => !v)}
            >
              Preview
            </button>
          ) : null}
          <button type="button" className="btn btn--ghost btn--small" onClick={onClose}>
            Close
          </button>
          {!file.readOnly ? (
            <button
              type="button"
              className="btn btn--primary btn--small"
              onClick={() => void save()}
              disabled={!dirty || session.saving}
              title="Save (⌘S)"
            >
              Save
            </button>
          ) : null}
        </div>
      </header>

      {file.readOnly ? (
        <div className="file-mode__banner" role="note">
          {readOnlyReasonText(file.readOnlyReason)}
        </div>
      ) : null}

      {session.conflict ? (
        <div className="file-mode__banner file-mode__banner--danger" role="alert">
          <p className="file-mode__banner-text">
            <strong>This file changed on disk.</strong> It was not saved, so the other change is safe. Your text
            is still here.
          </p>
          <div className="file-mode__banner-actions">
            <button type="button" className="btn btn--secondary btn--small" disabled={busyAction} onClick={() => void onSaveAs()}>
              Save mine as a new file…
            </button>
            <button type="button" className="btn btn--secondary btn--small" disabled={busyAction} onClick={() => void onShowDiff()}>
              Show differences
            </button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busyAction} onClick={() => void onLoadDisk()}>
              Load the disk version
            </button>
          </div>
        </div>
      ) : session.error ? (
        <div className="file-mode__banner file-mode__banner--danger" role="alert">
          <p className="file-mode__banner-text">
            <strong>Not saved.</strong> {fileErrorText(session.error)} Your text is still here.
          </p>
          <div className="file-mode__banner-actions">
            <button type="button" className="btn btn--secondary btn--small" disabled={busyAction || session.saving} onClick={() => void save()}>
              Try again
            </button>
            <button type="button" className="btn btn--secondary btn--small" disabled={busyAction} onClick={() => void onSaveAs()}>
              Save as a new file…
            </button>
            {/^(write-failed-partial|write-failed-restored|verify-failed)/.test(session.error) ? (
              <button type="button" className="btn btn--ghost btn--small" onClick={() => setShowBackups(true)}>
                Open Backups
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className={`file-mode__body${previewOn ? ' file-mode__body--split' : ''}`}>
        <textarea
          className="file-mode__editor"
          aria-label={`Text of ${file.name}`}
          value={session.text}
          readOnly={file.readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(e) => setFileSessionText(id, e.target.value)}
        />
        {previewOn ? (
          <div className="file-mode__preview" aria-label="Preview">
            <FileModePreview value={deferredText} />
          </div>
        ) : null}
      </div>

      {diff ? (
        <AppModal
          title="Differences"
          description="Left: the file on disk now. Right: your text in the editor."
          onClose={() => setDiff(null)}
          size="xl"
          showCloseButton
        >
          <Suspense fallback={<p className="muted">Loading…</p>}>
            <FileDiffView diskText={diff.disk} mineText={diff.mine} />
          </Suspense>
        </AppModal>
      ) : null}

      {showBackups ? <FileBackupsDialog id={id} fileName={file.name} onClose={() => setShowBackups(false)} /> : null}

      {closing ? (
        <UnsavedChangesDialog
          title={`Save changes to ${file.name}?`}
          description="If you don’t save, your changes are lost."
          canSave={!file.readOnly}
          busy={session.saving}
          error={session.conflict ? fileErrorText('changed-on-disk') : session.error ? fileErrorText(session.error) : null}
          onSave={() => {
            void saveFileSession(id).then((outcome) => {
              if (outcome === 'saved' && !isSessionDirty(getFileSession(id) ?? session)) {
                setClosing(false);
                leave();
              }
            });
          }}
          onDiscard={() => {
            leavingRef.current = true;
            setClosing(false);
            discardFileSessions([id]);
            leave();
          }}
          onCancel={() => setClosing(false)}
        />
      ) : null}
    </div>
  );
}

export default FileModePage;
