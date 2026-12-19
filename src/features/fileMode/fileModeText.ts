import type { ExternalFileDoc } from '../../vite-env';

/** User-facing words for File mode. Pure, so the copy is tested on its own. */

export function isMarkdownFileName(name: string): boolean {
  return /\.(md|markdown)$/i.test(name);
}

const EOL_LABEL: Record<ExternalFileDoc['eol'], string> = {
  lf: 'LF',
  crlf: 'CRLF',
  mixed: 'Mixed line endings',
  none: 'Single line',
};

/** "Markdown · UTF-8 · LF", "Plain text · UTF-16 LE BOM · CRLF". */
export function fileFormatLabel(file: Pick<ExternalFileDoc, 'name' | 'encoding' | 'bom' | 'eol'>): string {
  const kind = isMarkdownFileName(file.name) ? 'Markdown' : 'Plain text';
  const enc = `${file.encoding === 'utf16le' ? 'UTF-16 LE' : 'UTF-8'}${file.bom ? ' BOM' : ''}`;
  return `${kind} · ${enc} · ${EOL_LABEL[file.eol]}`;
}

const READ_ONLY_REASONS: Record<string, string> = {
  'hard-link':
    'This file has more than one name on disk (a hard link). Cadence opens it read-only so a save cannot split it from its other names.',
  'read-only': 'This file is read-only, or you do not have permission to change it.',
  'mixed-eol':
    'This file mixes line endings (LF and CRLF). Cadence opens it read-only so a save cannot change lines you did not edit.',
  'not-utf8': 'This file is not valid UTF-8 text. Cadence opens it read-only so a save cannot damage it.',
  'unsupported-encoding': 'Cadence cannot write this text encoding, so it opens the file read-only.',
  'not-text': 'This file does not look like plain text, so Cadence opens it read-only.',
  'not-round-trippable':
    'Cadence could not be sure a save would keep every byte you did not edit, so it opens the file read-only.',
  'too-large': 'This file is larger than 5 MB.',
};

export function readOnlyReasonText(reason: string | undefined): string {
  if (reason && Object.hasOwn(READ_ONLY_REASONS, reason)) return READ_ONLY_REASONS[reason]!;
  return 'Cadence opened this file read-only.';
}

const ERRORS: Record<string, string> = {
  'changed-on-disk': 'This file changed on disk after you opened it.',
  'backup-failed': 'Cadence could not make a backup of the file first, so it did not save.',
  'read-only': 'This file is read-only.',
  'hard-link': 'This file has more than one name on disk (a hard link), so Cadence does not write it.',
  'not-found': 'The file is no longer there.',
  'unknown-file': 'Cadence no longer has this file open. Open it again from Finder.',
  'not-read': 'Cadence has not read this file yet. Open it again.',
  invalid: 'Cadence could not handle this request.',
  'not-a-file': 'This is not a regular file.',
  'unsupported-type': 'Cadence opens only .md, .markdown and .txt files here.',
  unreadable: 'Cadence could not read the file.',
  'invalid-text': 'The text could not be written as it is.',
  'temp-exists': 'A temporary file Cadence needed is already there, so it did not save.',
  'verify-failed': 'The file did not read back as written. The previous version is in Backups.',
  'write-failed-restored':
    'Cadence could not finish writing the file, so it put the previous version back. The file is as it was; a copy is also in Backups.',
  'write-failed-partial':
    'Cadence could not finish writing the file and could not put the previous version back, so the file may be incomplete. Open Backups to copy the previous version or save it as a new file.',
  'sealed-under-another-key': 'This backup was sealed with a key Cadence no longer has, so it cannot be opened.',
  'not-open': 'This file is no longer open in Cadence.',
  'damaged-since':
    'A save in this session did not finish either, so the copies stay in Backups until a save of this file goes through.',
  'dismiss-failed': 'Cadence could not discard the recovery copy. It is still in Backups.',
  locked: 'Cadence is locked. Unlock it first.',
  unavailable: 'Opening files needs the desktop app.',
  'too-large': 'This file is larger than 5 MB.',
};

/** Main's error codes in words; an unknown code is shown as it is (it is main's own short code). */
export function fileErrorText(error: string): string {
  if (Object.hasOwn(ERRORS, error)) return ERRORS[error]!;
  // "write-failed: ENOSPC", "verify-failed: EIO": the system's code in brackets after the sentence.
  const m = /^(write-failed|verify-failed|backup-write-failed): ([A-Z0-9_]+)$/.exec(error);
  if (m) {
    const lead =
      m[1] === 'verify-failed'
        ? ERRORS['verify-failed']!
        : m[1] === 'backup-write-failed'
          ? ERRORS['backup-failed']!
          : 'Cadence could not write the file. It was not changed.';
    return `${lead} (${m[2]})`;
  }
  return error;
}

/** Backups: what each kind holds. */
export function backupKindLabel(kind: 'original' | 'recovered'): string {
  return kind === 'recovered' ? 'Your text (kept when you loaded the disk version)' : 'The file before a save';
}

export function backupTimeLabel(createdAt: number): string {
  return new Date(createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function savedAtLabel(savedAt: number): string {
  return `Saved · ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}
