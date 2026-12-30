import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CollapsibleCard } from '../ui/CollapsibleCard';
import { useToast } from '../ui/Toast';
import { t } from '../../lib/i18n';
import type { ReminderSyncStatus } from '../../lib/reminderDelivery/types';
import type { BackgroundDockMode, BackgroundSettings, BackgroundSettingsPatch } from '../../vite-env';

export type BackgroundSettingsPlatform = 'darwin' | 'linux';

/**
 * The desktop platforms that get the "Background & menu bar" category, read synchronously so a
 * `/settings#background` deep link resolves on first render. macOS needs the background bridge;
 * Linux keeps using the reminder bridge its tray rows always used.
 */
export function backgroundSettingsPlatform(): BackgroundSettingsPlatform | null {
  const api = typeof window === 'undefined' ? undefined : window.cadence;
  const platform = api?.windowChrome?.platform;
  if (platform === 'darwin' && typeof api?.getBackgroundSettings === 'function') return 'darwin';
  if (
    platform === 'linux' &&
    typeof api?.reminderSyncStatus === 'function' &&
    typeof api?.setReminderBackgroundSettings === 'function'
  ) {
    return 'linux';
  }
  return null;
}

const DOCK_MODE_OPTIONS: ReadonlyArray<{ value: BackgroundDockMode; label: string }> = [
  { value: 'dockAndMenuBar', label: t('Dock and menu bar') },
  { value: 'menuBarOnly', label: t('Menu bar only') },
  { value: 'dockOnly', label: t('Dock only') },
];

function ToggleRow({
  checked,
  disabled,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: ReactNode;
}) {
  return (
    <div className="stack" style={{ gap: 2 }}>
      <label className="row" style={{ gap: 8, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{label}</span>
      </label>
      {hint ? <p className="muted small" style={{ margin: '0 0 0 24px' }}>{hint}</p> : null}
    </div>
  );
}

function MacBackgroundSettings() {
  const toast = useToast();
  const [settings, setSettings] = useState<BackgroundSettings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const load = useCallback(() => {
    const get = window.cadence?.getBackgroundSettings;
    if (!get) return;
    get().then(
      (s) => {
        if (!alive.current) return;
        setSettings(s);
        setLoadFailed(false);
      },
      () => {
        if (alive.current) setLoadFailed(true);
      },
    );
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const update = (patch: BackgroundSettingsPatch) => {
    const set = window.cadence?.setBackgroundSettings;
    if (!set || busy) return;
    setBusy(true);
    set(patch)
      .then(
        (r) => {
          if (!alive.current) return;
          if (!r?.ok) {
            toast.showError(t('Background settings'), t('Could not save this change.'));
            load();
            return;
          }
          setSettings(r);
        },
        () => {
          if (!alive.current) return;
          toast.showError(t('Background settings'), t('Could not save this change.'));
          load();
        },
      )
      .finally(() => {
        if (alive.current) setBusy(false);
      });
  };

  if (loadFailed) return <p className="muted">{t('Could not read the background settings.')}</p>;
  if (!settings) return <p className="muted">{t('Loading…')}</p>;
  if (!settings.supported) {
    return <p className="muted">{t('Running in the background is not available in this build of Cadence.')}</p>;
  }

  const dockOnly = settings.dockMode === 'dockOnly';

  return (
    <>
      <p className="muted">
        {t(
          'Keep Cadence one click away: a menu bar icon with Quick note, New task and your Today focus, and the app keeps running (reminders included) after you close its window.',
        )}
      </p>
      <div className="stack" style={{ marginTop: 12, gap: 14 }}>
        <div className="appearance-settings__block">
          <div className="appearance-settings__block-head">
            <span className="appearance-settings__label">{t('Show Cadence in')}</span>
            <span className="appearance-settings__hint muted small">
              {settings.dockMode === 'menuBarOnly'
                ? t('The Dock icon shows only while a Cadence window is open.')
                : dockOnly
                  ? t('No menu bar icon; closing the window works as before.')
                  : t('Dock icon and menu bar icon.')}
            </span>
          </div>
          <div className="seg" role="group" aria-label={t('Show Cadence in')}>
            {DOCK_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`seg__btn${settings.dockMode === opt.value ? ' seg__btn--on' : ''}`}
                aria-pressed={settings.dockMode === opt.value}
                disabled={busy}
                onClick={() => {
                  if (settings.dockMode !== opt.value) update({ dockMode: opt.value });
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <ToggleRow
          checked={settings.keepRunningOnClose}
          disabled={busy || dockOnly}
          onChange={(v) => update({ keepRunningOnClose: v })}
          label={t('Keep running in the background when the window is closed')}
          hint={
            dockOnly
              ? t('Needs the menu bar icon: choose “Dock and menu bar” or “Menu bar only”.')
              : t('Quit Cadence from the menu bar icon or with ⌘Q.')
          }
        />

        <ToggleRow
          checked={settings.launchAtLogin}
          disabled={busy}
          onChange={(v) => update({ launchAtLogin: v })}
          label={t('Open Cadence at login')}
          hint={
            settings.loginItemNeedsApproval
              ? t('macOS is waiting for your approval: open System Settings → General → Login Items and allow Cadence.')
              : undefined
          }
        />

        <ToggleRow
          checked={settings.showFocusInMenu}
          disabled={busy || dockOnly}
          onChange={(v) => update({ showFocusInMenu: v })}
          label={t('Show today’s focus in the menu')}
          hint={t('Up to 5 tasks from Planning, and only while Cadence is unlocked.')}
        />

        {settings.openForAgents === undefined ? null : (
          <ToggleRow
            checked={settings.openForAgents}
            disabled={busy}
            onChange={(v) => update({ openForAgents: v })}
            label={t('Open Cadence when an assistant asks')}
            hint={t('After you quit Cadence, a question from an assistant you connected opens it in the background. It stays locked until you enter your PIN.')}
          />
        )}
      </div>
    </>
  );
}

/** The Linux tray rows, moved here from Reminders; same bridge calls and behaviour as before. */
function LinuxBackgroundSettings() {
  const toast = useToast();
  const [status, setStatus] = useState<ReminderSyncStatus | null>(null);
  const alive = useRef(true);

  const refreshStatus = useCallback(() => {
    void window.cadence?.reminderSyncStatus?.().then((s) => {
      if (alive.current && s) setStatus(s);
    });
  }, []);

  useEffect(() => {
    alive.current = true;
    refreshStatus();
    return () => {
      alive.current = false;
    };
  }, [refreshStatus]);

  const updateBackground = (patch: { launchAtLogin?: boolean; hideToTrayOnClose?: boolean }) => {
    void window.cadence?.setReminderBackgroundSettings?.(patch).then((r) => {
      if (!alive.current) return;
      if (!r?.ok) {
        toast.showError(t('Background settings'), r?.error || t('Could not save'));
        return;
      }
      refreshStatus();
    });
  };

  if (!status) return <p className="muted">{t('Loading…')}</p>;

  return (
    <>
      <p className="muted">
        {t(
          'Reminders fire while the Cadence process is running. Keep it in the system tray and launch it at login so it stays available in the background.',
        )}
      </p>
      <div className="stack" style={{ marginTop: 12, gap: 10 }}>
        <label className="row" style={{ gap: 8, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={status.launchAtLogin === true}
            onChange={(e) => updateBackground({ launchAtLogin: e.target.checked })}
          />
          <span>{t('Launch Cadence at login')}</span>
        </label>
        <label className="row" style={{ gap: 8, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={status.hideToTrayOnClose !== false}
            onChange={(e) => updateBackground({ hideToTrayOnClose: e.target.checked })}
          />
          <span>{t('Minimize to tray when closing the window (keeps reminders running)')}</span>
        </label>
      </div>
    </>
  );
}

export function BackgroundSettingsSection({ platform }: { platform: BackgroundSettingsPlatform }) {
  return (
    <CollapsibleCard id="background" title={platform === 'darwin' ? t('Background & menu bar') : t('Background & tray')}>
      {platform === 'darwin' ? <MacBackgroundSettings /> : <LinuxBackgroundSettings />}
    </CollapsibleCard>
  );
}
