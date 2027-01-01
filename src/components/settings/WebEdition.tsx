import { CollapsibleCard } from '../ui/CollapsibleCard';
import { formatAppVersion } from '../../lib/appVersionLabel';
import { useAppVersion } from '../../hooks/useAppVersion';
import { WhatsNewButton } from '../../features/whatsNew/WhatsNewButton';
import { t, tc, tx } from '../../lib/i18n';
import { PRIVACY_URL, TERMS_URL, desktopDownloadUrl } from '../../lib/webEdition';
import {
  formatLastBackup,
  shouldSuggestBackup,
  useLastBackupExport,
  useStorageDurability,
} from '../../lib/storageDurability';

/**
 * Settings pieces shown only in the web build, where the desktop app's file, updater and lock features do
 * not exist. Callers gate them on `isElectronApp()`.
 */

function ExternalLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** One place that names what only the desktop app does, with the way to get it. */
export function DesktopOnlyNote() {
  return (
    <aside className="card web-desktop-note" aria-label={t('Available in the desktop app')}>
      <p className="small" style={{ margin: 0 }}>
        {tx(
          '<b>Available in the desktop app:</b> note version history, automatic backups, app lock (PIN) and disk diagnostics.',
          { b: (c) => <strong>{c}</strong> },
        )}{' '}
        <ExternalLink href={desktopDownloadUrl()}>{t('Get the desktop app')}</ExternalLink>
      </p>
    </aside>
  );
}

export function WebTrustLinks() {
  return (
    <p className="small web-trust-links">
      <ExternalLink href={PRIVACY_URL}>{t('Privacy')}</ExternalLink>
      <span aria-hidden> · </span>
      <ExternalLink href={TERMS_URL}>{t('Terms')}</ExternalLink>
      <span aria-hidden> · </span>
      <ExternalLink href={desktopDownloadUrl()}>{t('Get the desktop app')}</ExternalLink>
    </p>
  );
}

/** Settings → About on the web: the stamped release and the trust links, no installer wording. */
export function WebVersionCard({ schemaVersion }: { schemaVersion: number }) {
  const version = useAppVersion();
  const v = formatAppVersion(version);
  return (
    <CollapsibleCard id="version" title={t('Web app version')} defaultOpen={false} badge={v.label}>
      <p>
        {tx('Web app version: <b>{label}</b>', { b: (c) => <strong>{c}</strong>, label: v.label })}
        {v.isCalVer ? <span className="muted small"> ({v.raw})</span> : null}
      </p>
      <p className="muted small">{t('Data schema v{version}', { version: schemaVersion })}</p>
      <div className="row" style={{ margin: '12px 0' }}>
        <WhatsNewButton appVersion={version} />
      </div>
      <WebTrustLinks />
    </CollapsibleCard>
  );
}

/** Settings → Data & backup on the web: where the data lives and how old the newest copy outside it is. */
export function WebBackupStatus({ userId, workspaceEmpty }: { userId: string | null | undefined; workspaceEmpty: boolean }) {
  const lastExportAt = useLastBackupExport(userId);
  const suggest = shouldSuggestBackup({ lastExportAt, workspaceEmpty });
  return (
    <div className="web-backup-status">
      <p className="small" style={{ margin: '0 0 6px' }}>
        {tx('<b>Last backup:</b> {when}', { b: (c) => <strong>{c}</strong>, when: formatLastBackup(lastExportAt) })}
      </p>
      <p className="muted small" style={{ margin: 0 }}>
        {t('Your workspace lives only in this browser. Clearing this site\'s data removes it.')}
      </p>
      {suggest ? (
        <p className="small web-backup-status__notice" role="status" style={{ margin: '6px 0 0' }}>
          {lastExportAt === null
            ? t('No backup yet. Export one so a copy exists outside this browser.')
            : t('Your last backup is more than two weeks old. Export a new one to keep a recent copy.')}
        </p>
      ) : null}
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** Settings → Storage on the web: whether the browser may clear the data, and how much space it uses. */
export function WebStorageDurability() {
  const d = useStorageDurability();
  const protectedText =
    d === null
      ? '…'
      : d.persisted === null
        ? tc('web-storage', 'not supported')
        : d.persisted
          ? tc('web-storage', 'yes')
          : tc('web-storage', 'no');
  const usageText =
    d === null
      ? '…'
      : d.usage !== null && d.quota !== null
        ? t('{used} used of {quota} available', { used: formatSize(d.usage), quota: formatSize(d.quota) })
        : tc('web-storage', 'not supported');
  return (
    <ul className="cache-stats web-storage-durability">
      <li className="small">
        {tx('<b>Protected from automatic clean-up:</b> {value}', { b: (c) => <strong>{c}</strong>, value: protectedText })}
      </li>
      <li className="small">
        {tx('<b>Browser storage:</b> {value}', { b: (c) => <strong>{c}</strong>, value: usageText })}
      </li>
    </ul>
  );
}
