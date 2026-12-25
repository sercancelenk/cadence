import type { BackupArchiveOpenResult } from '../vite-env';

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

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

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
    lines.push('Notes and tasks');
  } else {
    const parts = [
      count(p.counts.notes ?? 0, 'note', 'notes'),
      count(p.counts.todoItems ?? 0, 'task', 'tasks'),
    ];
    if (p.counts.teams) parts.push(count(p.counts.teams, 'team', 'teams'));
    lines.push(parts.join(', '));
  }
  lines.push(p.images > 0 ? count(p.images, 'image or file', 'images or files') : 'No images or files');
  const history = `Version history for ${count(p.historyNotes, 'note', 'notes')} (${count(p.historyVersions, 'version', 'versions')})`;
  lines.push(
    p.historyNotes === 0
      ? 'No version history'
      : historyImported
        ? history
        : `${history}: not imported in the browser, the backup file keeps it`,
  );
  return lines;
}

export function backupWarnings(p: BackupPreview): string[] {
  const out: string[] = [];
  if (p.imagesSkippedAtExport > 0) {
    out.push(`${count(p.imagesSkippedAtExport, 'image or file', 'images or files')} could not be read when this backup was made, so they are not in it.`);
  }
  if (p.kind === 'json') {
    out.push('This is a text only file: it has no images, no files and no version history.');
  }
  return out;
}
