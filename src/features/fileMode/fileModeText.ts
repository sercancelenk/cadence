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
  'verify-failed': 'The file did not read back as written. A backup of the previous version was kept.',
  locked: 'Cadence is locked. Unlock it first.',
  unavailable: 'Opening files needs the desktop app.',
  'too-large': 'This file is larger than 5 MB.',
};

/** Main's error codes in words; an unknown code is shown as it is (it is main's own short code). */
export function fileErrorText(error: string): string {
  return Object.hasOwn(ERRORS, error) ? ERRORS[error]! : error;
}

export function savedAtLabel(savedAt: number): string {
  return `Saved · ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}
