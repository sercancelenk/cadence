import { Fragment, useId, useRef } from 'react';
import { IcFlag, IcSearch, IcSliders, IcSparkles, IcTag, IcX } from '../../components/icons';
import { t, tc, tn } from '../../lib/i18n';
import { PRIORITY_OPTIONS, type Label, type Priority } from '../../model';
import { LabelFilterButton, LabelFilterRow } from '../labels/LabelFilter';
import { labelFilterOn, type LabelFilterValue } from '../labels/labelFilterModel';
import { useFocusWhenLost } from '../labels/useFocusWhenLost';
import { NO_PRIORITY_FILTER, togglePriority, type PriorityFilter } from './priorityFilter';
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
  labelFilter: LabelFilterValue;
  onLabelFilterChange: (value: LabelFilterValue) => void;
  /** Lasts while the page is open, never stored (like the label filter). */
  priorityFilter: PriorityFilter;
  onPriorityFilterChange: (value: PriorityFilter) => void;
};

/** Priority chips take the colours of labels: the same chip, a flag in front. */
const PRIORITY_TONE: Record<Priority, string> = { urgent: 'coral', high: 'amber', normal: 'blue', low: 'slate' };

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
  priorityFilter,
  onPriorityFilterChange,
}: Props) {
  const activeCount =
    (sortMode !== 'manual' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (priorityFilter.length > 0 ? 1 : 0) +
    (hideDone ? 1 : 0) +
    (showArchived ? 1 : 0);
  const labelCount = labelFilter.include.length + labelFilter.exclude.length;
  const priorityHeading = useId();
  const filtersButton = useRef<HTMLButtonElement>(null);
  const priorityClear = useRef<HTMLButtonElement>(null);
  // The last × of the priority row takes the row away: focus goes to the chips left, else to the Filters button.
  useFocusWhenLost(priorityFilter.length, priorityClear);
  useFocusWhenLost(priorityFilter.length === 0, filtersButton);

  const resetFilters = () => {
    onSortModeChange('manual');
    onStatusFilterChange('all');
    onPriorityFilterChange(NO_PRIORITY_FILTER);
    onHideDoneChange(false);
    onShowArchivedChange(false);
  };
  const priorityChosen = PRIORITY_OPTIONS.filter((o) => priorityFilter.includes(o.value));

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
                    labelFilterOn(labelFilter) ? ' todos-toolbar__filters-btn--active' : ''
                  }`}
                  aria-haspopup="dialog"
                  aria-expanded={open}
                  title={t('Filter by label')}
                  onClick={toggle}
                >
                  <IcTag size={15} />
                  <span>{t('Labels')}</span>
                  {labelCount > 0 ? (
                    <span className="todos-toolbar__filters-badge" aria-label={tn(labelCount, '{n} label chosen', '{n} labels chosen')}>
                      {labelCount}
                    </span>
                  ) : null}
                </button>
              )}
            </LabelFilterButton>
          ) : null}
          <button
            ref={filtersButton}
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
      {priorityChosen.length > 0 ? (
        <div className="label-filter-row todos-toolbar__priority-row" role="group" aria-label={t('Priority filter')}>
          <span className="label-filter-row__lead">{t('Priority:')}</span>
          {priorityChosen.map((o, i) => {
            const remove = t('Remove {priority} from the filter', { priority: o.label });
            return (
              <Fragment key={o.value}>
                {i > 0 ? <span className="label-filter-row__join">{tc('label filter', 'or')}</span> : null}
                <span className="label-chip label-chip--editable" data-label-tone={PRIORITY_TONE[o.value]}>
                  <span className="label-chip__open label-chip__open--still todos-toolbar__priority-chip">
                    <IcFlag size={12} />
                    <span className="label-chip__name">{o.label}</span>
                  </span>
                  <button
                    type="button"
                    className="label-chip__remove"
                    title={remove}
                    aria-label={remove}
                    onClick={() => onPriorityFilterChange(togglePriority(priorityFilter, o.value, false))}
                  >
                    <IcX size={11} />
                  </button>
                </span>
              </Fragment>
            );
          })}
          <button ref={priorityClear} type="button" className="label-filter-row__clear" aria-label={t('Clear filter: priority')} onClick={() => onPriorityFilterChange(NO_PRIORITY_FILTER)}>
            {t('Clear filter')}
          </button>
        </div>
      ) : null}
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
          <div className="todos-toolbar__filter" role="group" aria-labelledby={priorityHeading}>
            <span id={priorityHeading} className="muted small">
              {t('Priority')}
            </span>
            <span className="todos-toolbar__priorities">
              {PRIORITY_OPTIONS.map((o) => {
                const on = priorityFilter.includes(o.value);
                return (
                  <button
                    key={o.value}
                    type="button"
                    className={`todos-toolbar__priority todos-toolbar__priority--${o.value}`}
                    aria-pressed={on}
                    title={o.value === 'normal' ? t('Normal, and tasks with no priority') : undefined}
                    onClick={() => onPriorityFilterChange(togglePriority(priorityFilter, o.value, !on))}
                  >
                    <IcFlag size={12} />
                    {o.label}
                  </button>
                );
              })}
            </span>
          </div>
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
