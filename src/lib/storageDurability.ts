import { useEffect, useState } from 'react';
import { isElectronApp } from './runtime';

/**
 * Web build only: the workspace lives in this browser's storage, which the browser may clear under storage
 * pressure unless the site is granted persistent storage. These helpers ask for it, report it, and remember
 * when the user last exported a backup so Settings can say how old the newest copy outside the browser is.
 */

export const LAST_EXPORT_KEY_PREFIX = 'cadence.web.lastExportAt.v1:';
/** Fired on `window` after a stamp is written, so an open Settings page updates without a reload. */
export const LAST_EXPORT_CHANGED_EVENT = 'cadence:web-last-export-changed';
export const BACKUP_STALE_AFTER_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

let persistRequest: Promise<boolean | null> | null = null;

/**
 * Ask the browser once per page session to keep this site's storage. Resolves with the browser's answer, or
 * `null` when the API is missing or failed. Never rejects.
 */
export function requestPersistentStorageOnce(): Promise<boolean | null> {
  if (persistRequest) return persistRequest;
  persistRequest = (async () => {
    try {
      const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
      if (!storage || typeof storage.persist !== 'function') return null;
      return await storage.persist();
    } catch {
      return null;
    }
  })();
  return persistRequest;
}

/** Test-only: forget that the request was made. */
export function resetPersistentStorageRequestForTests(): void {
  persistRequest = null;
}

/** After sign-in on the web, ask for persistent storage. Does nothing in the desktop app. */
export function usePersistentStorageRequest(userId: string | null | undefined): void {
  useEffect(() => {
    if (!userId || isElectronApp()) return;
    void requestPersistentStorageOnce();
  }, [userId]);
}

export type StorageDurability = {
  /** `null` = the browser cannot tell (API missing or failed). */
  persisted: boolean | null;
  usage: number | null;
  quota: number | null;
};

export async function readStorageDurability(): Promise<StorageDurability> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  let persisted: boolean | null = null;
  let usage: number | null = null;
  let quota: number | null = null;
  try {
    if (storage && typeof storage.persisted === 'function') persisted = await storage.persisted();
  } catch {
    persisted = null;
  }
  try {
    if (storage && typeof storage.estimate === 'function') {
      const e = await storage.estimate();
      usage = typeof e.usage === 'number' ? e.usage : null;
      quota = typeof e.quota === 'number' ? e.quota : null;
    }
  } catch {
    usage = null;
    quota = null;
  }
  return { persisted, usage, quota };
}

/** Durability facts for Settings → Storage; `null` until read. */
export function useStorageDurability(): StorageDurability | null {
  const [state, setState] = useState<StorageDurability | null>(null);
  useEffect(() => {
    let alive = true;
    void readStorageDurability().then((s) => {
      if (alive) setState(s);
    });
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

export function recordBackupExport(userId: string, at: number = Date.now()): void {
  try {
    window.localStorage.setItem(LAST_EXPORT_KEY_PREFIX + userId, new Date(at).toISOString());
  } catch {
    return;
  }
  try {
    window.dispatchEvent(new Event(LAST_EXPORT_CHANGED_EVENT));
  } catch {
    /* no listeners to tell */
  }
}

/** Milliseconds since epoch of the last successful export, or `null` (never, or unreadable). */
export function readLastBackupExport(userId: string): number | null {
  try {
    const raw = window.localStorage.getItem(LAST_EXPORT_KEY_PREFIX + userId);
    if (!raw) return null;
    const t = Date.parse(raw);
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

export function useLastBackupExport(userId: string | null | undefined): number | null {
  const [at, setAt] = useState<number | null>(() => (userId ? readLastBackupExport(userId) : null));
  useEffect(() => {
    if (!userId) {
      setAt(null);
      return;
    }
    const sync = () => setAt(readLastBackupExport(userId));
    sync();
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === LAST_EXPORT_KEY_PREFIX + userId) sync();
    };
    window.addEventListener(LAST_EXPORT_CHANGED_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LAST_EXPORT_CHANGED_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [userId]);
  return at;
}

export function formatLastBackup(lastExportAt: number | null, now: number = Date.now()): string {
  if (lastExportAt === null) return 'never';
  const days = Math.max(0, Math.floor((now - lastExportAt) / DAY_MS));
  if (days === 0) return 'today';
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

/** Whether to show the quiet "export a backup" notice. An empty workspace has nothing to lose. */
export function shouldSuggestBackup(opts: {
  lastExportAt: number | null;
  workspaceEmpty: boolean;
  now?: number;
}): boolean {
  if (opts.workspaceEmpty) return false;
  if (opts.lastExportAt === null) return true;
  return (opts.now ?? Date.now()) - opts.lastExportAt > BACKUP_STALE_AFTER_DAYS * DAY_MS;
}
