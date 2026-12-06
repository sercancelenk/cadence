import { CollapsibleCard } from '../ui/CollapsibleCard';
import { formatAppVersion } from '../../lib/appVersionLabel';
import { useAppVersion } from '../../hooks/useAppVersion';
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
    <aside className="card web-desktop-note" aria-label="Available in the desktop app">
      <p className="small" style={{ margin: 0 }}>
        <strong>Available in the desktop app:</strong> note version history, automatic backups, app lock (PIN) and
        disk diagnostics.{' '}
        <ExternalLink href={desktopDownloadUrl()}>Get the desktop app</ExternalLink>
      </p>
    </aside>
  );
}

export function WebTrustLinks() {
  return (
    <p className="small web-trust-links">
      <ExternalLink href={PRIVACY_URL}>Privacy</ExternalLink>
      <span aria-hidden> · </span>
      <ExternalLink href={TERMS_URL}>Terms</ExternalLink>
      <span aria-hidden> · </span>
      <ExternalLink href={desktopDownloadUrl()}>Get the desktop app</ExternalLink>
    </p>
  );
}

/** Settings → About on the web: the stamped release and the trust links, no installer wording. */
export function WebVersionCard({ schemaVersion }: { schemaVersion: number }) {
  const version = useAppVersion();
  const v = formatAppVersion(version);
  return (
    <CollapsibleCard id="version" title="Web app version" defaultOpen={false} badge={v.label}>
      <p>
        Web app version: <strong>{v.label}</strong>
        {v.isCalVer ? <span className="muted small"> ({v.raw})</span> : null}
      </p>
      <p className="muted small">Data schema v{schemaVersion}</p>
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
        <strong>Last backup:</strong> {formatLastBackup(lastExportAt)}
      </p>
      <p className="muted small" style={{ margin: 0 }}>
        Your workspace lives only in this browser. Clearing this site&apos;s data removes it.
      </p>
      {suggest ? (
        <p className="small web-backup-status__notice" role="status" style={{ margin: '6px 0 0' }}>
          {lastExportAt === null
            ? 'No backup yet. Export one so a copy exists outside this browser.'
            : 'Your last backup is more than two weeks old. Export a new one to keep a recent copy.'}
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
  const protectedText = d === null ? '…' : d.persisted === null ? 'not supported' : d.persisted ? 'yes' : 'no';
  const usageText =
    d === null
      ? '…'
      : d.usage !== null && d.quota !== null
        ? `${formatSize(d.usage)} used of ${formatSize(d.quota)} available`
        : 'not supported';
  return (
    <ul className="cache-stats web-storage-durability">
      <li className="small">
        <strong>Protected from automatic clean-up:</strong> {protectedText}
      </li>
      <li className="small">
        <strong>Browser storage:</strong> {usageText}
      </li>
    </ul>
  );
}
