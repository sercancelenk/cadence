import { memo, useEffect, useRef } from 'react';
import { IcGrip, IcLock, IcUnlock } from '../../components/icons';
import { labelsOf, type Label, type Note } from '../../model';
import { RowLabels } from '../labels/LabelChip';
import { noteDisplayTitle, noteSidebarPreview, noteTimeLabel } from './noteDisplay';
import { noteDragId } from './sidebarDragRules';
import { PLACEHOLDER_TITLE } from './notePreferences';
import { useSidebarSortable } from './useSidebarSortable';
import type { RichTextBodyFields } from '../../lib/richTextBody';
import { displayLocale, t } from '../../lib/i18n';

export type NotesListRowProps = {
  note: Note;
  selectedId: string | null;
  bulkSelected: boolean;
  bulkSelectionSize: number;
  onNoteClick: (id: string, event: React.MouseEvent) => void;
  onNoteContextMenu: (id: string, event: React.MouseEvent) => void;
  decrypted: ({ noteId: string } & RichTextBodyFields) | null;
  isManual: boolean;
  /** Local `YYYY-MM-DD`, for the short time label. */
  today: string;
  labelsById?: ReadonlyMap<string, Label>;
  nested?: boolean;
};

// Memoized: the sidebar passes the same `rowProps` to every row, so without
// this a single keystroke / selection change in the parent would re-render the
// entire note list (a drag does re-render rows: they move). Default shallow prop comparison is correct here because all
// callbacks are stable and the data props are primitives / stable references.
export const NotesListRow = memo(function NotesListRow({
  note: n,
  selectedId,
  bulkSelected,
  bulkSelectionSize,
  onNoteClick,
  onNoteContextMenu,
  decrypted,
  isManual,
  today,
  labelsById,
  nested = false,
}: NotesListRowProps) {
  const drag = useSidebarSortable(noteDragId(n.id));
  const listItemRef = useRef<HTMLButtonElement>(null);
  const isViewingLocked = n.locked && decrypted?.noteId === n.id;
  const shownTitle = noteDisplayTitle(n, decrypted);
  const title = shownTitle === PLACEHOLDER_TITLE ? t('New note') : shownTitle;
  const preview = noteSidebarPreview(n, decrypted) || '—';
  const labels = labelsById && n.labelIds ? labelsOf(n, labelsById) : [];

  const liClass = [
    'notes-page__list-row',
    isManual ? 'notes-page__list-row--manual' : '',
    nested ? 'notes-page__list-row--nested' : '',
    drag.isDragging ? 'notes-page__list-row--dragging' : '',
    n.archived ? 'notes-page__list-row--archived' : '',
  ]
    .filter(Boolean)
    .join(' ');

  useEffect(() => {
    if (selectedId !== n.id && !bulkSelected) return;
    // Cancelled on cleanup: arrowing quickly through the list queues one frame
    // per row, and a row that has already been unselected (or unmounted by a
    // filter change) must not scroll the list out from under the current one.
    const frame = requestAnimationFrame(() => {
      listItemRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedId, bulkSelected, n.id]);

  const inBulk = bulkSelected;
  const isPrimary = selectedId === n.id;
  const showActive = isPrimary && (bulkSelectionSize <= 1 || inBulk);
  const itemClass = [
    'notes-page__list-item',
    showActive ? 'notes-page__list-item--active' : '',
    inBulk && !showActive ? 'notes-page__list-item--bulk-selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <li ref={drag.rowRef} className={liClass} style={drag.style} {...drag.handleProps}>
      {/* The whole row can be dragged; the grip shows it and is the part a finger can drag. */}
      <span
        className={`notes-page__drag-handle${isManual ? '' : ' notes-page__drag-handle--subtle'}`}
        data-drag-handle
        aria-hidden
        title={isManual ? t('Drag to reorder') : t('Drag to move to another list')}
      >
        <IcGrip size={12} />
      </span>
      <button
        ref={listItemRef}
        type="button"
        data-note-id={n.id}
        className={itemClass}
        onClick={(e) => onNoteClick(n.id, e)}
        onContextMenu={(e) => onNoteContextMenu(n.id, e)}
      >
        <div className="notes-page__list-title">
          {n.pinned ? <span className="notes-page__pin" aria-hidden>★</span> : null}
          <span className="notes-page__list-title-text">{title}</span>
          {n.locked ? (
            isViewingLocked ? (
              <span className="notes-page__list-lock notes-page__list-lock--open" title={t('Unlocked for viewing')} aria-label={t('Unlocked for viewing')}>
                <IcUnlock size={12} aria-hidden />
              </span>
            ) : (
              <span className="notes-page__list-lock" title={t('Locked')} aria-label={t('Locked')}>
                <IcLock size={12} aria-hidden />
              </span>
            )
          ) : null}
          <time
            className="notes-page__list-time"
            dateTime={n.updatedAt}
            title={new Date(n.updatedAt).toLocaleString(displayLocale())}
          >
            {noteTimeLabel(n.updatedAt, today)}
          </time>
        </div>
        {labels.length ? (
          <div className="notes-page__list-second">
            <RowLabels labels={labels} className="note-row-labels" />
            <div className="notes-page__list-preview">{preview}</div>
          </div>
        ) : (
          <div className="notes-page__list-preview">{preview}</div>
        )}
      </button>
    </li>
  );
});
