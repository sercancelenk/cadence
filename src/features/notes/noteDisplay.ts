import { localCalendarDayKey } from '../../lib/planningMatrix';
import type { Note } from '../../model';
import { notePlainText, type DecryptedNoteBody } from './notePlainText';
import { displayNoteTitle, PLACEHOLDER_TITLE } from './notePreferences';
import { ownTitleOver } from '../../lib/noteTitle';
import { displayLocale, t } from '../../lib/i18n';

/** The note's own title apart from its first line (lib/noteTitle.ts), or null. */
export function noteOwnTitle(note: Note, decryptedBody?: DecryptedNoteBody | null): string | null {
  return ownTitleOver(note.title, note.locked && decryptedBody?.noteId === note.id ? decryptedBody : note, notePlainText(note, decryptedBody));
}

/** Split plain note text into macOS-Notes-style title (first line) + remainder. */
export function splitNotePlainText(plainText: string): { titleLine: string; bodyText: string } {
  const normalized = plainText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return { titleLine: '', bodyText: '' };
  const breakAt = normalized.indexOf('\n');
  if (breakAt === -1) {
    return { titleLine: normalized.trim(), bodyText: '' };
  }
  return {
    titleLine: normalized.slice(0, breakAt).trim(),
    bodyText: normalized.slice(breakAt + 1).trim(),
  };
}

/** Title shown in the sidebar and chrome: the note's own title when it has one, else its first line. */
export function noteDisplayTitle(
  note: Note,
  decryptedBody?: DecryptedNoteBody | null,
): string {
  const plain = notePlainText(note, decryptedBody);
  if (plain.trim()) {
    const own = noteOwnTitle(note, decryptedBody);
    if (own) return own;
    const { titleLine } = splitNotePlainText(plain);
    if (titleLine) return titleLine;
  }
  return displayNoteTitle(note.title);
}

/** Subtitle under the title in the sidebar: the body after the line that is the title. */
export function noteSidebarPreview(
  note: Note,
  decryptedBody?: DecryptedNoteBody | null,
): string {
  if (note.locked && decryptedBody?.noteId !== note.id) {
    return t('Locked note');
  }
  const plain = notePlainText(note, decryptedBody);
  if (plain.trim()) {
    const bodyText = noteOwnTitle(note, decryptedBody) ? plain : splitNotePlainText(plain).bodyText;
    return bodyText.replace(/\s+/g, ' ').trim();
  }
  return '';
}

/** Persisted `note.title` derived from editor plain text (first line only). */
export function deriveStoredTitleFromPlainText(plainText: string): string {
  const { titleLine } = splitNotePlainText(plainText.trim());
  return titleLine;
}

export function isPlaceholderNoteTitle(title: string): boolean {
  return !title.trim() || title.trim() === PLACEHOLDER_TITLE;
}

/** Short time for a sidebar row: the hour today, "Yesterday", then the date. `today` is a local `YYYY-MM-DD`. */
export function noteTimeLabel(iso: string, today: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const day = localCalendarDayKey(at);
  if (day === today) return at.toLocaleTimeString(displayLocale(), { hour: '2-digit', minute: '2-digit' });
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  if (day === localCalendarDayKey(new Date(y, m - 1, d - 1))) return t('Yesterday');
  return at.toLocaleDateString(displayLocale(), {
    day: 'numeric',
    month: 'short',
    ...(at.getFullYear() === y ? {} : { year: 'numeric' }),
  });
}
