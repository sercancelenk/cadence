import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAccount } from '../../providers/AccountContext';
import { onExternalFileOpened, type OpenedFile } from './externalFileBridge';
import { dirtyFileSessions, fileSessionsVersion, setFileSessionsAccount, subscribeFileSessions } from './fileSessions';

export function fileModePath(id: string): string {
  return `/file/${encodeURIComponent(id)}`;
}

/**
 * Signed-in shell side of File mode: opens File mode when main hands over a file (Finder, Open File…),
 * and, while File mode is not showing them, lists files with unsaved text and files opened together with
 * another one, each with a link to it (leaving File mode keeps the text; nothing is dropped on navigation).
 * It also tells the session store which account is signed in, so only that account's files are shown.
 */
export function FileModeHost() {
  const { user } = useAccount();
  const accountId = user?.id ?? null;
  // Before any File mode page of this account mounts. Not cleared on unmount: the lock screen keeps the
  // account (its unsaved files are still asked about at quit); the next sign-in sets its own.
  useLayoutEffect(() => {
    if (accountId) setFileSessionsAccount(accountId);
  }, [accountId]);
  const navigate = useNavigate();
  const location = useLocation();
  const live = useRef(navigate);
  live.current = navigate;
  const herePath = useRef(location.pathname);
  herePath.current = location.pathname;
  useSyncExternalStore(subscribeFileSessions, fileSessionsVersion);
  /** Files that arrived while another one was being opened (several files dropped on the Dock icon). */
  const [waiting, setWaiting] = useState<OpenedFile[]>([]);

  useEffect(() => {
    // The preload hands over one batch in a single loop (electron/preload.cjs pullExternalFiles): the first
    // file of a batch opens, the rest wait in the notice instead of each replacing the one before.
    let inBatch = false;
    return onExternalFileOpened((file) => {
      if (inBatch) {
        setWaiting((list) => (list.some((f) => f.id === file.id) ? list : [...list, file]));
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
  useEffect(() => {
    setWaiting((list) => (list.some((f) => fileModePath(f.id) === here) ? list.filter((f) => fileModePath(f.id) !== here) : list));
  }, [here]);

  const unsaved = dirtyFileSessions().filter((s) => here !== fileModePath(s.id));
  const unsavedIds = new Set(unsaved.map((s) => s.id));
  const opened = waiting.filter((f) => !unsavedIds.has(f.id) && here !== fileModePath(f.id));
  if (unsaved.length === 0 && opened.length === 0) return null;
  const links = (files: Array<{ id: string; name: string }>) =>
    files.map((f) => (
      <Link key={f.id} className="file-mode-unsaved-notice__link" to={fileModePath(f.id)}>
        {f.name || 'File'}
      </Link>
    ));
  return (
    <div className="file-mode-unsaved-notice" role="status">
      {unsaved.length > 0 ? (
        <span className="file-mode-unsaved-notice__group">
          <span>Unsaved changes:</span>
          {links(unsaved.map((s) => ({ id: s.id, name: s.file.name })))}
        </span>
      ) : null}
      {opened.length > 0 ? (
        <span className="file-mode-unsaved-notice__group">
          <span>Also opened:</span>
          {links(opened)}
        </span>
      ) : null}
    </div>
  );
}
