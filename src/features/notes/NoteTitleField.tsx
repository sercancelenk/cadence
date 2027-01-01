import { useState } from 'react';
import { ownNoteTitle } from '../../lib/noteTitle';
import { t } from '../../lib/i18n';

/** Long enough for any title; a pasted page of text is cut here. */
const TITLE_MAX = 200;

/**
 * The title of a note that has one apart from its first line (lib/noteTitle.ts), above the text. Most notes have none, and
 * then nothing is shown: their first line is the title. Emptied, it goes, and the first line is the title again.
 */
export function NoteTitleField({
  title,
  plainText,
  onChange,
  onDone,
}: {
  title: string;
  plainText: string;
  onChange: (title: string) => void;
  /** Enter: on to the text. */
  onDone?: () => void;
}) {
  // While it is being typed it may read like the first line, or be empty, for a moment.
  const [editing, setEditing] = useState(false);
  if (!editing && ownNoteTitle(title, plainText) === null) return null;
  return (
    <input
      className="notes-page__own-title"
      type="text"
      value={title}
      maxLength={TITLE_MAX}
      aria-label={t('Note title')}
      placeholder={t('Empty: the first line becomes the title')}
      onFocus={() => setEditing(true)}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        onDone?.();
      }}
      onBlur={() => {
        setEditing(false);
        const trimmed = title.trim();
        const next = trimmed || (plainText.trim().split(/\r?\n/)[0] ?? '').trim();
        if (next !== title) onChange(next);
      }}
    />
  );
}
