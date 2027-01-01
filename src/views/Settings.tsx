import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { IcDownload, IcLock, IcRefresh, IcSparkles, IcTrash, IcUpload } from '../components/icons';
import { Button } from '../components/ui/Button';
import { IcHelpCircle } from '../components/icons';
import { useAccount } from '../AccountContext';
import { useSession } from '../AuthContext';
import { useToast } from '../components/ui/Toast';
import { useConfirm } from '../components/ui/ConfirmProvider';
import { AppModal, AppModalActions } from '../components/ui/AppModal';
import { isDefaultTurnedOff, resolveConnection, turnedOffDefaultAsExtra } from '../lib/ai/connections';
import { hostedProvidersAllowed } from '../lib/ai/hostedProviders';
import { HostedProvidersOff, NO_DEFAULT_META } from '../components/settings/HostedProvidersOff';
import { ConnectionForm } from '../components/settings/ConnectionForm';
import { AiConnectionsSettings } from '../components/settings/AiConnectionsSettings';
import { APP_SLUG } from '../lib/appBranding';
import { isPersistBlockedError, trackUserOperation } from '../lib/pendingSaveFlush';
import { replacingWorkspace, withoutAgentWrites } from '../lib/agentAccess/hold';
import { formatAppVersion } from '../lib/appVersionLabel';
import { resolveAppProfileLabel } from '../lib/appProfileLabel';
import { MAX_AI_CONNECTIONS, appDataToPersistJson, compactAppDataForPersist, normalizeData } from '../model';
import { restoreAiSecrets, stripAiSecrets } from '../lib/ai/secrets';
import type {
  CacheBreakdownEntry,
  CacheStats,
  DailyBackupMirrorPrefs,
  DataFileInfo,
  DataSources,
  SaveError,
} from '../vite-env';
import { CollapsibleCard } from '../components/ui/CollapsibleCard';
import { AppVersionDetails } from '../components/settings/AppVersionDetails';
import { BackupImportDialog } from '../components/settings/BackupImportDialog';
import { useBackupTransfer } from '../components/settings/useBackupTransfer';
import { AppearanceSettingsSection } from '../components/settings/AppearanceSettingsSection';
import { PreferencesShell } from '../components/settings/PreferencesShell';
import { BackgroundSettingsSection, backgroundSettingsPlatform } from '../components/settings/BackgroundSettingsSection';
import { UpdateChannelChoice } from '../components/settings/UpdateChannelChoice';
import { WhatsNewButton } from '../features/whatsNew/WhatsNewButton';
import { AgentAccessSettings, agentAccessAvailable } from '../features/agentAccess/AgentAccessSettings';
import { ShortcutsSettingsSection } from '../components/settings/ShortcutsSettingsSection';
import { SidebarSettingsSection } from '../components/settings/SidebarSettingsSection';
import { SaveDiagnosticsSection } from '../components/settings/SaveDiagnosticsSection';
import { DesktopOnlyNote, WebBackupStatus, WebStorageDurability, WebVersionCard } from '../components/settings/WebEdition';
import { BackupRetentionSettings } from '../components/settings/BackupRetentionSettings';
import { BACKUP_RETENTION_CHANGED_EVENT, snapshotSafetyNetText } from '../lib/backupRetentionText';
import { RecoveryCodesPanel } from '../components/RecoveryCodesPanel';
import { readWayBack } from '../lib/wayBack';
import { EarlierPasswordCard } from '../components/EarlierPassword';
import { prepareForRemoteApply } from '../lib/syncApplyGuard';
import { estimateWorkspaceStorage } from '../lib/workspaceStorageStats';
import { isElectronApp, backupPlatform, backupPlatformLabel } from '../lib/runtime';
import { useAppData } from '../AppDataContext';
import { notesRecoveryIsForeign } from '../lib/notesRecovery';
import { describeRestoreOutcome } from '../lib/backupOutcome';
import { BACKUP_NOT_ENCRYPTED_NOTE, backupSavedDetail, skippedImagesNote } from '../lib/backupPrivacyCopy';
import { WORKSPACE_UNREADABLE_DETAIL, WORKSPACE_UNREADABLE_TITLE } from '../lib/workspaceUnreadableCopy';
import {
  PRESETS,
  PRESET_LABELS,
  useFeatures,
  type PresetName,
} from '../lib/features';
import type { ReminderSyncStatus } from '../lib/reminderDelivery/types';
import { supportsPwaOsSchedule } from '../lib/reminderDelivery/capabilities';
import { WebNotificationPermission } from '../components/settings/WebNotificationPermission';
import { displayLocale, t, tc, tn, tx } from '../lib/i18n';

export function RemindersSettingsSection() {
  const toast = useToast();
  const [status, setStatus] = useState<ReminderSyncStatus | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const refreshStatus = () => {
    void window.cadence?.reminderSyncStatus?.().then((s) => {
      if (aliveRef.current && s) setStatus(s);
    });
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const s = await window.cadence?.reminderSyncStatus?.();
      if (!cancelled && aliveRef.current && s) setStatus(s);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const isElectron = typeof window !== 'undefined' && !!window.cadence?.reminderSyncStatus;
  const pwaOsSchedule = !isElectron && supportsPwaOsSchedule();
  const isLinux = isElectron && status?.platform === 'linux';
  const pendingTotal = (status?.pendingInApp ?? 0) + (status?.pendingOs ?? 0);
  const showOsLimitWarning =
    isElectron &&
    (status?.platform === 'darwin' || status?.platform === 'win32') &&
    status?.osScheduling &&
    pendingTotal >= 50;

  return (
    <>
      <p className="muted">
        {isElectron
          ? t('On a to-do, open the calendar control, pick a time, and leave "Remind me" on. Cadence schedules a desktop notification for that slot.')
          : t('On a to-do, open the calendar control, pick a time, and leave "Remind me" on. Cadence shows a browser notification for that slot.')}
      </p>
      {isElectron && status?.platform === 'darwin' ? (
        <p className="muted" style={{ marginTop: 8 }}>
          {status.osScheduling
            ? t('Reminders are registered with macOS and can fire when Cadence is quit. Allow notifications in System Settings → Notifications → Cadence.')
            : t(
                'Reminders fire while Cadence is running, also with its window closed when it stays in the menu bar. After you quit Cadence they wait until you open it again. Allow notifications for Cadence in System Settings → Notifications.',
              )}
          {status.osError ? ` (${status.osError})` : null}
        </p>
      ) : isElectron && status?.platform === 'win32' ? (
        <p className="muted" style={{ marginTop: 8 }}>
          {status.osScheduling
            ? t('Reminders are scheduled with Windows and can fire when Cadence is quit. Allow notifications for Cadence in Windows Settings → System → Notifications.')
            : t('Reminders run while Cadence is open. Quit-after-fire requires the packaged Windows app with the notify helper built.')}
          {status.osError ? ` (${status.osError})` : null}
        </p>
      ) : isLinux ? (
        <p className="muted" style={{ marginTop: 8 }}>
          {status.pendingInApp > 0
            ? t(
                'Linux does not offer reliable OS-level scheduled notifications after Cadence quits. Reminders fire while the app process is running — keep it in the system tray and launch it at login (Settings → Background & menu bar) so Cadence stays available in the background. ({n} pending)',
                { n: status.pendingInApp },
              )
            : t(
                'Linux does not offer reliable OS-level scheduled notifications after Cadence quits. Reminders fire while the app process is running — keep it in the system tray and launch it at login (Settings → Background & menu bar) so Cadence stays available in the background.',
              )}
        </p>
      ) : isElectron ? (
        <p className="muted" style={{ marginTop: 8 }}>
          {t('Reminders work while Cadence is running via the main-process scheduler.')}
        </p>
      ) : (
        <p className="muted" style={{ marginTop: 8 }}>
          {pwaOsSchedule
            ? t(
                'Reminders are scheduled in the browser and can fire when Cadence is closed (Chrome with Notification Triggers). Allow notifications when prompted.',
              )
            : t('In the browser, keep Cadence open for reminders to fire on time. Safari and Firefox do not support background scheduling yet.')}
        </p>
      )}
      {showOsLimitWarning ? (
        <p className="muted" style={{ marginTop: 8, color: 'var(--warn, #c9a227)' }}>
          {t(
            'You have {n} scheduled reminders. macOS and Windows may stop accepting new ones around 64 — consider clearing completed tasks or turning off reminders you no longer need.',
            { n: pendingTotal },
          )}
        </p>
      ) : null}
      {isElectron ? (
        <div className="row" style={{ marginTop: 12 }}>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              void window.cadence?.requestReminderPermission?.().then((r) => {
                refreshStatus();
                if (r?.granted) toast.showSuccess(t('Notifications enabled'));
                else if (r?.error) toast.showError(t('Notification permission'), r.error);
              });
            }}
          >
            {t('Request notification permission')}
          </Button>
        </div>
      ) : !isElectronApp() ? (
        <WebNotificationPermission />
      ) : null}
    </>
  );
}

/** The routine-snapshot size the user chose (null until known, or outside the desktop app). */
function useSnapshotKeep(): number | null {
  const [keep, setKeep] = useState<number | null>(null);
  useEffect(() => {
    if (!window.cadence?.backupRetentionGet) return;
    let alive = true;
    const load = () => {
      void window.cadence
        ?.backupRetentionGet?.()
        .then((r) => {
          if (alive && r.ok) setKeep(r.state.snapshotRoutineKeep);
        })
        .catch(() => undefined);
    };
    load();
    // The size is changed in a sibling card on this page; it announces the change.
    window.addEventListener(BACKUP_RETENTION_CHANGED_EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(BACKUP_RETENTION_CHANGED_EVENT, load);
    };
  }, []);
  return keep;
}

export function Settings() {
  const navigate = useNavigate();
  const { data, importWorkspace, syncFromDisk, flushPendingSave, getLatestSnapshot, isWorkspaceUnreadable } = useAppData();
  const { user } = useAccount();
  const { pinEnabled, refresh: refreshSession, lockSession } = useSession();
  const toast = useToast();
  // A restored backup can bring a Notes recovery made for another account's password. It is kept (it may
  // still open), and the user is told how to renew it.
  const noteIfNotesRecoveryForeign = () => {
    if (user && notesRecoveryIsForeign(getLatestSnapshot().notesLock, user.id)) {
      toast.showInfo(
        t('Notes recovery may not open here'),
        t('The backup carries a Notes recovery made for another account. Use “Renew recovery” in Notes to tie it to this account.'),
      );
    }
  };
  const { confirm } = useConfirm();
  const { features, managed, source, setPreset } = useFeatures();
  const [appVersion, setAppVersion] = useState<string>('');
  const [newPin, setNewPin] = useState('');
  const [newPin2, setNewPin2] = useState('');
  const [pinPassword, setPinPassword] = useState('');
  const [clearPin, setClearPin] = useState('');
  const [updaterOpen, setUpdaterOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const transfer = useBackupTransfer({ onReplaced: noteIfNotesRecoveryForeign });
  const [importBusy, setImportBusy] = useState(false);
  const isElectron = isElectronApp();
  const [backgroundPlatform] = useState(backgroundSettingsPlatform);

  useEffect(() => {
    void (async () => {
      const v = await window.cadence?.getAppVersion?.();
      if (v) setAppVersion(v);
      await refreshSession();
    })();
  }, [refreshSession]);

  /** An unreadable workspace is an empty scaffold in memory: it is never written out as the user's data. */
  const refuseWhenUnreadable = () => {
    if (!isWorkspaceUnreadable()) return false;
    toast.showError(WORKSPACE_UNREADABLE_TITLE, WORKSPACE_UNREADABLE_DETAIL);
    return true;
  };

  const exportJson = async () => {
    if (refuseWhenUnreadable()) return;
    try {
      await flushPendingSave();
      await prepareForRemoteApply();
    } catch {
      /* best effort */
    }
    // Normalize defensively so the backup file is always a complete, canonical
    // (current-version) schema — even if the in-memory snapshot predates a
    // migration — which keeps round-trip restores forward-compatible. Read the freshest
    // snapshot (post-flush), not the render closure, and leave AI keys out of the file.
    const blob = new Blob([appDataToPersistJson(stripAiSecrets(normalizeData(getLatestSnapshot())))], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${APP_SLUG}-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportFullBundle = async () => {
    if (refuseWhenUnreadable()) return;
    try {
      await flushPendingSave();
      await prepareForRemoteApply();
    } catch {
      /* best effort */
    }
    if (!window.cadence?.exportDataBundle) {
      exportJson();
      toast.showInfo(
        t('JSON exported'),
        t('Full backup with images is available in the desktop app. This export contains JSON only.'),
      );
      return;
    }
    // Leaves the encrypted data file like the other exports, so no AI keys go with it.
    const r = await window.cadence.exportDataBundle(compactAppDataForPersist(stripAiSecrets(getLatestSnapshot())));
    if (r?.canceled) return;
    if (r?.ok && r.path) {
      const missed = skippedImagesNote(r.attachmentsSkipped);
      if (missed) toast.showWarning(t('Backup saved, but incomplete'), backupSavedDetail(`${t('Folder: {path}.', { path: r.path })} ${missed}`));
      else toast.showSuccess(t('Full backup saved'), backupSavedDetail(t('Folder: {path}', { path: r.path })));
      return;
    }
    toast.showError(t('Export failed'), r?.error ?? t('Could not write backup folder.'));
  };

  const importFullBundle = async () => {
    if (importBusy) return;
    if (!window.cadence?.importDataBundle) {
      toast.showInfo(
        t('Desktop app required'),
        t('Import folder backup (with images) works in the Cadence desktop app.'),
      );
      return;
    }
    if (
      !(await confirm({
        title: t('Import full backup folder?'),
        description: t('This replaces your workspace and attachment files on this device.'),
        confirmLabel: tc('backup', 'Import'),
        danger: true,
      }))
    ) {
      return;
    }
    setImportBusy(true);
    await withoutAgentWrites(importFolder);
  };

  const importFolder = async () => {
    try {
      // Main takes its safety copy of the current workspace as the import starts, and the refresh that
      // follows drops whatever is still pending: everything typed so far must be on disk first.
      try {
        try {
          await flushPendingSave();
        } catch (err) {
          // Importing replaces the workspace, which is how a blocked one is cleared.
          if (!isPersistBlockedError(err)) throw err;
        }
        await prepareForRemoteApply();
      } catch {
        toast.showError(t('Import failed'), t('Your latest changes could not be saved, so nothing was imported. Try again in a moment.'));
        return;
      }
      const keysBefore = getLatestSnapshot();
      const r = await window.cadence!.importDataBundle!();
      if (r?.canceled) return;
      // From here until the new workspace is on screen with its AI keys, a quit waits.
      if (r?.ok) await trackUserOperation(async () => {
        await syncFromDisk({ afterExternalReplace: true });
        // The refresh could not open what was just imported: memory holds an empty scaffold, and putting AI keys
        // back would commit that scaffold over the imported data. The imported file on disk is left as it is.
        if (isWorkspaceUnreadable()) {
          toast.showWarning(
            t('Backup imported, but not opened'),
            t(
              'The imported data is saved on this device, but Cadence could not open it just now, so your AI keys were not put back. Restart Cadence; if it still does not open, restore a snapshot under Settings → Backup & recovery.',
            ),
          );
          return;
        }
        // The backup carries no AI keys: put back the ones this device had (same address only).
        const loaded = getLatestSnapshot();
        const withKeys = restoreAiSecrets(loaded, keysBefore);
        if (JSON.stringify(withKeys.aiSettings) !== JSON.stringify(loaded.aiSettings)) {
          const kept = await importWorkspace(withKeys);
          if (!kept.ok) {
            toast.showWarning(
              t('AI keys not restored'),
              t('The backup was restored, but your AI keys could not be put back. Enter them again in Settings → AI Assistant.'),
            );
          }
        }
        const outcome = describeRestoreOutcome(r);
        const detail = `${r.importedFrom ? t('Restored from {source}.', { source: r.importedFrom }) : t('Workspace restored.')} ${outcome.detail}`.trim();
        noteIfNotesRecoveryForeign();
        if (outcome.incomplete) toast.showWarning(t('Backup imported, but incomplete'), detail);
        else toast.showSuccess(t('Backup imported'), detail);
      });
      else toast.showError(t('Import failed'), r?.error ?? t('Could not read backup folder.'));
    } catch (err) {
      toast.showError(t('Import failed'), err instanceof Error ? err.message : t('Could not read backup folder.'));
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <PreferencesShell
      title={t('Settings')}
      lead={
        isElectron
          ? t(
              'Preferences for this device — appearance, security, backups, and integrations. Your notes stay in your workspace file; look-and-feel stays local.',
            )
          : t(
              'Preferences for this browser — appearance, account, backups, and integrations. Your workspace is stored in this browser; look-and-feel stays local.',
            )
      }
      panels={[
        {
          id: 'appearance',
          content: <AppearanceSettingsSection />,
        },
        {
          id: 'sidebar',
          content: <SidebarSettingsSection />,
        },
        {
          id: 'account',
          content: (
            <>
              <EarlierPasswordCard />
              <StaySignedInSection />
              <AccountRecoverySection />
              {isElectron ? (
                <CollapsibleCard
                  id="pin"
                  title={t('PIN protection')}
                  badge={pinEnabled ? tc('pin', 'Enabled') : tc('pin', 'Disabled')}
                >
                  <p className="muted">
                    {tx(
                      "Adds a quick lock screen when Cadence starts and when you choose <em>Lock now</em>. Useful when you step away from your desk so a passer-by can't open the app and read 1:1 notes.",
                      { em: (c) => <em>{c}</em> },
                    )}
                  </p>
                  <p className="muted small">
                    {t(
                      'The PIN is independent of your account password. Your data file is already encrypted at rest with a key derived from the account password — the PIN is purely a UI barrier in front of the unlocked workspace.',
                    )}
                  </p>
                  <p className="muted small">{t('Status: {status}', { status: pinEnabled ? tc('pin', 'Enabled') : tc('pin', 'Disabled') })}</p>
                  {pinEnabled ? (
                    <div className="row" style={{ marginTop: 8 }}>
                      <Button
                        type="button"
                        variant="secondary"
                        icon={<IcLock size={17} />}
                        onClick={() => lockSession()}
                      >
                        {t('Lock now')}
                      </Button>
                      <span className="muted small">
                        {t('Returns you to the PIN screen without quitting the app.')}
                      </span>
                    </div>
                  ) : null}
                  {!pinEnabled ? (
                    <form
                      className="row"
                      style={{ marginTop: 10, flexDirection: 'column', alignItems: 'stretch' }}
                      onSubmit={async (e: FormEvent) => {
                        e.preventDefault();
                        const a = newPin.trim();
                        const b = newPin2.trim();
                        if (a.length < 4 || a !== b) {
                          toast.showError(
                            t('Invalid PIN'),
                            t('It must be at least 4 characters and both fields must match.'),
                          );
                          return;
                        }
                        const r = await window.cadence?.authSetPin?.({ pin: a, accountPassword: pinPassword });
                        setPinPassword('');
                        if (r?.ok) {
                          setNewPin('');
                          setNewPin2('');
                          await refreshSession();
                          toast.showSuccess(
                            t('PIN saved'),
                            t('It’ll appear at next launch or when you click “Lock now”. Forgot it later? Reset from the lock screen with your account password.'),
                          );
                        } else {
                          toast.showError(t('Could not save PIN'), r?.error);
                        }
                      }}
                    >
                      <input
                        className="input"
                        type="password"
                        aria-label={t('New PIN')}
                        placeholder={t('New PIN')}
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value)}
                      />
                      <input
                        className="input"
                        type="password"
                        aria-label={t('Confirm PIN')}
                        placeholder={t('Confirm PIN')}
                        value={newPin2}
                        onChange={(e) => setNewPin2(e.target.value)}
                      />
                      <input
                        className="input"
                        type="password"
                        aria-label={t('Account password (to create a PIN)')}
                        placeholder={t('Account password')}
                        value={pinPassword}
                        onChange={(e) => setPinPassword(e.target.value)}
                      />
                      <Button type="submit" variant="primary" icon={<IcLock size={17} />}>
                        {t('Create PIN')}
                      </Button>
                    </form>
                  ) : (
                    <form
                      className="row"
                      style={{ marginTop: 10, flexDirection: 'column', alignItems: 'stretch' }}
                      onSubmit={async (e: FormEvent) => {
                        e.preventDefault();
                        const r = await window.cadence?.authClear?.({ pin: clearPin.trim() });
                        if (r?.ok) {
                          setClearPin('');
                          await refreshSession();
                          toast.showSuccess(
                            t('PIN removed'),
                            t('The lock screen will no longer appear at launch.'),
                          );
                        } else {
                          toast.showError(r?.lockedOut ? t('Too many attempts') : t('Incorrect PIN'), r?.error);
                        }
                      }}
                    >
                      <input
                        className="input"
                        type="password"
                        aria-label={t('Current PIN (to remove)')}
                        placeholder={t('Current PIN (to remove)')}
                        value={clearPin}
                        onChange={(e) => setClearPin(e.target.value)}
                      />
                      <Button type="submit" variant="danger" icon={<IcTrash size={17} />}>
                        {t('Remove PIN protection')}
                      </Button>
                    </form>
                  )}
                </CollapsibleCard>
              ) : null}
            </>
          ),
        },
        {
          id: 'data',
          description: isElectron ? undefined : t('Export, import, and browser storage.'),
          content: (
            <>
              <BackupsRecoverySection
                canExport={features.dataExport}
                exportOffBy={
                  features.dataExport
                    ? undefined
                    : managed
                      ? t('your organization')
                      : t('the app profile ({profile})', { profile: resolveAppProfileLabel(features, managed, source).label })
                }
                importBusy={importBusy || transfer.busy}
                onSetImportBusy={setImportBusy}
                onExportBackup={() => void transfer.exportBackup()}
                onImportBackup={() => {
                  // The desktop app opens its own file dialog; a browser needs the file input.
                  if (window.cadence?.backupArchiveOpen) void transfer.startImport();
                  else fileRef.current?.click();
                }}
                onExportJson={() => void exportJson()}
                onExportFolder={() => void exportFullBundle()}
                onImportFolder={() => void importFullBundle()}
                webStatus={
                  isElectron ? undefined : (
                    <WebBackupStatus
                      userId={user?.id}
                      workspaceEmpty={data.notes.length + data.todoItems.length + data.items.length === 0}
                    />
                  )
                }
                fileInput={
                  <input
                    ref={fileRef}
                    type="file"
                    accept="application/json,.json,application/zip,.zip"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      await transfer.startImport(f);
                    }}
                  />
                }
              />
              {transfer.dialog ? (
                <BackupImportDialog
                  preview={transfer.dialog.preview}
                  current={transfer.dialog.current}
                  hasSafetyCopy={transfer.dialog.hasSafetyCopy}
                  busy={transfer.busy}
                  onConfirm={(mode) => void transfer.confirmImport(mode)}
                  onCancel={transfer.cancelImport}
                />
              ) : null}
              <StorageCacheSection />
              <SaveDiagnosticsSection />
              {isElectron ? null : <DesktopOnlyNote />}
            </>
          ),
        },
        {
          id: 'integrations',
          description: isElectron ? undefined : t('AI assistant and browser reminders.'),
          content: (
            <>
              {features.ai ? <AISettingsSection /> : null}
              {features.agentAccess && agentAccessAvailable() ? <AgentAccessSettings /> : null}
              <CollapsibleCard id="reminders" title={t('Reminders')} defaultOpen={false}>
                <RemindersSettingsSection />
              </CollapsibleCard>
            </>
          ),
        },
        {
          id: 'background',
          visible: backgroundPlatform !== null,
          description:
            backgroundPlatform === 'linux'
              ? t('Tray icon, running in the background, and launching at login.')
              : undefined,
          content: backgroundPlatform ? <BackgroundSettingsSection platform={backgroundPlatform} /> : null,
        },
        {
          id: 'shortcuts',
          content: <ShortcutsSettingsSection />,
        },
        {
          id: 'about',
          description: isElectron ? undefined : t('App profile, version, privacy, and the user guide.'),
          content: (
            <>
              <AppProfileSection
                features={features}
                managed={managed}
                source={source}
                setPreset={setPreset}
              />
              {isElectron ? (
                <CollapsibleCard
                  id="version"
                  title={t('Application version')}
                  defaultOpen={false}
                  badge={formatAppVersion(appVersion).label}
                >
                  <AppVersionDetails appVersion={appVersion} schemaVersion={data.version} />
                  <div className="row" style={{ marginTop: 12 }}>
                    <WhatsNewButton appVersion={appVersion} />
                  </div>
                </CollapsibleCard>
              ) : (
                <WebVersionCard schemaVersion={data.version} />
              )}
              <CollapsibleCard id="user-guide" title={t('User guide')} defaultOpen={false}>
                <p className="muted">
                  {t(
                    'Step-by-step help for daily use, backups, recovery codes, and moving data between devices. Nothing leaves your device unless you choose.',
                  )}
                </p>
                <div className="row" style={{ marginTop: 12 }}>
                  <Button
                    type="button"
                    variant="secondary"
                    icon={<IcHelpCircle size={17} />}
                    onClick={() => navigate('/guide')}
                  >
                    {t('Open user guide')}
                  </Button>
                </div>
              </CollapsibleCard>
              {features.updateCheck && isElectron ? (
                <>
                  <CollapsibleCard
                    id="updates"
                    title={t('Auto updates (GitHub Releases)')}
                    defaultOpen={false}
                  >
                    <p className="muted">
                      {t(
                        'When the packaged app launches, it checks GitHub Releases for a newer version. You can also check on demand below — a dialog will guide you through download and restart.',
                      )}
                    </p>
                    <div className="row" style={{ marginTop: 12 }}>
                      <Button
                        type="button"
                        variant="secondary"
                        icon={<IcRefresh size={17} />}
                        onClick={() => setUpdaterOpen(true)}
                      >
                        {t('Check for updates')}
                      </Button>
                    </div>
                    <UpdateChannelChoice />
                  </CollapsibleCard>
                  <UpdaterDialog open={updaterOpen} onClose={() => setUpdaterOpen(false)} />
                </>
              ) : null}
            </>
          ),
        },
      ]}
    />
  );
}

type UpdaterPhase =
  | { kind: 'checking'; attempt?: number }
  | { kind: 'available'; version?: string }
  | { kind: 'downloading'; percent: number; transferred: number; total: number }
  | { kind: 'downloaded'; version?: string }
  | { kind: 'not-available'; version?: string }
  | { kind: 'dev' }
  | { kind: 'unsupported' }
  | { kind: 'error'; message?: string };

/** How many times the initial check auto-retries before showing an error. */
const UPDATE_CHECK_MAX_ATTEMPTS = 3;

export function UpdaterDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { flushPendingSave } = useAppData();
  const [phase, setPhase] = useState<UpdaterPhase>({ kind: 'checking' });
  const [installing, setInstalling] = useState(false);
  const toast = useToast();
  // Set by the effect while the dialog is open; lets the "Try again" button
  // restart the whole check (with a fresh retry budget) from render scope.
  const restartRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!open) return;
    const api = window.cadence;
    if (!api?.onUpdaterEvent || !api?.checkForUpdates) {
      setPhase({ kind: 'unsupported' });
      return;
    }

    let attempt = 0;
    // Once the flow reaches a real result (available/downloading/…), a later
    // error is a genuine download error — surface it instead of retrying.
    let progressed = false;
    let handled = false;
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const failOrRetry = (message?: string) => {
      if (disposed || handled) return;
      handled = true;
      if (!progressed && attempt < UPDATE_CHECK_MAX_ATTEMPTS - 1) {
        attempt += 1;
        setPhase({ kind: 'checking', attempt });
        retryTimer = setTimeout(() => {
          handled = false;
          start();
        }, 1200 * attempt);
      } else {
        setPhase({ kind: 'error', message });
      }
    };

    const start = () => {
      if (disposed) return;
      handled = false;
      setPhase(attempt > 0 ? { kind: 'checking', attempt } : { kind: 'checking' });
      setInstalling(false);
      void (async () => {
        try {
          const r = await api.checkForUpdates?.();
          if (r && !r.ok) {
            if (r.reason === 'dev') {
              handled = true;
              setPhase({ kind: 'dev' });
            } else {
              failOrRetry(r.error || t('Update check failed.'));
            }
          }
        } catch (err) {
          failOrRetry(err instanceof Error ? err.message : String(err));
        }
      })();
    };

    const off = api.onUpdaterEvent((e) => {
      if (disposed) return;
      switch (e.status) {
        case 'checking':
          // Preserve any retry-attempt label already set by `start`.
          break;
        case 'available':
          progressed = true;
          handled = true;
          setPhase({ kind: 'available', version: e.version });
          break;
        case 'downloading':
          progressed = true;
          handled = true;
          setPhase({
            kind: 'downloading',
            percent: e.percent,
            transferred: e.transferred,
            total: e.total,
          });
          break;
        case 'downloaded':
          progressed = true;
          handled = true;
          setPhase({ kind: 'downloaded', version: e.version });
          break;
        case 'not-available':
          progressed = true;
          handled = true;
          setPhase({ kind: 'not-available', version: e.version });
          break;
        case 'error':
          if (progressed) setPhase({ kind: 'error', message: e.message });
          else failOrRetry(e.message);
          break;
      }
    });

    restartRef.current = () => {
      if (retryTimer) clearTimeout(retryTimer);
      attempt = 0;
      progressed = false;
      handled = false;
      start();
    };

    start();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      restartRef.current = null;
      off?.();
    };
  }, [open]);

  if (!open) return null;

  const installNow = async () => {
    setInstalling(true);
    try {
      await flushPendingSave();
    } catch {
      // The app restarts into the new version; do not start that over edits that are not on disk.
      setInstalling(false);
      toast.showError(
        t('Update not installed'),
        t('Your latest changes could not be saved, so the update was not started. Try again in a moment.'),
      );
      return;
    }
    const r = await window.cadence?.installUpdate?.();
    if (!r?.ok) {
      setInstalling(false);
      toast.showError(t('Could not install the update'), r?.error);
    }
  };

  const updaterFooter =
    phase.kind === 'downloaded' ? (
      <AppModalActions
        onCancel={onClose}
        onConfirm={() => void installNow()}
        cancelLabel={t('Later')}
        confirmLabel={installing ? t('Installing…') : t('Install & restart')}
        confirmDisabled={installing}
        cancelDisabled={installing}
        busy={installing}
      />
    ) : phase.kind === 'error' ? (
      <AppModalActions
        onCancel={onClose}
        onConfirm={() => restartRef.current?.()}
        cancelLabel={t('Close')}
        confirmLabel={t('Try again')}
      />
    ) : phase.kind === 'not-available' ||
      phase.kind === 'dev' ||
      phase.kind === 'unsupported' ? (
      <div className="app-modal__actions">
        <button type="button" className="app-modal__btn-confirm" onClick={onClose}>
          {t('OK')}
        </button>
      </div>
    ) : undefined;

  return (
    <AppModal
      title={t('App update')}
      onClose={onClose}
      size="sm"
      className="updater-backdrop"
      footer={updaterFooter}
    >
      {phase.kind === 'checking' && (
        <p className="muted">
          {phase.attempt
            ? t('Connection hiccup — retrying… (attempt {n} of {max})', {
                n: phase.attempt + 1,
                max: UPDATE_CHECK_MAX_ATTEMPTS,
              })
            : t('Checking GitHub Releases for a newer version…')}
        </p>
      )}

      {phase.kind === 'available' && (
        <>
          <p>
            {phase.version
              ? tx('A newer version (<b>{version}</b>) is available. Downloading now…', {
                  b: (c) => <strong>{c}</strong>,
                  version: formatAppVersion(phase.version).label,
                })
              : t('A newer version is available. Downloading now…')}
          </p>
          <div className="progress" style={{ width: '100%' }}>
            <div className="progress__bar" style={{ width: '6%' }} />
          </div>
        </>
      )}

      {phase.kind === 'downloading' && (
        <>
          <p>{t('Downloading the update…')}</p>
          <div className="progress" style={{ width: '100%' }}>
            <div className="progress__bar" style={{ width: `${Math.max(2, Math.round(phase.percent))}%` }} />
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>
            {tc('update-progress', '{n}%', { n: Math.round(phase.percent) })}
            {phase.total > 0
              ? ` · ${(phase.transferred / 1024 / 1024).toFixed(1)} / ${(phase.total / 1024 / 1024).toFixed(1)} MB`
              : ''}
          </p>
        </>
      )}

      {phase.kind === 'downloaded' && (
        <>
          <p>
            {phase.version
              ? tx('Update <b>{version}</b> is ready to install.', {
                  b: (c) => <strong>{c}</strong>,
                  version: formatAppVersion(phase.version).label,
                })
              : t('Update is ready to install.')}
          </p>
          <p className="muted small">
            {t('The app will quit, swap in the new version, and relaunch automatically.')}
          </p>
        </>
      )}

      {phase.kind === 'not-available' && (
        <p>
          {phase.version
            ? tx("You're on the latest version (<b>{version}</b>).", {
                b: (c) => <strong>{c}</strong>,
                version: formatAppVersion(phase.version).label,
              })
            : t("You're on the latest version.")}
        </p>
      )}

      {phase.kind === 'dev' && (
        <>
          <p>{t('Update checks are disabled in development mode.')}</p>
          <p className="muted small">
            {t('Run a packaged build to receive auto-updates from GitHub Releases.')}
          </p>
        </>
      )}

      {phase.kind === 'unsupported' && <p>{t('Auto-updates are only available in the packaged desktop app.')}</p>}

      {phase.kind === 'error' && (
        <>
          <p>{t("We couldn't reach the update server.")}</p>
          <p className="muted small">
            {t(
              'Please check your internet connection and try again. Your app keeps working normally in the meantime, and it will check again automatically the next time you open it.',
            )}
          </p>
          {phase.message ? (
            <details style={{ marginTop: 8 }}>
              <summary className="muted small" style={{ cursor: 'pointer' }}>
                {t('Technical details')}
              </summary>
              <pre
                className="pre"
                style={{ whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto', marginTop: 6 }}
              >
                {phase.message}
              </pre>
            </details>
          ) : null}
        </>
      )}
    </AppModal>
  );
}

/**
 * Bring-your-own-key AI settings. The key lives in AppData (encrypted at rest
 * in Electron, plaintext in PWA localStorage — we say so explicitly). We never
 * proxy through any of our own servers.
 */
export function AISettingsSection() {
  const { data, updateAISettings } = useAppData();
  const ai = data.aiSettings;
  const isDesktop = typeof window !== 'undefined' && !!window.cadence;
  const hostedAllowed = hostedProvidersAllowed();
  const defaultOff = isDefaultTurnedOff(ai);
  // Without hosted providers the form is for a gateway only. A key and model saved for anything else are not shown in
  // it, so they cannot be sent to the gateway by mistake.
  const formSaved =
    ai && !hostedAllowed && ai.provider !== 'gateway'
      ? { ...ai, provider: undefined, apiKey: undefined, model: undefined, embeddingModel: undefined }
      : ai;
  const extrasFull = defaultOff && (ai?.connections?.length ?? 0) >= MAX_AI_CONNECTIONS;
  const resolved = resolveConnection(ai, 'content', '');
  return (
    <CollapsibleCard
      id="ai"
      title={
        <>
          <IcSparkles size={17} /> {t('AI Assistant')}
        </>
      }
      defaultOpen={false}
      badge={
        resolved.ok
          ? tc('ai', 'Connected')
          : resolved.reason === 'provider-off'
            ? tc('ai', 'Turned off')
            : tc('ai', 'Not connected')
      }
    >
      <p className="muted">
        {hostedAllowed
          ? t('Connect an AI provider or your own AI gateway and AI buttons appear on your notes and tasks. Nothing is sent until you press one.')
          : t('Connect your own AI gateway and AI buttons appear on your notes and tasks. Nothing is sent until you press one.')}
      </p>
      <HostedProvidersOff />
      <ConnectionForm
        saved={formSaved}
        savedCapabilities={defaultOff ? undefined : ai?.defaultMeta?.capabilities}
        // The turned-off connection has its own Remove above; this form never removes it.
        canRemove={defaultOff ? false : ai?.apiKey ? true : undefined}
        saveBlocked={extrasFull}
        onSave={(patch) => {
          // Permission to receive people data and a probe result describe a destination. A new
          // provider or address is a different destination; a new model or format invalidates
          // the probe only.
          const providerChanged = (patch.provider ?? '') !== (ai?.provider ?? '');
          const addressChanged = 'baseUrl' in patch && (patch.baseUrl ?? '') !== (ai?.baseUrl ?? '');
          const modelChanged = (patch.model ?? '') !== (ai?.model ?? '');
          const formatChanged = 'gatewayFormat' in patch && (patch.gatewayFormat ?? '') !== (ai?.gatewayFormat ?? '');
          const destinationChanged = providerChanged || addressChanged;
          const probeStale = destinationChanged || modelChanged || formatChanged;
          // A hosted connection that is turned off keeps its key: it moves to the extra connections.
          const kept = turnedOffDefaultAsExtra(ai, globalThis.crypto.randomUUID());
          updateAISettings({
            ...patch,
            ...(kept ? { connections: [...(ai?.connections ?? []), kept] } : {}),
            ...(probeStale
              ? {
                  defaultMeta: {
                    ...(destinationChanged ? { allowPeopleData: undefined } : {}),
                    ...(kept ? { name: undefined } : {}),
                    capabilities: [],
                    probedAt: undefined,
                    jsonOverride: undefined,
                  },
                }
              : {}),
          });
        }}
        onRemove={(patch) =>
          updateAISettings({
            ...patch,
            // An older version drops `aiSettings` when none of ITS known fields is set, and with it
            // every extra connection. While extras exist, keep the (default) API format as a marker.
            ...(ai?.connections?.length ? { gatewayFormat: 'openai-chat' as const } : {}),
            // The default connection's own metadata goes with it; extra connections stay.
            defaultMeta: NO_DEFAULT_META,
          })
        }
        onProbed={(meta) => updateAISettings({ defaultMeta: meta })}
      />
      {extrasFull ? (
        <p className="small">
          {t('You have the most connections Cadence keeps ({max}). Remove one to add your gateway.', { max: MAX_AI_CONNECTIONS })}
        </p>
      ) : null}
      <AiConnectionsSettings />
      <p className="muted small">
        {isDesktop
          ? t('Your key is stored encrypted on this device.')
          : t('Your key is stored in this browser, not encrypted. Use one with a low spending limit.')}
      </p>
    </CollapsibleCard>
  );
}

// ---------- Backups & Recovery -----------------------------------------------
//
// Lists every place on disk where the user's data might still be (live file,
// rolling backups, legacy single-user file, orphaned per-user files from a
// previous account UUID). Lets the user preview a candidate and restore it
// into the live file. Every restore takes a "pre-restore" snapshot of the
// current state so the operation is itself undoable.

export function BackupsRecoverySection({
  canExport,
  exportOffBy,
  importBusy,
  onSetImportBusy,
  onExportBackup,
  onImportBackup,
  onExportJson,
  onExportFolder,
  onImportFolder,
  fileInput,
  webStatus,
}: {
  canExport: boolean;
  /** Who turned export and import off, for the line shown in their place. */
  exportOffBy?: string;
  importBusy?: boolean;
  onSetImportBusy?: (busy: boolean) => void;
  onExportBackup: () => void;
  onImportBackup: () => void;
  onExportJson: () => void;
  onExportFolder: () => void;
  onImportFolder: () => void;
  fileInput: ReactNode;
  /** Web build only: last-backup line and where the data lives. */
  webStatus?: ReactNode;
}) {
  const { confirm } = useConfirm();
  const toast = useToast();
  const { data, reload, flushPendingSave } = useAppData();
  const platform = backupPlatform();
  const isElectron = platform === 'desktop';
  const [sources, setSources] = useState<DataSources | null>(null);
  const [selectedBackupPath, setSelectedBackupPath] = useState<string | null>(null);
  const [mirrorPrefs, setMirrorPrefs] = useState<DailyBackupMirrorPrefs | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const snapshotKeep = useSnapshotKeep();

  const supportsDailyMirror =
    isElectron && typeof window !== 'undefined' && !!window.cadence?.backupMirrorGet;

  const refreshMirror = async () => {
    if (!supportsDailyMirror) return;
    try {
      const r = await window.cadence!.backupMirrorGet!();
      if (r.prefs) setMirrorPrefs(r.prefs);
    } catch (err) {
      console.warn('[cadence] backupMirrorGet failed', err);
    }
  };

  const refresh = async () => {
    if (!isElectron) return;
    setBusy(true);
    try {
      const r = await window.cadence!.dataListSources!();
      setSources(r);
      setSelectedBackupPath((prev) => {
        if (prev && r.backups.some((b) => b.path === prev)) return prev;
        return r.backups[0]?.path ?? null;
      });
      await refreshMirror();
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof Error ? err.message : t('Could not load snapshots.') });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void refresh();
    if (!window.cadence?.onSaveError) return;
    const off = window.cadence.onSaveError((e) => setSaveError(e));
    return off;
  }, []);

  // A daily backup runs in the background (start, wake, focus, timer), so the "last backup" line is
  // refreshed while this page is open instead of staying as it was when the page loaded.
  const refreshMirrorRef = useRef(refreshMirror);
  refreshMirrorRef.current = refreshMirror;
  const watchingMirror = supportsDailyMirror && !!mirrorPrefs?.mirrorDir;
  useEffect(() => {
    if (!watchingMirror) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void refreshMirrorRef.current();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [watchingMirror]);

  const restore = async (filePath: string, label: string) => {
    if (busy || importBusy) return;
    if (
      !(await confirm({
        title: t('Restore from "{name}"?', { name: label }),
        description: t('Your current data will be snapshotted first so you can undo this.'),
        confirmLabel: tc('backup', 'Restore'),
        danger: true,
      }))
    ) {
      return;
    }
    setBusy(true);
    onSetImportBusy?.(true);
    setMsg(null);
    await replacingWorkspace(() => runRestore(filePath, label));
  };

  const runRestore = async (filePath: string, label: string) => {
    // Capture the *target snapshot's* counts before we run the restore so
    // we can tell the user exactly what they'll see after reload. This
    // turns the previously silent "I clicked restore and nothing visibly
    // happened" into a concrete confirmation:
    //   "Restored: 3 teams, 12 tasks, 5 notes."
    const targetSnapshot = sources?.backups.find((b) => b.path === filePath)
      || (sources?.live?.path === filePath ? sources.live : null)
      || (sources?.legacy?.path === filePath ? sources.legacy : null)
      || sources?.otherUsers.find((o) => o.path === filePath)
      || null;
    const c = targetSnapshot?.counts;
    const restoredShapeText = c
      ? `${tn(c.teams ?? 0, '{n} team', '{n} teams')}, ` +
        `${tn(c.todoItems ?? 0, '{n} task', '{n} tasks')}, ` +
        `${tn(c.notes ?? 0, '{n} note', '{n} notes')}` +
        (c.todoGroupsArchived
          ? ` ${tn(c.todoGroupsArchived, '({n} archived list)', '({n} archived lists)')}`
          : '')
      : '';
    try {
      try {
        try {
          await flushPendingSave();
        } catch (err) {
          // Restoring replaces the workspace, which is how a blocked one is cleared.
          if (!isPersistBlockedError(err)) throw err;
        }
        await prepareForRemoteApply();
      } catch {
        // Restoring replaces the workspace and drops edits that never reached disk.
        setMsg({ kind: 'error', text: t('Your latest changes could not be saved, so nothing was restored. Try again in a moment.') });
        return;
      }
      const r = await window.cadence!.dataRestoreFromSource!({ filePath });
      if (r.ok) {
        // Successful restore means the file is now consistent with the
        // session — any earlier save error (e.g. "refusing to overwrite an
        // undecipherable file" banner left over from before the user
        // re-authenticated) is no longer relevant. Clear it so the user
        // doesn't see "error" + "success" stacked, which was the source
        // of the "uyarı çıktı ama data yüklemiş" confusion.
        setSaveError(null);
        const headline = t('Restored from {source}.', { source: r.restoredFrom ?? label });
        const outcome = describeRestoreOutcome(r);
        const loaded = restoredShapeText
          ? `${headline} ${t('Loaded: {summary}.', { summary: restoredShapeText })}`
          : `${headline} ${t('Reloading…')}`;
        setMsg({ kind: outcome.incomplete ? 'error' : 'ok', text: `${loaded} ${outcome.detail}`.trim() });
        await reload({ afterExternalReplace: true });
        await refresh();
      } else {
        setMsg({ kind: 'error', text: r.error || t('Restore failed.') });
      }
    } catch (err) {
      setMsg({ kind: 'error', text: String(err) });
    } finally {
      onSetImportBusy?.(false);
      setBusy(false);
    }
  };

  const openFolder = async () => {
    await window.cadence?.openUserDataFolder?.();
  };

  const totalSnapshots = sources?.backups.length ?? 0;
  const liveCounts = sources?.live?.counts;
  const liveSummary = liveCounts
    ? `${tn(liveCounts.teams ?? 0, '{n} team', '{n} teams')}, ` +
      `${tn(liveCounts.todoItems ?? 0, '{n} task', '{n} tasks')}, ` +
      `${tn(liveCounts.notes ?? 0, '{n} note', '{n} notes')}`
    : null;
  const hasLegacy =
    !!sources?.legacy && (sources.legacy.bytes ?? 0) > 0;

  return (
    <CollapsibleCard
      id="backups"
      title={t('Backup & recovery')}
      defaultOpen={false}
      badge={isElectron && sources ? tn(totalSnapshots, '{n} snapshot', '{n} snapshots') : undefined}
    >
      {canExport ? (
        <>
          <div className="backup-platform">
            <span className="backup-platform__badge">{backupPlatformLabel(platform)}</span>
            <p className="muted small backup-platform__lead">
              {isElectron ? (
                tx(
                  'One file with <b>everything</b>: notes, tasks, teams, settings, all images and files, and note version history. Use it as a safety copy, to move to a new computer, or to bring your data into another account.',
                  { b: (c) => <strong>{c}</strong> },
                )
              ) : (
                tx(
                  'One file with your <b>notes, tasks, settings, images and files</b>. Use it as a safety copy or to move to another device.',
                  { b: (c) => <strong>{c}</strong> },
                )
              )}
            </p>
            {isElectron ? null : webStatus}
            <div className="backup-platform__actions">
              <Button
                type="button"
                variant="primary"
                icon={<IcDownload size={17} />}
                title={t('Save everything into one .zip file')}
                onClick={onExportBackup}
                disabled={importBusy}
              >
                {platform === 'mobile' ? t('Download backup') : t('Export backup')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                icon={<IcUpload size={17} />}
                title={t('Choose a backup file, then decide to add it or replace what is here')}
                onClick={onImportBackup}
                disabled={importBusy}
              >
                {t('Import backup')}
              </Button>
              {fileInput}
            </div>
            <p className="muted small">
              {tx(
                'Importing shows what is inside first, then asks whether to <b>add</b> it to what is here or <b>replace</b> what is here.',
                { b: (c) => <strong>{c}</strong> },
              )}
            </p>
            <p className="muted small">
              {BACKUP_NOT_ENCRYPTED_NOTE} {t('AI API keys are never included; importing keeps the keys this device already has.')}
            </p>
            <details className="backup-platform__advanced">
              <summary className="small">{t('Advanced')}</summary>
              {isElectron ? (
                <>
                  <p className="muted small">
                    {tx(
                      'A <b>folder</b> backup holds the same things as separate files. Use it for very large libraries that do not fit in one .zip, or to import a folder made by an older version.',
                      { b: (c) => <strong>{c}</strong> },
                    )}
                  </p>
                  <div className="backup-platform__actions">
                    <Button type="button" variant="secondary" icon={<IcDownload size={17} />} onClick={onExportFolder} disabled={importBusy}>
                      {t('Export as a folder')}
                    </Button>
                    <Button type="button" variant="secondary" icon={<IcUpload size={17} />} onClick={onImportFolder} disabled={importBusy}>
                      {t('Import a backup folder')}
                    </Button>
                  </div>
                </>
              ) : null}
              <p className="muted small">
                {tx(
                  '<b>Text-only JSON</b> has notes and tasks but no images and no version history. Useful for a quick copy or debugging.',
                  { b: (c) => <strong>{c}</strong> },
                )}
              </p>
              <div className="backup-platform__actions">
                <Button type="button" variant="secondary" icon={<IcDownload size={17} />} onClick={onExportJson}>
                  {t('Export JSON')}
                </Button>
              </div>
            </details>
          </div>
        </>
      ) : (
        <p className="muted small">
          {t('Export and Import are turned off by {who}.', { who: exportOffBy ?? t('the app profile') })}
        </p>
      )}

      {isElectron ? (
        <>
          <p className="muted small" style={{ marginBottom: 12 }}>
            {t(
              'Cadence saves automatic snapshots at launch, sign-in, and before each save — workspace text, images, and note history. Restoring puts that full set back; your current state is snapshotted first so you can undo.',
            )}
            {liveSummary ? (
              <>
                {' '}
                {tx('<b>Current workspace:</b> {summary}.', { b: (c) => <strong>{c}</strong>, summary: liveSummary })}
              </>
            ) : null}
          </p>

          {supportsDailyMirror && canExport ? (
            <div className="backup-daily-mirror">
              <h3 className="backup-daily-mirror__title">{t('Daily full backup folder')}</h3>
              <p className="muted small backup-daily-mirror__lead">
                {tx(
                  'Optional. In-app snapshots keep working as before. If you choose a folder, Cadence also writes one <b>full export</b> there per day (data, images, note history) — so a copy survives even if the app is removed. Files are <b>readable on disk</b> (same as Export full backup) — pick a private folder. Older daily folders are pruned automatically (see below). Restore with <b>Import backup folder</b>.',
                  { b: (c) => <strong>{c}</strong> },
                )}
              </p>
              {mirrorPrefs?.mirrorDir ? (
                <p className="small backup-daily-mirror__path" title={mirrorPrefs.mirrorDir}>
                  {tx('<b>Folder:</b> {path}', { b: (c) => <strong>{c}</strong>, path: mirrorPrefs.mirrorDir })}
                </p>
              ) : (
                <p className="muted small">{t('No folder selected — daily off-app backup is off.')}</p>
              )}
              {mirrorPrefs?.lastOkAt ? (
                <p className="muted small">
                  {mirrorPrefs.lastDailyDate
                    ? t('Last daily backup: {when} ({date}).', {
                        when: formatRelativeTime(mirrorPrefs.lastOkAt),
                        date: mirrorPrefs.lastDailyDate,
                      })
                    : t('Last daily backup: {when}.', { when: formatRelativeTime(mirrorPrefs.lastOkAt) })}
                </p>
              ) : null}
              {mirrorPrefs?.lastError ? (
                <p className="small backup-daily-mirror__error" role="alert">
                  {t('Last attempt failed: {error}', { error: mirrorPrefs.lastError })}
                </p>
              ) : null}
              <div className="backup-platform__actions">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || importBusy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const r = await window.cadence!.backupMirrorChooseDir!();
                      if (r.canceled) return;
                      if (!r.ok) {
                        toast.showError(t('Daily backup'), r.error || t('Could not set folder.'));
                        return;
                      }
                      if (r.prefs) setMirrorPrefs(r.prefs);
                                      toast.showSuccess(t('Daily backup folder set'), t('The first full backup is starting now; after that one runs per day.'));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {mirrorPrefs?.mirrorDir ? t('Change folder') : t('Choose folder')}
                </Button>
                {mirrorPrefs?.mirrorDir ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy || importBusy || !data}
                      onClick={async () => {
                        if (!data) return;
                        // No renderer-side refusal here: when this screen could not open the workspace, the main
                        // process decides. It backs up the file on disk if it can read it, and refuses (with its own
                        // message) if it cannot; it never uses this screen's copy when a file exists.
                        setBusy(true);
                        try {
                          try {
                            await flushPendingSave();
                          } catch {
                            toast.showError(t('Daily backup'), t('Your latest changes could not be saved, so no backup was written.'));
                            return;
                          }
                          const r = await window.cadence!.backupMirrorRunNow!(data);
                          if (r.prefs) setMirrorPrefs(r.prefs);
                          if (!r.ok) {
                            toast.showError(t('Daily backup'), r.error || t('Backup failed.'));
                            return;
                          }
                          toast.showSuccess(t('Daily backup written'), r.path || t('Folder updated.'));
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {t('Backup now')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy || importBusy}
                      onClick={async () => {
                        if (
                          !(await confirm({
                            title: t('Stop daily folder backups?'),
                            description: t('In-app automatic snapshots are unchanged. Existing files in the folder are not deleted.'),
                            confirmLabel: t('Clear folder setting'),
                          }))
                        ) {
                          return;
                        }
                        setBusy(true);
                        try {
                          const r = await window.cadence!.backupMirrorClearDir!();
                          if (!r.ok) {
                            toast.showError(t('Daily backup'), r.error || t('Could not clear setting.'));
                            return;
                          }
                          if (r.prefs) setMirrorPrefs(r.prefs);
                          toast.showSuccess(t('Daily backup folder cleared'), t('Off-app daily backups are off.'));
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {tc('daily-backup', 'Clear')}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {isElectron ? <BackupRetentionSettings /> : null}

          {saveError ? (
        <div
          style={{
            marginBottom: 12,
            padding: '10px 12px',
            border: '1px solid var(--danger)',
            background: 'rgba(220, 38, 38, 0.08)',
            borderRadius: 8,
            color: 'var(--text)',
          }}
        >
          {tx(
            '<b>Heads up:</b> Cadence refused to overwrite your data file because it cannot be decrypted with the current session key. Your data is still on disk — pick a recent backup below and restore it.',
            { b: (c) => <strong>{c}</strong> },
          )}
          <div className="muted small" style={{ marginTop: 4 }}>
            {t('Reason: {reason}', { reason: saveError.reason ?? tc('save-error', 'unknown') })}
            {saveError.error ? ` — ${saveError.error}` : ''}
          </div>
        </div>
      ) : null}

      <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <Button
          type="button"
          variant="secondary"
          icon={<IcRefresh size={16} />}
          title={t('Reload the snapshot list from disk')}
          onClick={refresh}
          disabled={busy}
        >
          {t('Refresh')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          title={t('Open the Cadence data folder in Finder / Explorer')}
          onClick={openFolder}
        >
          {t('Open data folder')}
        </Button>
      </div>

      {msg ? (
        <p
          className="small"
          style={{
            marginBottom: 12,
            color: msg.kind === 'ok' ? 'var(--ok)' : 'var(--danger)',
          }}
        >
          {msg.text}
        </p>
      ) : null}

      {sources ? (
        <>
          {hasLegacy ? (
            <DataSourceRow
              label={t('Legacy Leeadman data')}
              sub={t('Pre-rename single-user file. Restoring imports it into your current account.')}
              info={sources.legacy}
              onRestore={(f) => restore(f, t('legacy data file'))}
              restoreBusy={busy}
            />
          ) : null}

          {sources.backups.length > 0 ? (
            <div className="backup-snapshots">
              <h3 className="backup-snapshots__title">{t('Automatic snapshots')}</h3>
              <p className="muted small backup-snapshots__lead">
                {tn(
                  sources.backups.length,
                  '{n} local safety copy ({kept}). Pick one to preview or restore — same coverage as a full local backup.',
                  '{n} local safety copies ({kept}). Pick one to preview or restore — same coverage as a full local backup.',
                  { kept: snapshotSafetyNetText(snapshotKeep) },
                )}
              </p>
              <label className="backup-snapshots__picker">
                <span className="backup-snapshots__picker-label">{t('Snapshot')}</span>
                <select
                  className="backup-snapshots__select"
                  value={selectedBackupPath ?? sources.backups[0]?.path ?? ''}
                  onChange={(e) => setSelectedBackupPath(e.target.value)}
                  disabled={busy}
                  aria-label={t('Choose automatic snapshot')}
                >
                  {sources.backups.map((b) => (
                    <option key={b.path} value={b.path}>
                      {formatSnapshotOptionLabel(b)}
                    </option>
                  ))}
                </select>
              </label>
              {(() => {
                const selected =
                  sources.backups.find((b) => b.path === selectedBackupPath) ?? sources.backups[0] ?? null;
                if (!selected) return null;
                return (
                  <DataSourceRow
                    info={selected}
                    label={formatSnapshotKindLabel(selected.name)}
                    sub={`${formatBytes(selected.bytes)} · ${formatRelativeTime(selected.mtime)}`}
                    onRestore={(f) => restore(f, selected.name)}
                    restoreBusy={busy}
                  />
                );
              })()}
            </div>
          ) : (
            <p className="muted small" style={{ marginTop: 12 }}>
              {t('No automatic snapshots yet. The next save will create one.')}
            </p>
          )}

          {sources.otherUsers.length > 0 ? (
            <>
              <h3 style={{ fontSize: 14, marginTop: 18, marginBottom: 8 }}>{t('Other accounts on this machine')}</h3>
              <p className="muted small" style={{ marginBottom: 8 }}>
                {t('Data files that belong to a different user ID on this computer. Useful if you registered twice by mistake.')}
              </p>
              {sources.otherUsers.map((o) => (
                <DataSourceRow
                  key={o.path}
                  info={o}
                  label={o.name}
                  sub={`${formatBytes(o.bytes)} · ${formatRelativeTime(o.mtime)}`}
                  onRestore={(f) => restore(f, o.name)}
                  restoreBusy={busy}
                />
              ))}
            </>
          ) : null}
        </>
      ) : (
        <p className="muted small">{t('Loading…')}</p>
      )}
        </>
      ) : null}
    </CollapsibleCard>
  );
}

// ────────────────────────────────────────────────────────────────────────
// Storage & cache
// ────────────────────────────────────────────────────────────────────────
// Honest, read-only picture of what Cadence occupies on disk plus a
// **safe** cache-wipe button. The wipe ONLY touches Chromium-managed
// caches (HTTP cache, V8 code cache, GPU/shader caches) — never your
// tasks, notes, AI keys, backups or account list.

function StorageCacheSection() {
  const { confirm } = useConfirm();
  const { data } = useAppData();
  const workspace = useMemo(() => estimateWorkspaceStorage(data), [data]);
  const isElectron =
    typeof window !== 'undefined' && !!window.cadence?.cacheStats && !!window.cadence?.clearChromiumCache;
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [swStatus, setSwStatus] = useState<'idle' | 'reloading'>('idle');
  const snapshotKeep = useSnapshotKeep();

  const refresh = async () => {
    if (!isElectron) return;
    setBusy(true);
    try {
      const r = await window.cadence!.cacheStats!();
      setStats(r);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const clearCache = async () => {
    if (!isElectron) return;
    if (
      !(await confirm({
        title: t('Clear cache?'),
        description: t(
          'Any temporary browser-engine caches on this device will be removed. Tasks, notes, AI keys, backups, and your account list are not affected. The next page load may take a few seconds longer.',
        ),
        confirmLabel: t('Clear cache'),
        danger: true,
      }))
    ) {
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const r = await window.cadence!.clearChromiumCache!();
      if (r.ok) {
        setMsg({
          kind: 'ok',
          text: t('Cleared. Chromium caches now use {size}.', { size: formatBytes(r.chromiumBytes) }),
        });
        await refresh();
      } else {
        setMsg({ kind: 'error', text: r.error || t('Clear failed.') });
      }
    } catch (err) {
      setMsg({ kind: 'error', text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const reloadPwaCache = async () => {
    setSwStatus('reloading');
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      // A clean reload picks up the next-version service worker on its first
      // navigation. We bypass the HTTP cache to be safe.
      window.location.reload();
    } catch {
      setSwStatus('idle');
    }
  };

  return (
    <CollapsibleCard
      id="storage"
      title={t('Storage & cache')}
      defaultOpen={false}
      badge={stats && stats.ok ? formatBytes(stats.totalBytes) : undefined}
    >
      <p className="muted small" style={{ marginBottom: 12 }}>
        {isElectron
          ? t('Workspace size by area, plus disk usage on desktop. Cache buttons never touch your tasks, notes, or backups.')
          : t('Workspace size by area, and how this browser keeps it. Reloading web assets never touches your tasks or notes.')}
      </p>

      <div style={{ marginBottom: 16 }}>
        <p className="small" style={{ margin: '0 0 8px', fontWeight: 600 }}>
          {t('Workspace content')}
        </p>
        <ul className="cache-stats">
          <CacheRow
            label={t('Notes · {n} active', { n: workspace.counts.notes })}
            bytes={workspace.notesBytes}
            hint={t('Unlocked note titles and bodies in the active list.')}
          />
          {workspace.counts.notesArchived > 0 ? (
            <CacheRow
              label={t('Notes · {n} archived', { n: workspace.counts.notesArchived })}
              bytes={workspace.notesArchivedBytes}
              hint={t('Shelved notes — hidden from Active but still in your workspace file.')}
            />
          ) : null}
          <CacheRow
            label={t('To-dos · {n} active', { n: workspace.counts.todoItems })}
            bytes={workspace.todoItemsBytes}
            hint={t('Open and completed tasks in active lists.')}
          />
          {workspace.counts.todoItemsArchived > 0 ? (
            <CacheRow
              label={t('To-dos · {n} archived', { n: workspace.counts.todoItemsArchived })}
              bytes={workspace.todoItemsArchivedBytes}
              hint={t('Shelved tasks — hidden from Active but still in your workspace file.')}
            />
          ) : null}
          <CacheRow
            label={t('Team work · {n} items', { n: workspace.counts.teamItems })}
            bytes={workspace.teamItemsBytes}
            hint={t('Agenda items, goals, and 1:1 notes across teams.')}
          />
          <CacheRow
            label={t('Teams & people')}
            bytes={workspace.teamsAndPeopleBytes}
            hint={t('Team metadata, roster, and profile.')}
          />
          <CacheRow
            label={t('Settings & other')}
            bytes={workspace.otherBytes}
            hint={t('Todo lists, AI settings, utility docs, lock state, reminders.')}
          />
          <CacheRow
            label={t('Workspace JSON total')}
            bytes={workspace.totalBytes}
            emphasis
            hint={t('Sum of the rows above — approximate in-memory size before encryption.')}
          />
        </ul>
      </div>

      {!isElectron ? (
        <>
          <p className="muted small">
            {t("Your workspace is stored in this browser's local storage — the breakdown above reflects your current data size.")}
          </p>
          <WebStorageDurability />
          <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
            <Button
              type="button"
              variant="secondary"
              icon={<IcRefresh size={16} />}
              onClick={() => void reloadPwaCache()}
              disabled={swStatus === 'reloading'}
            >
              {swStatus === 'reloading' ? t('Reloading…') : t('Reload web assets')}
            </Button>
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>
            {t(
              'Use this if the app feels "stuck" on an old version. It re-registers the service worker and refreshes the page; your saved data and AI key are kept.',
            )}
          </p>
        </>
      ) : stats && stats.ok ? (
        <>
          <ul className="cache-stats">
            <CacheRow
              label={t('Encrypted workspace files')}
              bytes={stats.dataFileBytes}
              hint={t('Your workspace on disk (desktop app). Never touched by cache buttons.')}
            />
            {stats.legacyBytes > 0 ? (
              <CacheRow
                label={t('Legacy data file')}
                bytes={stats.legacyBytes}
                hint={t('Pre-accounts era single-user file. Kept until you delete it manually.')}
              />
            ) : null}
            <CacheRow
              label={tn(stats.backupsSelfCount, 'Backups · {n} snapshot', 'Backups · {n} snapshots')}
              bytes={stats.backupsSelfBytes}
              hint={t('Automatic snapshots of data and images — {kept}. Older ones are removed automatically.', {
                kept: snapshotSafetyNetText(snapshotKeep),
              })}
            />
            {'attachmentsSelfBytes' in stats && stats.attachmentsSelfBytes > 0 ? (
              <CacheRow
                label={tn(stats.attachmentsSelfCount, 'Note images and files · {n} file', 'Note images and files · {n} files')}
                bytes={stats.attachmentsSelfBytes}
                hint={t('Images in notes and tasks, and files attached to notes. What you remove frees its space after about a week.')}
              />
            ) : null}
            {stats.backupsAllBytes !== stats.backupsSelfBytes ? (
              <CacheRow
                label={t('Backups (other accounts)')}
                bytes={stats.backupsAllBytes - stats.backupsSelfBytes}
                hint={t('Backups for other accounts that exist on this machine.')}
              />
            ) : null}
            <CacheRow
              label={t('Browser-engine caches (Chromium)')}
              bytes={stats.chromiumBytes}
              hint={t('HTTP / code / GPU / shader caches. Safe to clear; will repopulate as needed.')}
              breakdown={stats.chromiumBreakdown}
            />
            <CacheRow label={t('Total userData folder')} bytes={stats.totalBytes} emphasis hint={stats.userDataPath} />
          </ul>

          {msg ? (
            <div
              className="cache-msg"
              role={msg.kind === 'error' ? 'alert' : 'status'}
              data-kind={msg.kind}
            >
              {msg.text}
            </div>
          ) : null}

          <div className="row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
            <Button type="button" variant="secondary" icon={<IcRefresh size={16} />} onClick={refresh} disabled={busy}>
              {t('Refresh sizes')}
            </Button>
            <Button
              type="button"
              variant="danger"
              icon={<IcTrash size={16} />}
              onClick={() => void clearCache()}
              disabled={busy || stats.chromiumBytes === 0}
              title={stats.chromiumBytes === 0 ? t('Nothing to clear') : undefined}
            >
              {t('Clear browser caches')}
            </Button>
          </div>

          <p className="muted small" style={{ marginTop: 10 }}>
            {tx('Want to browse the folder? Use <b>Backup & recovery → Open data folder</b> above.', {
              b: (c) => <strong>{c}</strong>,
            })}
          </p>
        </>
      ) : stats && !stats.ok ? (
        <p className="muted small" style={{ color: 'var(--danger)' }}>
          {t("Couldn't read sizes: {error}", { error: String(stats.error) })}
        </p>
      ) : (
        <p className="muted small">{t('Calculating sizes…')}</p>
      )}
    </CollapsibleCard>
  );
}

function CacheRow({
  label,
  bytes,
  hint,
  emphasis,
  breakdown,
}: {
  label: string;
  bytes: number;
  hint?: string;
  emphasis?: boolean;
  breakdown?: CacheBreakdownEntry[];
}) {
  const meaningfulBreakdown = (breakdown ?? []).filter((b) => b.bytes > 0);
  return (
    <li className={`cache-row${emphasis ? ' cache-row--emphasis' : ''}`}>
      <div className="cache-row__main">
        <span className="cache-row__label">{label}</span>
        <span className="cache-row__bytes">{formatBytes(bytes)}</span>
      </div>
      {hint ? <div className="cache-row__hint muted small">{hint}</div> : null}
      {meaningfulBreakdown.length > 0 ? (
        <details className="cache-row__details">
          <summary className="muted small">{t('Breakdown')}</summary>
          <ul>
            {meaningfulBreakdown.map((b) => (
              <li key={b.label}>
                <span>{b.label}</span>
                <span className="muted small">{formatBytes(b.bytes)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}

function DataSourceRow({
  info,
  label,
  sub,
  onRestore,
  restoreBusy,
}: {
  info: DataFileInfo | null;
  label: string;
  sub?: string;
  onRestore: ((filePath: string) => void) | null;
  restoreBusy?: boolean;
}) {
  if (!info) {
    return (
      <div className="list__row" style={{ marginBottom: 8 }}>
        <div>
          <div style={{ fontWeight: 600 }}>{label}</div>
          <div className="muted small">{t('Not present on this machine.')}</div>
        </div>
      </div>
    );
  }
  const c = info.counts;
  // Build the human summary. Tasks and notes are the two things users
  // most often ask "where did my X go?" about, so we always show those
  // counts even when zero. Other counts only show when non-zero to keep
  // the line short.
  const dataSummary = c
    ? [
        c.teams ? tn(c.teams, '{n} team', '{n} teams') : null,
        c.people ? t('{n} people', { n: c.people }) : null,
        c.items ? t('{n} items', { n: c.items }) : null,
        // For todo groups we include the archived split when relevant —
        // that's the exact failure mode the user reported ("Todos sayfası
        // boş ama backup'ta data var"). Seeing "2 lists (2 archived)"
        // makes the diagnosis obvious from the recovery viewer alone.
        c.todoGroups
          ? `${tn(c.todoGroups, '{n} list', '{n} lists')}${
              c.todoGroupsArchived ? ` ${t('({n} archived)', { n: c.todoGroupsArchived })}` : ''
            }`
          : null,
        tn(c.todoItems ?? 0, '{n} task', '{n} tasks'),
        `${tn(c.notes ?? 0, '{n} note', '{n} notes')}${
          c.notesLocked ? ` ${t('({n} locked)', { n: c.notesLocked })}` : ''
        }`,
      ]
        .filter(Boolean)
        .join(' · ') || tc('snapshot', 'empty')
    : info.encrypted && !info.decryptable
    ? t('encrypted (cannot decrypt with current password)')
    : info.error
    ? t('error: {error}', { error: info.error })
    : tc('snapshot', 'unreadable');

  // Same "everything archived → looks empty" red flag the TodosPage
  // empty-state handles, but visible right inside Backups & Recovery so
  // the user can spot a snapshot taken AFTER the accidental archive vs
  // a healthier one taken before.
  const allGroupsArchived =
    !!c && (c.todoGroups ?? 0) > 0 && (c.todoGroupsArchived ?? 0) === c.todoGroups;
  // notesLock object exists but no notes are locked — orphan lock that
  // would cause "your notes ask for a passphrase that never works"
  // confusion. New normalize() strips this on load, but the indicator
  // helps users avoid restoring an older snapshot that still carries
  // the orphan.
  const orphanNotesLock = !!c && c.hasNotesLock && !c.notesLocked;

  const canReveal = typeof window !== 'undefined' && !!window.cadence?.revealInOS;

  return (
    <div className="list__row" style={{ marginBottom: 8 }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 600, wordBreak: 'break-word' }}>{label}</div>
        {sub ? <div className="muted small">{sub}</div> : null}
        <div className="muted small" style={{ marginTop: 4 }}>
          {dataSummary}
          {info.encrypted ? ` · ${tc('snapshot', 'encrypted')}` : ''}
          {info.bytes != null ? ` · ${formatBytes(info.bytes)}` : ''}
        </div>
        {(allGroupsArchived || orphanNotesLock) ? (
          <div
            className="small"
            style={{
              marginTop: 4,
              color: '#b45309',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            {allGroupsArchived ? (
              <span>
                {t(
                  '⚠ All todo lists in this snapshot are archived — restoring will look like "empty Todos page". Turn on "Show archived" in Todos after restore.',
                )}
              </span>
            ) : null}
            {orphanNotesLock ? (
              <span>
                {t(
                  "⚠ This snapshot carries a notes-lock object but no locked notes. The app now auto-cleans this on load, but it's worth picking a cleaner snapshot if you can.",
                )}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {canReveal ? (
          <Button
            type="button"
            variant="ghost"
            onClick={async () => {
              try {
                await window.cadence!.revealInOS!({ filePath: info.path });
              } catch (err) {
                console.warn('[cadence] revealInOS failed', err);
              }
            }}
            title={t('Show this file in Finder / Explorer')}
          >
            {t('Reveal')}
          </Button>
        ) : null}
        {onRestore ? (
          <Button
            type="button"
            variant="secondary"
            icon={<IcUpload size={16} />}
            onClick={() => onRestore(info.path)}
            disabled={restoreBusy || (info.encrypted && !info.decryptable)}
          >
            {tc('backup', 'Restore')}
          </Button>
        ) : (
          <span className="muted small">{tc('snapshot', 'live')}</span>
        )}
      </div>
    </div>
  );
}

function formatBytes(bytes: number | undefined) {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatRelativeTime(iso: string | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const diff = Date.now() - d.getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return t('just now');
  if (min < 60) return t('{n}m ago', { n: min });
  const h = Math.round(min / 60);
  if (h < 24) return t('{n}h ago', { n: h });
  const days = Math.round(h / 24);
  if (days < 14) return t('{n}d ago', { n: days });
  return d.toLocaleString(displayLocale());
}

const SNAPSHOT_KIND_LABELS: Record<string, string> = {
  'pre-save': t('Before save'),
  'pre-restore': tc('snapshot-kind', 'Before restore'),
  'pre-import': t('Before import'),
  'pre-write': t('Before write'),
  'pre-monthly-layout': t('Before layout change'),
  'pre-pwchange': t('Before password change'),
  'pre-recovery': t('Before recovery'),
  launch: t('At launch'),
  'post-login': t('After sign-in'),
};

/** Human label from `data-<kind>-<ts>.json` filenames. */
function formatSnapshotKindLabel(name: string): string {
  const m = /^data-([a-z0-9-]+)-\d{4}-.+\.json$/i.exec(name);
  if (!m) return name;
  const kind = m[1].toLowerCase();
  return SNAPSHOT_KIND_LABELS[kind] ?? kind.replace(/-/g, ' ');
}

function formatSnapshotOptionLabel(info: DataFileInfo): string {
  const kind = formatSnapshotKindLabel(info.name);
  const when = formatRelativeTime(info.mtime) || t('unknown time');
  const notes = info.counts?.notes;
  const tasks = info.counts?.todoItems;
  const shape =
    notes != null || tasks != null
      ? ` · ${tn(tasks ?? 0, '{n} task', '{n} tasks')}, ${tn(notes ?? 0, '{n} note', '{n} notes')}`
      : '';
  return `${kind} · ${when}${shape}`;
}

// ─── Account recovery codes (local-first password reset) ─────────────────────

function AccountRecoverySection() {
  const { user, setupRecovery, confirmRecoverySetup, getRecoveryStatus } = useAccount();
  const toast = useToast();
  const location = useLocation();
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [configuredAt, setConfiguredAt] = useState<string | undefined>();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [kept, setKept] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) {
      setConfigured(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const r = await getRecoveryStatus();
      setConfigured(r.configured);
      setConfiguredAt(r.configuredAt);
      setKept(!!r.keptOnThisMac);
      setUnconfirmed((await readWayBack())?.codes === 'unconfirmed');
    } finally {
      setLoading(false);
    }
  }, [user, getRecoveryStatus]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const state = location.state as { recoverySetupRequired?: boolean } | null;
    if (!state?.recoverySetupRequired) return;
    toast.showInfo(
      t('Generate new recovery codes'),
      t(
        'Password reset succeeded. Create and save a fresh set of recovery codes for this device. If you use Notes recovery, renew it from the Notes page: it still needs your previous account password.',
      ),
    );
    window.history.replaceState({}, document.title);
  }, [location.state, toast]);

  if (!user) return null;

  if (newCodes) {
    return (
      <CollapsibleCard id="recovery-codes" title={t('Recovery codes')} badge={tc('recovery', 'New')} defaultOpen>
        <RecoveryCodesPanel
          codes={newCodes}
          title={t('Save your new recovery codes')}
          onConfirmed={() => {
            void (async () => {
              const r = await confirmRecoverySetup();
              if (!r.ok) {
                toast.showError(t('Could not save recovery codes'), r.error);
                // Codes that open nothing must not stay on screen as if they did.
                if (r.outdated) setNewCodes(null);
                return;
              }
              setNewCodes(null);
              setPassword('');
              void refresh();
              if (r.keepFailed) {
                toast.showError(
                  t('Not kept on this Mac'),
                  t('Your new codes work, but this Mac could not keep them. Use the copy you saved.'),
                );
              }
              toast.showSuccess(t('Recovery codes saved'), t('Keep them somewhere safe — we cannot show them again.'));
            })();
          }}
        />
      </CollapsibleCard>
    );
  }

  const generate = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await setupRecovery(password);
      if (r.ok && r.recoveryCodes) {
        setNewCodes(r.recoveryCodes);
        setPassword('');
      } else {
        toast.showError(t('Could not create recovery codes'), r.error);
      }
    } finally {
      setBusy(false);
    }
  };

  const forgetKept = async () => {
    const r = await window.cadence?.accountForgetKeptCodes?.();
    if (r?.ok) toast.showSuccess(t('Removed from this Mac'), t('Your recovery codes still work. Use the copy you saved.'));
    else toast.showError(t('Still on this Mac'), r?.error);
    void refresh();
  };

  const badge = loading
    ? '…'
    : !configured
      ? tc('recovery', 'Not set up')
      : unconfirmed
        ? tc('recovery', 'Not confirmed')
        : tc('recovery', 'Active');
  const configuredLabel =
    configured && configuredAt
      ? t('Active since {date}', { date: new Date(configuredAt).toLocaleDateString(displayLocale()) })
      : configured
        ? t('Active on this device')
        : t('Not configured');

  return (
    <CollapsibleCard id="recovery-codes" title={t('Recovery codes')} badge={badge} defaultOpen={!configured}>
      <p className="muted">
        {tx(
          'Like a crypto wallet seed phrase — these codes let you reset your account password on <b>this device only</b>. No server is involved. Changing your password clears the old codes; generate a fresh set afterward.',
          { b: (c) => <strong>{c}</strong> },
        )}
      </p>
      <p className="muted small">{t('Status: {status}', { status: configuredLabel })}</p>
      {configured && unconfirmed ? (
        <p className="small">
          {t('You have not confirmed that you saved the codes shown at sign-up. If you do not have them, make a new set below.')}
        </p>
      ) : null}
      {kept ? (
        <div className="small">
          {t('Also kept on this Mac, behind Touch ID or your Mac password.')}{' '}
          <Button type="button" variant="secondary" onClick={() => void forgetKept()}>
            {t('Remove from this Mac')}
          </Button>
        </div>
      ) : null}
      <form
        className="row"
        style={{ marginTop: 10, flexDirection: 'column', alignItems: 'stretch', maxWidth: 360 }}
        onSubmit={(e) => void generate(e)}
      >
        <label className="field">
          <span>{configured ? t('Account password (to regenerate codes)') : t('Account password (to create codes)')}</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <Button type="submit" variant="secondary" icon={<IcLock size={17} />} disabled={busy || !password}>
          {busy ? t('Working…') : configured ? t('Regenerate recovery codes') : t('Generate recovery codes')}
        </Button>
      </form>
      {configured ? (
        <p className="muted small" style={{ marginTop: 8 }}>
          {t('Regenerating prepares a new set — your previous codes stay active until you confirm you saved the new ones.')}
        </p>
      ) : null}
    </CollapsibleCard>
  );
}

// ─── Stay-signed-in (OS keychain session resume) ───────────────────────────────
//
// Persists the user's data-encryption key in the OS keychain (Electron's
// `safeStorage`: macOS Keychain, Windows DPAPI, Linux libsecret) so the
// next app launch can resume the workspace without asking for the
// password again. The PIN screen still appears if the user enabled one,
// which is the intended UX — PIN is a fast presence check; the password
// is the heavy "I want to set up this device" credential.
//
// Defaults ON for new accounts (see `account:register`); old accounts
// are backfilled to ON on next login. The toggle here lets the user
// flip back to the previous "ask me on every launch" behaviour at any
// time — useful on shared / kiosk machines.
//
// In the browser PWA there is no Electron IPC, so this card hides
// itself entirely (no Keychain available, the question is moot).

function StaySignedInSection() {
  const { user } = useAccount();
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasElectron = typeof window !== 'undefined' && !!window.cadence?.accountGetRememberMe;

  useEffect(() => {
    if (!hasElectron) {
      setLoading(false);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const r = await window.cadence!.accountGetRememberMe!();
        if (!alive) return;
        setAvailable(!!r?.available);
        setEnabled(!!r?.enabled);
      } catch {
        if (!alive) return;
        setAvailable(false);
        setEnabled(false);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [hasElectron, user]);

  if (!hasElectron) return null;

  const toggle = async (next: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const r = await window.cadence!.accountSetRememberMe!({ value: next });
      if (r?.ok) {
        setEnabled(!!r.enabled);
        setAvailable(!!r.available);
      } else {
        setError(r?.error ?? t('Could not update this setting.'));
        if (typeof r?.available === 'boolean') setAvailable(r.available);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const badge = loading
    ? '…'
    : !available
      ? tc('stay-signed-in', 'Unavailable')
      : enabled
        ? tc('pin', 'Enabled')
        : tc('pin', 'Disabled');

  return (
    <CollapsibleCard id="stay-signed-in" title={t('Stay signed in')} badge={badge}>
      <p className="muted">
        {t(
          "Skip the password prompt on every app launch. Your encryption key is stored in your operating system's keychain (macOS Keychain, Windows Credential Manager, or Linux libsecret) and never written to disk in clear text.",
        )}
      </p>
      <p className="muted small">
        {t(
          'Logging out always clears the cached key, so the next launch will ask for your password again until you sign in once more. The PIN lock (below) is independent and keeps protecting the app at launch even when this is on.',
        )}
      </p>
      {!available ? (
        <p className="muted small" style={{ marginTop: 8 }}>
          {t(
            "This computer does not expose a secure keychain to Cadence (common on Linux without libsecret). The setting is disabled — you'll be asked for your password on every restart, as before.",
          )}
        </p>
      ) : null}
      <div className="row" style={{ marginTop: 10 }}>
        <Button
          type="button"
          variant={enabled ? 'primary' : 'secondary'}
          onClick={() => void toggle(true)}
          disabled={!available || busy || enabled}
        >
          {enabled ? tc('switch', 'On') : t('Turn on')}
        </Button>
        <Button
          type="button"
          variant={!enabled ? 'primary' : 'secondary'}
          onClick={() => void toggle(false)}
          disabled={busy || !enabled}
        >
          {!enabled ? tc('switch', 'Off') : t('Turn off')}
        </Button>
      </div>
      {error ? <p className="muted small" style={{ color: 'var(--danger, #d93025)', marginTop: 8 }}>{error}</p> : null}
    </CollapsibleCard>
  );
}

// ─── App profile (feature presets / enterprise policy) ─────────────────────────
//
// Top-of-Settings card that shows the currently active feature preset and
// either lets the user switch between Personal / Work-Standard / Work-Strict
// (when no policy file is in effect) or surfaces a "Managed by your
// organization" badge with the policy path (when one is).
//
// The card is intentionally the SECOND card on the Settings page (right
// after Appearance) — it's the discoverable place where a user notices
// that some features are gated, and learns what the work modes mean.

type AppProfileSectionProps = {
  features: ReturnType<typeof useFeatures>['features'];
  managed: ReturnType<typeof useFeatures>['managed'];
  source: ReturnType<typeof useFeatures>['source'];
  setPreset: ReturnType<typeof useFeatures>['setPreset'];
};

function AppProfileSection({ features, managed, source, setPreset }: AppProfileSectionProps) {
  const { badgeLabel, preset: currentPreset } = resolveAppProfileLabel(features, managed, source);

  return (
    <CollapsibleCard
      id="app-profile"
      title={t('App profile')}
      defaultOpen={false}
      badge={badgeLabel}
    >
      {managed ? (
        <div className="app-profile__managed">
          <p>
            {source.kind === 'distribution'
              ? tx(
                  "<b>This is the Cadence for Work build.</b> AI, export and update settings are baked into this build flavor. You can't change the preset here — contact your IT administrator if something isn't right.",
                  { b: (c) => <strong>{c}</strong> },
                )
              : tx(
                  "<b>This device is managed by your organization.</b> AI, export and update settings are governed by a policy file deployed to this machine. You can't change the preset here — contact your IT administrator if something isn't right.",
                  { b: (c) => <strong>{c}</strong> },
                )}
          </p>
          {source.kind === 'policy' ? (
            <dl className="app-profile__meta">
              <dt>{t('Policy path')}</dt>
              <dd>
                <code>{source.path}</code>
              </dd>
              {source.managedBy ? (
                <>
                  <dt>{t('Managed by')}</dt>
                  <dd>{source.managedBy}</dd>
                </>
              ) : null}
              {source.preset ? (
                <>
                  <dt>{t('Base preset')}</dt>
                  <dd>{PRESET_LABELS[source.preset].title}</dd>
                </>
              ) : null}
            </dl>
          ) : null}
          {source.kind === 'distribution' ? (
            <dl className="app-profile__meta">
              <dt>{t('Build flavor')}</dt>
              <dd>{t('Cadence for Work ({name})', { name: source.distribution })}</dd>
              {source.policyHint ? (
                <>
                  <dt>{t('Sidecar policy')}</dt>
                  <dd>
                    <code>{source.policyHint.path}</code>
                  </dd>
                  {source.policyHint.managedBy ? (
                    <>
                      <dt>{t('Managed by')}</dt>
                      <dd>{source.policyHint.managedBy}</dd>
                    </>
                  ) : null}
                </>
              ) : null}
            </dl>
          ) : null}
          <FeatureGrid features={features} />
        </div>
      ) : (
        <div className="app-profile__picker">
          <p className="muted small">
            {t(
              "Choose the profile that matches where you'll use Cadence. You can change this any time — the app remembers your choice on this device.",
            )}
          </p>
          <div className="app-profile__presets">
            {(['personal', 'work-standard', 'work-strict'] as PresetName[]).map((name) => {
              const label = PRESET_LABELS[name];
              const selected = currentPreset === name;
              return (
                <button
                  key={name}
                  type="button"
                  className={`app-profile__card${selected ? ' app-profile__card--selected' : ''}`}
                  onClick={() => setPreset(name)}
                  aria-pressed={selected}
                >
                  <div className="app-profile__card-head">
                    <span className="app-profile__card-title">{label.title}</span>
                    {selected ? <span className="app-profile__card-badge">{tc('app-profile', 'Active')}</span> : null}
                  </div>
                  <p className="app-profile__card-desc">{label.description}</p>
                  <FeatureChips preset={name} />
                </button>
              );
            })}
          </div>
          {currentPreset === 'custom' ? (
            <p className="muted small" style={{ marginTop: 12 }}>
              {t(
                'The active configuration matches none of the three named presets — selecting a card above will overwrite it.',
              )}
            </p>
          ) : null}
        </div>
      )}
    </CollapsibleCard>
  );
}

function FeatureChips({ preset }: { preset: PresetName }) {
  const f = PRESETS[preset];
  const chips: { label: string; on: boolean }[] = [
    { label: t('AI assistant'), on: f.ai },
    { label: t('Data export'), on: f.dataExport },
    ...(isElectronApp() ? [{ label: t('Auto updates'), on: f.updateCheck }] : []),
  ];
  return (
    <ul className="app-profile__chips">
      {chips.map((c) => (
        <li
          key={c.label}
          className={`app-profile__chip app-profile__chip--${c.on ? 'on' : 'off'}`}
          aria-label={c.on ? t('{name}: enabled', { name: c.label }) : t('{name}: disabled', { name: c.label })}
        >
          <span aria-hidden>{c.on ? '✓' : '×'}</span>
          {c.label}
        </li>
      ))}
    </ul>
  );
}

function FeatureGrid({
  features,
}: {
  features: AppProfileSectionProps['features'];
}) {
  const rows: { label: string; on: boolean; hint: string }[] = [
    {
      label: t('AI assistant'),
      on: features.ai,
      hint: t('AI requests you start, sent straight to the connection you set up.'),
    },
    {
      label: t('Data export'),
      on: features.dataExport,
      hint: t('JSON backup downloads from the Backup card.'),
    },
    ...(isElectronApp()
      ? [
          {
            label: t('Auto updates'),
            on: features.updateCheck,
            hint: t('Periodic + manual checks against GitHub Releases.'),
          },
        ]
      : []),
  ];
  return (
    <ul className="app-profile__grid">
      {rows.map((r) => (
        <li
          key={r.label}
          className={`app-profile__row app-profile__row--${r.on ? 'on' : 'off'}`}
        >
          <span className="app-profile__row-label">
            <span className="app-profile__row-icon" aria-hidden>
              {r.on ? '✓' : '×'}
            </span>
            {r.label}
          </span>
          <span className="muted small">{r.hint}</span>
        </li>
      ))}
    </ul>
  );
}
