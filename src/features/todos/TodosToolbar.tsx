import { IcSearch, IcSliders, IcSparkles, IcTag, IcX } from '../../components/icons';
import { t, tn } from '../../lib/i18n';
import type { Label } from '../../model';
import { LabelFilterButton, LabelFilterRow } from '../labels/LabelFilter';
import {
  SORT_OPTIONS,
  STATUS_FILTER_OPTIONS,
  TODO_ITEM_VIEW_OPTIONS,
  type SortMode,
  type StatusFilter,
  type TodoItemViewMode,
} from './todoPreferences';

type Props = {
  itemViewMode: TodoItemViewMode;
  onItemViewModeChange: (mode: TodoItemViewMode) => void;
  archivedCount: number;
  search: string;
  onSearchChange: (q: string) => void;
  sortMode: SortMode;
  onSortModeChange: (mode: SortMode) => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (filter: StatusFilter) => void;
  hideDone: boolean;
  onHideDoneChange: (v: boolean) => void;
  showArchived: boolean;
  onShowArchivedChange: (v: boolean) => void;
  filtersOpen: boolean;
  onFiltersOpenChange: (open: boolean) => void;
  aiEnabled: boolean;
  onOpenExtractor: () => void;
  labels: readonly Label[];
  labelsById: ReadonlyMap<string, Label>;
  labelFilter: readonly string[];
  onLabelFilterChange: (ids: readonly string[]) => void;
};

export function TodosToolbar({
  itemViewMode,
  onItemViewModeChange,
  archivedCount,
  search,
  onSearchChange,
  sortMode,
  onSortModeChange,
  statusFilter,
  onStatusFilterChange,
  hideDone,
  onHideDoneChange,
  showArchived,
  onShowArchivedChange,
  filtersOpen,
  onFiltersOpenChange,
  aiEnabled,
  onOpenExtractor,
  labels,
  labelsById,
  labelFilter,
  onLabelFilterChange,
}: Props) {
  const activeCount =
    (sortMode !== 'manual' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (hideDone ? 1 : 0) +
    (showArchived ? 1 : 0);

  const resetFilters = () => {
    onSortModeChange('manual');
    onStatusFilterChange('all');
    onHideDoneChange(false);
    onShowArchivedChange(false);
  };

  return (
    <section className="card todos-toolbar">
      <div className="seg todos-toolbar__view-seg" role="group" aria-label={t('Task view')}>
        {TODO_ITEM_VIEW_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`seg__btn${itemViewMode === opt.value ? ' seg__btn--on' : ''}`}
            title={opt.label}
            onClick={() => onItemViewModeChange(opt.value)}
          >
            {opt.label}
            {opt.value === 'archived' && archivedCount > 0 ? (
              <span className="todos-toolbar__view-badge">{archivedCount}</span>
            ) : null}
          </button>
        ))}
      </div>

      <div className="todos-toolbar__row">
        <div className="todos-toolbar__search-wrap">
          <span className="todos-toolbar__search-ic" aria-hidden>
            <IcSearch size={15} />
          </span>
          <input
            type="search"
            className="todos-toolbar__search"
            placeholder={itemViewMode === 'archived' ? t('Search archived tasks…') : t('Search tasks…')}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label={t('Search tasks')}
          />
          {search ? (
            <button
              type="button"
              className="todos-toolbar__search-clear"
              aria-label={t('Clear search')}
              title={t('Clear search')}
              onClick={() => onSearchChange('')}
            >
              <IcX size={14} />
            </button>
          ) : null}
        </div>
        <div className="todos-toolbar__row-actions">
          {labels.length > 0 ? (
            <LabelFilterButton labels={labels} value={labelFilter} onChange={onLabelFilterChange}>
              {({ ref, open, toggle }) => (
                <button
                  ref={ref}
                  type="button"
                  className={`todos-toolbar__filters-btn${open ? ' todos-toolbar__filters-btn--open' : ''}${
                    labelFilter.length > 0 ? ' todos-toolbar__filters-btn--active' : ''
                  }`}
                  aria-haspopup="dialog"
                  aria-expanded={open}
                  title={t('Filter by label')}
                  onClick={toggle}
                >
                  <IcTag size={15} />
                  <span>{t('Labels')}</span>
                  {labelFilter.length > 0 ? (
                    <span className="todos-toolbar__filters-badge" aria-label={tn(labelFilter.length, '{n} label chosen', '{n} labels chosen')}>
                      {labelFilter.length}
                    </span>
                  ) : null}
                </button>
              )}
            </LabelFilterButton>
          ) : null}
          <button
            type="button"
            className={`todos-toolbar__filters-btn${
              filtersOpen ? ' todos-toolbar__filters-btn--open' : ''
            }${activeCount > 0 ? ' todos-toolbar__filters-btn--active' : ''}`}
            aria-expanded={filtersOpen}
            aria-controls="todos-toolbar-filters"
            onClick={() => onFiltersOpenChange(!filtersOpen)}
            title={filtersOpen ? t('Hide filters') : t('Show filters')}
          >
            <IcSliders size={15} />
            <span>{t('Filters')}</span>
            {activeCount > 0 ? (
              <span className="todos-toolbar__filters-badge" aria-label={tn(activeCount, '{n} active filters', '{n} active filters')}>
                {activeCount}
              </span>
            ) : null}
          </button>
          {aiEnabled && itemViewMode === 'active' ? (
            <button
              type="button"
              className="btn btn--ghost todos-toolbar__ai"
              onClick={onOpenExtractor}
              title={t('Paste notes and let AI extract tasks for you')}
            >
              <IcSparkles size={14} />
              <span>{t('Extract from notes')}</span>
            </button>
          ) : null}
        </div>
      </div>
      <LabelFilterRow byId={labelsById} value={labelFilter} onChange={onLabelFilterChange} />
      {filtersOpen ? (
        <div id="todos-toolbar-filters" className="todos-toolbar__filters">
          <label className="todos-toolbar__filter">
            <span className="muted small">{t('Sort')}</span>
            <select
              className="input"
              value={sortMode}
              onChange={(e) => onSortModeChange(e.target.value as SortMode)}
              aria-label={t('Sort items by')}
              title={t('Sort items by')}
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="todos-toolbar__filter">
            <span className="muted small">{t('Status')}</span>
            <select
              className="input"
              value={statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value as StatusFilter)}
              aria-label={t('Filter by status')}
              title={t('Filter by status')}
            >
              {STATUS_FILTER_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="todos-toolbar__check">
            <input type="checkbox" checked={hideDone} onChange={(e) => onHideDoneChange(e.target.checked)} />
            <span className="small">{t('Hide closed')}</span>
          </label>
          {itemViewMode === 'active' ? (
            <label className="todos-toolbar__check">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => onShowArchivedChange(e.target.checked)}
              />
              <span className="small">{t('Show archived lists')}</span>
            </label>
          ) : null}
          {activeCount > 0 ? (
            <button
              type="button"
              className="todos-toolbar__filters-reset"
              onClick={resetFilters}
              title={t('Reset all filters to their defaults')}
            >
              {t('Reset')}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
