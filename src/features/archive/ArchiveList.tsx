import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { ARCHIVE_KIND_LABEL, archiveEntryKey } from '../../lib/archive/archiveCategories';
import type { ArchiveEntry } from '../../lib/archive/archiveIndex';
import { IcArchiveRestore } from '../../components/icons';
import { displayLocale, t, tc } from '../../lib/i18n';

/** Rows rendered before "Show more"; rows are plain text, this just bounds the DOM. */
export const ARCHIVE_PAGE_SIZE = 200;

export function formatArchivedAt(iso: string | undefined): string {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(displayLocale()) : '—';
}

type RestoreButtonProps = {
  entry: ArchiveEntry;
  className: string;
  tabIndex?: number;
  onRestore: (entry: ArchiveEntry, button: HTMLButtonElement) => void;
};

/**
 * Restore for one entry. Only the first click of a multi-click counts: after a
 * restore the next record's Restore button takes the clicked spot, so a
 * double-click would otherwise restore that record too.
 */
export function RestoreButton({ entry, className, tabIndex, onRestore }: RestoreButtonProps) {
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail > 1) return;
    onRestore(entry, event.currentTarget);
  };
  return (
    <button type="button" className={className} aria-label={tc('archive', 'Restore {title}', { title: entry.title })} tabIndex={tabIndex} onClick={onClick}>
      <IcArchiveRestore size={14} />
      <span>{entry.kind === 'team' ? t('Restore as active') : tc('archive', 'Restore')}</span>
    </button>
  );
}

type Props = {
  entries: readonly ArchiveEntry[];
  selectedKey: string | null;
  showKind: boolean;
  onSelect: (entry: ArchiveEntry) => void;
  onRestore: (entry: ArchiveEntry) => void;
};

/** Mount with a `key` of category + query so the "Show more" count resets with them. */
export function ArchiveList({ entries, selectedKey, showKind, onSelect, onRestore }: Props) {
  const [limit, setLimit] = useState(ARCHIVE_PAGE_SIZE);
  const listRef = useRef<HTMLUListElement>(null);
  const shown = entries.slice(0, limit);
  // Roving tabindex: the selected row is the tab stop, or the first row when nothing is selected.
  const tabKey = selectedKey && shown.some((e) => archiveEntryKey(e) === selectedKey) ? selectedKey : shown[0] ? archiveEntryKey(shown[0]) : '';

  const rowButtons = () => Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('.archive-row__main') ?? []);

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    const rows = rowButtons();
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = rows[at + step];
    if (at < 0 || !next) return;
    event.preventDefault();
    next.focus();
    next.click();
  };

  // The restored row leaves the list; keep keyboard focus on its neighbour instead of losing it to <body>.
  const restoreRow = (entry: ArchiveEntry, button: HTMLButtonElement) => {
    const hadFocus = document.activeElement === button;
    const rows = rowButtons();
    const at = rows.findIndex((r) => r.parentElement === button.parentElement);
    const neighbour = rows[at + 1] ?? rows[at - 1];
    onRestore(entry);
    if (hadFocus) neighbour?.focus();
  };

  return (
    <>
      <ul ref={listRef} className="archive-list" aria-label={t('Archived items')} onKeyDown={onKeyDown}>
        {shown.map((e) => {
          const key = archiveEntryKey(e);
          const selected = key === selectedKey;
          return (
            <li key={key} className={`archive-row${selected ? ' archive-row--selected' : ''}`}>
              <button
                type="button"
                className="archive-row__main"
                aria-current={selected ? 'true' : undefined}
                tabIndex={key === tabKey ? 0 : -1}
                onClick={() => onSelect(e)}
              >
                <span className="archive-row__title">{e.title}</span>
                <span className="archive-row__meta muted small">
                  {showKind ? <span className="archive-row__kind">{ARCHIVE_KIND_LABEL[e.kind]}</span> : null}
                  <span>{e.location}</span>
                  <span>{t('Archived {date}', { date: formatArchivedAt(e.archivedAt) })}</span>
                </span>
              </button>
              <RestoreButton
                entry={e}
                className="btn btn--ghost btn--small archive-row__restore"
                tabIndex={selected ? 0 : -1}
                onRestore={restoreRow}
              />
            </li>
          );
        })}
      </ul>
      {entries.length > shown.length ? (
        <button type="button" className="btn btn--secondary archive-list__more" onClick={() => setLimit((n) => n + ARCHIVE_PAGE_SIZE)}>
          {t('Show more ({n} more)', { n: entries.length - shown.length })}
        </button>
      ) : null}
    </>
  );
}
