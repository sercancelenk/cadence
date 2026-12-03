import { ARCHIVE_CATEGORIES, type ArchiveCategoryId } from '../../lib/archive/archiveCategories';

type Props = {
  counts: Record<ArchiveCategoryId, number>;
  active: ArchiveCategoryId;
  onSelect: (id: ArchiveCategoryId) => void;
};

export function ArchiveCategoryNav({ counts, active, onSelect }: Props) {
  return (
    <nav className="archive-nav" aria-label="Archive categories">
      {ARCHIVE_CATEGORIES.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`archive-nav__item${c.id === active ? ' archive-nav__item--active' : ''}`}
          aria-current={c.id === active ? 'true' : undefined}
          aria-label={`${c.label}, ${counts[c.id]}`}
          onClick={() => onSelect(c.id)}
        >
          <span>{c.label}</span>
          <span className="archive-nav__count">{counts[c.id]}</span>
        </button>
      ))}
    </nav>
  );
}
