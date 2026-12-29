import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArchiveCategoryNav } from '../features/archive/ArchiveCategoryNav';
import { ArchiveList } from '../features/archive/ArchiveList';
import { ArchivePreview } from '../features/archive/ArchivePreview';
import { useArchiveRestore } from '../features/archive/useArchiveRestore';
import { useToast } from '../components/ui/Toast';
import { IcSearch } from '../components/icons';
import { useAppData } from '../providers/AppDataContext';
import {
  ARCHIVE_CATEGORIES,
  archiveEntryKey,
  categoryCounts,
  listArchiveEntries,
  type ArchiveCategoryId,
} from '../lib/archive/archiveCategories';
import { buildArchiveIndex, type ArchiveEntry } from '../lib/archive/archiveIndex';
import { t } from '../lib/i18n';

export function ArchivePage() {
  const { data } = useAppData();
  const toast = useToast();
  const restore = useArchiveRestore();
  // `?category=notes` (from the Notes header menu) opens on that category.
  const [searchParams] = useSearchParams();
  const [category, setCategory] = useState<ArchiveCategoryId>(() => {
    const wanted = searchParams.get('category');
    return ARCHIVE_CATEGORIES.find((c) => c.id === wanted)?.id ?? 'all';
  });
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Titles and locations only; no body, content or scene is read here.
  const index = useMemo(() => buildArchiveIndex(data), [data]);
  const counts = useMemo(() => categoryCounts(index), [index]);
  const entries = useMemo(() => listArchiveEntries(index, category, query), [index, category, query]);
  const selected = entries.find((e) => archiveEntryKey(e) === selectedKey) ?? null;
  const kinds = ARCHIVE_CATEGORIES.find((c) => c.id === category)?.kinds ?? null;
  const mixedKinds = kinds === null || kinds.length > 1;

  const onRestore = (entry: ArchiveEntry) => {
    const at = entries.findIndex((e) => e === entry);
    const neighbour = entries[at + 1] ?? entries[at - 1];
    if (!restore(entry)) {
      toast.showError(t('Could not restore'), t('Changes are not being saved right now.'));
      return;
    }
    toast.showSuccess(t('Restored to {location}', { location: entry.location }));
    if (archiveEntryKey(entry) === selectedKey) setSelectedKey(neighbour ? archiveEntryKey(neighbour) : null);
  };

  return (
    <div className="page archive-page">
      <header className="page-head">
        <h1>{t('Archive')}</h1>
        <p className="muted">
          {t('Everything you archived, by name. Select one to read it; restore puts it back where it was.')}
        </p>
      </header>

      {counts.all === 0 ? (
        <p className="archive-page__empty muted">{t('Nothing is archived.')}</p>
      ) : (
        <div className="archive-page__layout">
          <ArchiveCategoryNav counts={counts} active={category} onSelect={setCategory} />
          <div className="archive-page__middle">
            <label className="archive-page__search">
              <IcSearch size={14} />
              <input
                type="search"
                value={query}
                placeholder={t('Search by title')}
                aria-label={t('Search archive by title')}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {entries.length === 0 ? (
              <p className="archive-page__empty muted">
                {query.trim() ? t('No archived items match your search.') : t('Nothing archived in this category.')}
              </p>
            ) : (
              <ArchiveList
                key={`${category}|${query}`}
                entries={entries}
                selectedKey={selectedKey}
                showKind={mixedKinds}
                onSelect={(e) => setSelectedKey(archiveEntryKey(e))}
                onRestore={onRestore}
              />
            )}
          </div>
          <div className="archive-page__preview">
            {selected ? (
              <ArchivePreview entry={selected} data={data} onRestore={onRestore} />
            ) : (
              <p className="muted">{t('Select an item to preview it.')}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
