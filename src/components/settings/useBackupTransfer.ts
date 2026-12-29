import { useCallback, useRef, useState } from 'react';
import { useAccount } from '../../AccountContext';
import { useAppData } from '../../AppDataContext';
import { useToast } from '../ui/Toast';
import { compactAppDataForPersist, normalizeData, type AppData } from '../../model';
import { restoreAiSecrets, stripAiSecrets } from '../../lib/ai/secrets';
import { describeMergeSummary, mergeAppendWorkspace, type MergeAppendSummary } from '../../core/model/mergeWorkspace';
import { describeRestoreOutcome, type RestoreCounts } from '../../lib/backupOutcome';
import { previewFromOpenResult, type BackupPreview } from '../../lib/backupPreview';
import { backupSavedDetail, skippedImagesNote } from '../../lib/backupPrivacyCopy';
import { exportPortableBackupZip, openPortableBackupFile } from '../../lib/backupBundle';
import { parseRemoteSnapshot, snapshotParseErrorMessage } from '../../lib/syncSnapshotGuard';
import { prepareForRemoteApply } from '../../lib/syncApplyGuard';
import { isPersistBlockedError, isPersistWriteError } from '../../lib/pendingSaveFlush';
import { WORKSPACE_UNREADABLE_DETAIL, WORKSPACE_UNREADABLE_TITLE } from '../../lib/workspaceUnreadableCopy';
import { isElectronApp } from '../../lib/runtime';
import { replacingWorkspace } from '../../lib/agentAccess/hold';
import { recordBackupExport } from '../../lib/storageDurability';
import type { BackupImportMode } from './BackupImportDialog';
import { t, tn } from '../../lib/i18n';

type ApplyOutcome = { ok: true; counts: RestoreCounts } | { ok: false; error: string };

/** A backup that has been looked at and is waiting for the user's choice. */
type ApplyContext = { mode: BackupImportMode; expectedGeneration?: number };

type OpenedBackup = {
  preview: BackupPreview;
  /** The backup's workspace, parsed. */
  workspace: AppData;
  apply: (workspace: AppData, ctx: ApplyContext) => Promise<ApplyOutcome>;
};

export type BackupImportDialogState = {
  preview: BackupPreview;
  current: { notes: number; todoItems: number };
  /** Replacing first saves a copy of the current data (desktop app only). */
  hasSafetyCopy: boolean;
};


/** Images or files the export could not find on this device. */
function notFoundHere(n: number): string {
  return tn(
    n,
    '{n} image or file could not be found on this device, so they are not in it.',
    '{n} images or files could not be found on this device, so they are not in it.',
  );
}

/**
 * Settings → Backup & recovery: the one export and the one import, on the desktop app (a single file, with
 * every image and the version history, handled by the main process) and in a browser (the portable ZIP).
 * The import is two steps: `startImport` looks inside the file and changes nothing; `confirmImport` then
 * adds the backup to what is here, or replaces what is here.
 */
export function useBackupTransfer({ onReplaced }: { onReplaced?: () => void } = {}) {
  const toast = useToast();
  const { user } = useAccount();
  const { importWorkspace, syncFromDisk, flushPendingSave, getLatestSnapshot, isPersistBlocked, isWorkspaceUnreadable } =
    useAppData();
  const [busy, setBusy] = useState(false);
  // State is read through a closure, so two calls in the same instant would both see `false`.
  const busyRef = useRef(false);
  const [opened, setOpened] = useState<(OpenedBackup & { current: BackupImportDialogState['current'] }) | null>(null);
  const openedRef = useRef(opened);
  openedRef.current = opened;

  /** Everything typed so far is on disk before anything is read from or written over it. Throws if it is not. */
  const flush = useCallback(async (opts?: { replacing?: boolean }) => {
    try {
      try {
        await flushPendingSave();
      } catch (err) {
        // A blocked workspace has nothing left to save. Replace is how a block is cleared; add is refused further
        // down when the current data cannot be read, so tolerating the block here never merges into a scaffold.
        if (!(opts?.replacing && isPersistBlockedError(err))) throw err;
      }
      await prepareForRemoteApply();
    } catch {
      throw new Error(t('Your latest changes could not be saved, so nothing was started. Try again in a moment.'));
    }
  }, [flushPendingSave]);

  const exportBackup = useCallback(async () => {
    if (!user) {
      toast.showError(t('Not signed in'), t('Sign in before exporting a backup.'));
      return;
    }
    // The workspace in memory is an empty scaffold when it could not be opened: never write it as a backup.
    if (isWorkspaceUnreadable()) {
      toast.showError(WORKSPACE_UNREADABLE_TITLE, WORKSPACE_UNREADABLE_DETAIL);
      return;
    }
    try {
      // In a browser the file is the way out when the browser copy cannot be written (storage full, another tab
      // saved first): memory holds a real workspace (checked above), so export it and say what was not saved.
      // Only a refused write (blocked, or the write itself failed) is tolerated: a flush cancelled because the
      // workspace is being replaced (account switch, restore) leaves memory mid-replace, so nothing is exported.
      let browserCopyBehind = false;
      if (isElectronApp()) {
        await flush();
      } else {
        try {
          await flushPendingSave();
        } catch (err) {
          if (!isPersistBlockedError(err) && !isPersistWriteError(err)) throw err;
          browserCopyBehind = true;
        }
        // Already blocked before this flush (it then returns quietly): the browser copy is behind as well.
        if (isPersistBlocked()) browserCopyBehind = true;
        await prepareForRemoteApply();
      }
      if (window.cadence?.backupArchiveExport) {
        // Leaves the encrypted data file like every export, so no AI keys go with it.
        const r = await window.cadence.backupArchiveExport(compactAppDataForPersist(stripAiSecrets(getLatestSnapshot())));
        if (r.canceled) return;
        if (!r.ok) {
          const tooBig = /too many files|too large/i.test(r.error ?? '');
          const reason = r.error ?? t('Could not write the backup.');
          toast.showError(
            t('Export failed'),
            tooBig ? t('{reason} Use “Export as a folder” under Advanced instead.', { reason }) : reason,
          );
          return;
        }
        const parts = [t('Saved to {path}.', { path: String(r.path) })];
        if (r.attachmentCount != null) parts.push(tn(r.attachmentCount, '{n} image or file.', '{n} images or files.'));
        if (r.noteHistoryRevisionCount) {
          parts.push(tn(r.noteHistoryRevisionCount, '{n} version of note history.', '{n} versions of note history.'));
        }
        const missed = skippedImagesNote(r.attachmentsSkipped);
        if (missed) {
          toast.showWarning(t('Backup saved, but incomplete'), backupSavedDetail(`${parts.join(' ')} ${missed}`));
        } else {
          toast.showSuccess(t('Backup saved'), backupSavedDetail(parts.join(' ')));
        }
        return;
      }
      const r = await exportPortableBackupZip(user.id, getLatestSnapshot());
      // The file was written: Settings → Data & backup shows how old the newest copy outside the browser is.
      if (!isElectronApp()) recordBackupExport(user.id);
      const detail = tn(r.attachmentCount, '{n} image or file included.', '{n} images or files included.');
      if (browserCopyBehind) {
        const missing =
          r.attachmentMissing > 0
            ? ` ${notFoundHere(r.attachmentMissing)}`
            : '';
        toast.showWarning(
          t('Backup saved, but not in this browser'),
          backupSavedDetail(
            `${t("The file has your latest changes; this browser's copy does not have them yet.")}${missing} ${detail}`,
          ),
        );
      } else if (r.attachmentMissing > 0) {
        toast.showWarning(
          t('Backup saved, but incomplete'),
          backupSavedDetail(`${detail} ${notFoundHere(r.attachmentMissing)}`),
        );
      } else if (r.desktopImportOnly) {
        toast.showWarning(
          t('Backup saved, for the desktop app'),
          backupSavedDetail(`${detail} ${t('It is larger than 250 MB, so only the desktop app can import it.')}`),
        );
      } else {
        toast.showSuccess(t('Backup saved'), backupSavedDetail(detail));
      }
    } catch (err) {
      toast.showError(t('Export failed'), err instanceof Error ? err.message : t('Could not build the backup.'));
    }
  }, [flush, flushPendingSave, getLatestSnapshot, isPersistBlocked, isWorkspaceUnreadable, toast, user]);

  const remember = useCallback(
    (o: OpenedBackup) => {
      const snap = getLatestSnapshot();
      setOpened({ ...o, current: { notes: snap.notes.length, todoItems: snap.todoItems.length } });
    },
    [getLatestSnapshot],
  );

  /** Step one. On the desktop app the file is chosen in a native dialog; in a browser `file` comes from the input. */
  const startImport = useCallback(
    async (file?: File) => {
      if (busyRef.current) return;
      if (!user) {
        toast.showError(t('Not signed in'), t('Sign in before importing a backup.'));
        return;
      }
      busyRef.current = true;
      setBusy(true);
      try {
        await flush({ replacing: true });
        if (window.cadence?.backupArchiveOpen) {
          const r = await window.cadence.backupArchiveOpen();
          if (r.canceled) return;
          if (!r.ok || !r.token) {
            toast.showError(t('Import failed'), r.error ?? t('Could not read the backup.'));
            return;
          }
          const parsed = parseRemoteSnapshot(r.workspace);
          if (parsed.kind !== 'ok') {
            toast.showError(t('Import failed'), snapshotParseErrorMessage(parsed));
            return;
          }
          const token = r.token;
          remember({
            preview: previewFromOpenResult(r),
            workspace: parsed.data,
            apply: async (workspace, ctx) => {
              const a = await window.cadence!.backupArchiveApply!({
                token,
                workspace: compactAppDataForPersist(workspace),
                mode: ctx.mode,
                expectedGeneration: ctx.expectedGeneration,
              });
              if (!a.ok) return { ok: false, error: a.error ?? t('Could not import the backup.') };
              return {
                ok: true,
                counts: {
                  attachmentsRestored: a.attachmentsRestored,
                  attachmentsFailed: a.attachmentsFailed,
                  attachmentsSkipped: a.attachmentsSkipped,
                  historyIncomplete: a.historyIncomplete,
                },
              };
            },
          });
          return;
        }
        if (!file) return;
        const o = await openPortableBackupFile(file, user.id);
        if (!o.ok) {
          toast.showError(t('Import failed'), o.error);
          return;
        }
        remember({
          preview: o.preview,
          workspace: o.workspace,
          apply: async (workspace) => {
            const r = await o.apply(workspace, async (next) => {
              const imported = await importWorkspace(next);
              return imported.ok ? { ok: true as const } : { ok: false as const, error: imported.error ?? t('Could not import the workspace.') };
            });
            if (!r.ok) return { ok: false, error: r.error };
            return {
              ok: true,
              counts: {
                attachmentsRestored: r.attachmentsImported,
                attachmentsSkipped: r.attachmentsSkipped,
                attachmentsEncryptedSkipped: r.attachmentsEncryptedSkipped,
              },
            };
          },
        });
      } catch (err) {
        toast.showError(t('Import failed'), err instanceof Error ? err.message : t('Could not read the backup.'));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [flush, importWorkspace, remember, toast, user],
  );

  /**
   * What "here" is, for the import: on the desktop app the workspace as it is on disk (after the flush), with the
   * generation it is at; in a browser the saved snapshot. A view held in memory can be behind the disk.
   */
  const readCurrent = useCallback(async (): Promise<{ base: AppData; generation?: number; unreadable: boolean }> => {
    if (window.cadence?.loadDataResult) {
      const r = await window.cadence.loadDataResult();
      if (!r.ok) return { base: getLatestSnapshot(), generation: r.writeGeneration ?? 0, unreadable: true };
      return {
        base: r.data ? normalizeData(r.data) : getLatestSnapshot(),
        generation: r.writeGeneration ?? 0,
        unreadable: false,
      };
    }
    // An unreadable browser workspace is an empty scaffold in memory: adding to it would write over the stored copy.
    return { base: getLatestSnapshot(), unreadable: isWorkspaceUnreadable() };
  }, [getLatestSnapshot, isWorkspaceUnreadable]);

  /** Step two: add the backup to what is here, or replace what is here. */
  const confirmImport = useCallback(
    (mode: BackupImportMode) => replacingWorkspace(async () => {
      const current = openedRef.current;
      if (!current || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        // Both modes tolerate a blocked workspace (see `flush`); "add" is refused just below when it is unreadable.
        await flush({ replacing: true });
        const here = await readCurrent();
        if (mode === 'merge' && here.unreadable) {
          toast.showError(
            t('Import failed'),
            t(
              'Your current data could not be read, so the backup cannot be added to it. Nothing was changed. Choose Replace, or restore a snapshot first.',
            ),
          );
          return;
        }
        let next: AppData;
        let summary: MergeAppendSummary | null = null;
        if (mode === 'merge') {
          const merged = mergeAppendWorkspace(here.base, current.workspace);
          next = merged.data;
          summary = merged.summary;
        } else {
          // Exports carry no AI keys: keep the ones this device already has (same address only).
          next = restoreAiSecrets(current.workspace, here.base);
        }
        const r = await current.apply(next, { mode, expectedGeneration: here.generation });
        if (!r.ok) {
          toast.showError(t('Import failed'), r.error);
          return;
        }
        // From here the import has happened. A problem refreshing the screen is not a failed import.
        setOpened(null);
        const outcome = describeRestoreOutcome(r.counts, 'import');
        const lead = summary ? describeMergeSummary(summary) : t('Your workspace now matches the backup.');
        const detail = `${lead} ${outcome.detail}`.trim();
        try {
          await syncFromDisk({ afterExternalReplace: true });
        } catch {
          toast.showWarning(
            t('Backup imported'),
            `${detail} ${t('The screen could not refresh by itself — restart Cadence to see everything.')}`,
          );
          return;
        }
        if (mode === 'replace') onReplaced?.();
        if (outcome.incomplete) toast.showWarning(t('Backup imported, but incomplete'), detail);
        else if (summary && summary.skippedLockedNotes > 0) {
          toast.showWarning(t('Backup imported, some locked notes left out'), detail);
        } else toast.showSuccess(t('Backup imported'), detail);
      } catch (err) {
        toast.showError(t('Import failed'), err instanceof Error ? err.message : t('Could not import the backup.'));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    }),
    [flush, onReplaced, readCurrent, syncFromDisk, toast],
  );

  const cancelImport = useCallback(() => setOpened(null), []);

  const dialog: BackupImportDialogState | null = opened
    ? { preview: opened.preview, current: opened.current, hasSafetyCopy: !!window.cadence?.backupArchiveApply }
    : null;
  return { busy, dialog, exportBackup, startImport, confirmImport, cancelImport };
}
