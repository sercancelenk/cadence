import { ARCHIVE_CATEGORIES, type ArchiveCategoryId } from '../../lib/archive/archiveCategories';
import { t } from '../../lib/i18n';

type Props = {
  counts: Record<ArchiveCategoryId, number>;
  active: ArchiveCategoryId;
  onSelect: (id: ArchiveCategoryId) => void;
};

export function ArchiveCategoryNav({ counts, active, onSelect }: Props) {
  return (
    <nav className="archive-nav" aria-label={t('Archive categories')}>
      {ARCHIVE_CATEGORIES.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`archive-nav__item${c.id === active ? ' archive-nav__item--active' : ''}`}
          aria-current={c.id === active ? 'true' : undefined}
          aria-label={t('{category}, {count}', { category: c.label, count: counts[c.id] })}
          onClick={() => onSelect(c.id)}
        >
          <span>{c.label}</span>
          <span className="archive-nav__count">{counts[c.id]}</span>
        </button>
      ))}
    </nav>
  );
}
