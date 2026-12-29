import type { BackupArchiveOpenResult } from '../vite-env';
import { t, tn } from './i18n';

/** What the import dialog shows about a backup file before anything is changed. */
export type BackupPreview = {
  fileName: string;
  kind: 'zip' | 'json';
  exportedAt?: string;
  counts: { notes?: number; todoItems?: number; teams?: number } | null;
  images: number;
  /** Images that could not be read when the backup was made. */
  imagesSkippedAtExport: number;
  historyNotes: number;
  historyVersions: number;
  /** False when the import runs in the browser, which keeps workspace and images but not note history. */
  historyImported?: boolean;
};

export function previewFromOpenResult(r: BackupArchiveOpenResult): BackupPreview {
  return {
    fileName: r.fileName ?? 'backup',
    kind: r.kind === 'json' ? 'json' : 'zip',
    exportedAt: r.exportedAt,
    counts: r.counts ?? null,
    images: r.attachments?.count ?? 0,
    imagesSkippedAtExport: r.attachments?.skippedAtExport ?? 0,
    historyNotes: r.history?.notes ?? 0,
    historyVersions: r.history?.revisions ?? 0,
  };
}

/**
 * One line per kind of content. A kind that is absent says so, because "No version history" is information.
 * A browser import (`historyImported: false`) says that history in the file stays in the file.
 */
export function describeBackupContents(p: BackupPreview): string[] {
  const historyImported = p.historyImported !== false;
  const lines: string[] = [];
  if (!p.counts) {
    lines.push(t('Notes and tasks'));
  } else {
    const parts = [
      tn(p.counts.notes ?? 0, '{n} note', '{n} notes'),
      tn(p.counts.todoItems ?? 0, '{n} task', '{n} tasks'),
    ];
    if (p.counts.teams) parts.push(tn(p.counts.teams, '{n} team', '{n} teams'));
    lines.push(parts.join(', '));
  }
  lines.push(p.images > 0 ? tn(p.images, '{n} image or file', '{n} images or files') : t('No images or files'));
  const notes = tn(p.historyNotes, '{n} note', '{n} notes');
  const versions = tn(p.historyVersions, '{n} version', '{n} versions');
  lines.push(
    p.historyNotes === 0
      ? t('No version history')
      : historyImported
        ? t('Version history for {notes} ({versions})', { notes, versions })
        : t('Version history for {notes} ({versions}): not imported in the browser, the backup file keeps it', {
            notes,
            versions,
          }),
  );
  return lines;
}

export function backupWarnings(p: BackupPreview): string[] {
  const out: string[] = [];
  if (p.imagesSkippedAtExport > 0) {
    out.push(
      tn(
        p.imagesSkippedAtExport,
        '1 image or file could not be read when this backup was made, so they are not in it.',
        '{n} images or files could not be read when this backup was made, so they are not in it.',
      ),
    );
  }
  if (p.kind === 'json') {
    out.push(t('This is a text only file: it has no images, no files and no version history.'));
  }
  return out;
}
