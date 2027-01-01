import { useRef, useState } from 'react';
import { firstLineOf } from '../../lib/noteTitle';
import { t } from '../../lib/i18n';

/** Long enough for any title; a pasted page of text is cut here. */
const TITLE_MAX = 200;

/**
 * The title of a note that has one apart from its first line (lib/noteTitle.ts), above the text. Most notes have none, and
 * then nothing is shown: their first line is the title. Emptied, it goes, and the first line is the title again.
 */
export function NoteTitleField({
  title,
  own,
  plainText,
  onChange,
  onEdited,
  onDone,
}: {
  title: string;
  /** Whether the note has a title of its own. */
  own: boolean;
  plainText: string;
  onChange: (title: string) => void;
  /** The first change since the field was entered, before it is made: the version history takes the old title. */
  onEdited?: (next: string) => void;
  /** Enter: on to the text. */
  onDone?: () => void;
}) {
  // While it is being typed it may read like the first line, or be empty, for a moment.
  const [editing, setEditing] = useState(false);
  const entered = useRef(title);
  const changed = useRef(false);
  const undone = useRef(false);
  if (!editing && !own) return null;
  return (
    <input
      className="notes-page__own-title"
      type="text"
      value={title}
      maxLength={TITLE_MAX}
      aria-label={t('Note title')}
      placeholder={t('Empty: the first line becomes the title')}
      onFocus={() => {
        entered.current = title;
        changed.current = false;
        undone.current = false;
        setEditing(true);
      }}
      onChange={(e) => {
        if (!changed.current) onEdited?.(e.target.value);
        changed.current = true;
        onChange(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          onDone?.();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          undone.current = true;
          if (title !== entered.current) onChange(entered.current);
          e.currentTarget.blur();
        }
      }}
      onBlur={() => {
        setEditing(false);
        if (undone.current || !changed.current) return;
        const next = title.trim() || firstLineOf(plainText);
        if (next !== title) onChange(next);
      }}
    />
  );
}
