import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppModal, AppModalActions } from '../../components/ui/AppModal';
import { IcSearch } from '../../components/icons';
import { t, tn, tx } from '../../lib/i18n';
import {
  filterCandidatesDueSoon,
  PLANNING_QUADRANT_META,
  PLANNING_UNSORTED_META,
  sortPlanningCandidates,
  type PlanningQuadrant,
} from '../../lib/planningMatrix';
import { plainTextFromBodyFields } from '../../lib/richTextBody';
import { PATH_TODOS } from '../../lib/routes';
import { todoTree, type TodoGroup, type TodoItem } from '../../model';
import { PlanningTaskMeta } from './PlanningTaskMeta';

export type AddToPlanningModalProps = {
  candidates: TodoItem[];
  groups?: TodoGroup[];
  onAddMany: (ids: string[], quadrant: PlanningQuadrant) => void;
  onClose: () => void;
  /** Every task, to name the parent of a sub-task. Adding a parent adds only the parent. */
  allItems?: readonly TodoItem[];
};

const ALL_LISTS = '';

const TARGETS: { id: PlanningQuadrant; title: string }[] = [
  { id: PLANNING_UNSORTED_META.id, title: PLANNING_UNSORTED_META.title },
  ...PLANNING_QUADRANT_META.map((m) => ({ id: m.id, title: m.title })),
];

export function AddToPlanningModal({
  candidates,
  groups = [],
  onAddMany,
  onClose,
  allItems = candidates,
}: AddToPlanningModalProps) {
  const parentTitle = useMemo(() => {
    const { parentOf } = todoTree(allItems);
    const byId = new Map(allItems.map((todo) => [todo.id, todo.title]));
    return (id: string) => {
      const p = parentOf.get(id);
      return p ? byId.get(p) : undefined;
    };
  }, [allItems]);
  const [query, setQuery] = useState('');
  const [dueSoonOnly, setDueSoonOnly] = useState(false);
  const [listId, setListId] = useState(ALL_LISTS);
  const [target, setTarget] = useState<PlanningQuadrant>('unsorted');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);

  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const listsWithCandidates = useMemo(() => {
    const ids = new Set(candidates.map((c) => c.groupId));
    return groups.filter((g) => ids.has(g.id));
  }, [candidates, groups]);

  const sortedAll = useMemo(() => sortPlanningCandidates(candidates), [candidates]);

  const filtered = useMemo(() => {
    let base = dueSoonOnly ? filterCandidatesDueSoon(sortedAll, 7) : sortedAll;
    if (listId) base = base.filter((item) => item.groupId === listId);
    const q = query.trim().toLowerCase();
    return !q
      ? base
      : base.filter(
          (item) => item.title.toLowerCase().includes(q) || plainTextFromBodyFields(item).toLowerCase().includes(q),
        );
  }, [sortedAll, dueSoonOnly, listId, query]);

  // Selection survives search and filters: a ticked task that is filtered out is still added.
  const selectedIds = useMemo(() => sortedAll.map((i) => i.id).filter((id) => selected.has(id)), [sortedAll, selected]);
  const visibleIds = useMemo(() => new Set(filtered.map((i) => i.id)), [filtered]);
  const hiddenSelected = selectedIds.filter((id) => !visibleIds.has(id)).length;
  const visibleSelected = filtered.filter((i) => selected.has(i.id)).length;
  const allVisibleSelected = filtered.length > 0 && visibleSelected === filtered.length;
  const addCount = selectedIds.length;

  const toggle = (id: string, range: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const from = anchor.current ? filtered.findIndex((i) => i.id === anchor.current) : -1;
      const to = filtered.findIndex((i) => i.id === id);
      if (range && from >= 0 && to >= 0) {
        const turnOn = !prev.has(id);
        const [a, b] = from < to ? [from, to] : [to, from];
        for (const item of filtered.slice(a, b + 1)) {
          if (turnOn) next.add(item.id);
          else next.delete(item.id);
        }
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      anchor.current = id;
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const item of filtered) {
        if (allVisibleSelected) next.delete(item.id);
        else next.add(item.id);
      }
      return next;
    });
  };

  const confirm = () => {
    if (addCount === 0) return;
    onAddMany(selectedIds, target);
  };

  const targetTitle = TARGETS.find((option) => option.id === target)?.title ?? t('Unsorted');

  return (
    <AppModal
      title={t('Add from to-dos')}
      onClose={onClose}
      size="lg"
      layout="flex"
      showCloseButton
      panelClassName="planning-add-dialog"
      bodyClassName="planning-add-dialog__body"
      footer={
        <div className="planning-add-dialog__footer">
          <label className="planning-add-dialog__target small">
            <span>{t('Add to')}</span>
            <select value={target} onChange={(e) => setTarget(e.target.value as PlanningQuadrant)} aria-label={t('Add to quadrant')}>
              {TARGETS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.title}
                </option>
              ))}
            </select>
          </label>
          <AppModalActions
            onCancel={onClose}
            onConfirm={confirm}
            cancelLabel={t('Cancel')}
            confirmLabel={
              addCount === 0
                ? t('Add selected')
                : target === 'unsorted'
                  ? tn(addCount, 'Add {n} task', 'Add {n} tasks')
                  : tn(addCount, 'Add {n} task to {box}', 'Add {n} tasks to {box}', { box: targetTitle })
            }
            confirmDisabled={addCount === 0}
          />
        </div>
      }
    >
      <div
        className="planning-add-dialog__content"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            confirm();
          }
        }}
      >
        <label className="planning-add-dialog__search">
          <IcSearch size={16} aria-hidden />
          <input
            type="search"
            placeholder={t('Search title or details…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </label>
        <div className="planning-add-dialog__filters">
          <button
            type="button"
            className={`planning-add-dialog__chip${!dueSoonOnly ? ' is-active' : ''}`}
            aria-pressed={!dueSoonOnly}
            onClick={() => setDueSoonOnly(false)}
          >
            {t('All open')}
          </button>
          <button
            type="button"
            className={`planning-add-dialog__chip${dueSoonOnly ? ' is-active' : ''}`}
            aria-pressed={dueSoonOnly}
            onClick={() => setDueSoonOnly(true)}
            title={t('Overdue or due within the next 7 days')}
          >
            {t('Due soon')}
          </button>
          {listsWithCandidates.length > 1 ? (
            <select
              className="planning-add-dialog__list-filter"
              aria-label={t('Filter by list')}
              value={listId}
              onChange={(e) => setListId(e.target.value)}
            >
              <option value={ALL_LISTS}>{t('All lists')}</option>
              {listsWithCandidates.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        {filtered.length > 0 ? (
          <div className="planning-add-dialog__select-bar">
            <label className="planning-add-dialog__select-all">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                ref={(el) => {
                  if (el) el.indeterminate = visibleSelected > 0 && !allVisibleSelected;
                }}
                onChange={toggleAllVisible}
              />
              <span>{t('Select all ({n})', { n: filtered.length })}</span>
            </label>
            <span className="planning-add-dialog__count muted small" aria-live="polite">
              {hiddenSelected > 0
                ? t('{n} selected · {hidden} hidden by search or filter', { n: selectedIds.length, hidden: hiddenSelected })
                : t('{n} selected', { n: selectedIds.length })}
            </span>
            {selectedIds.length > 0 ? (
              <button type="button" className="planning-add-dialog__chip planning-add-dialog__chip--ghost" onClick={() => setSelected(new Set())}>
                {t('Clear selection')}
              </button>
            ) : null}
          </div>
        ) : null}
        {filtered.length === 0 ? (
          <p className="planning-add-dialog__empty muted">
            {candidates.length === 0 ? (
              <>
                {tx('All open to-dos are already in Planning. <a>Create or reopen a task in To-dos</a> to add more here.', {
                  a: (c) => (
                    <Link to={PATH_TODOS} className="planning-add-dialog__empty-link" onClick={onClose}>
                      {c}
                    </Link>
                  ),
                })}
              </>
            ) : dueSoonOnly ? (
              t('No open to-dos due soon (or overdue).')
            ) : (
              t('No matching to-dos for this search.')
            )}
          </p>
        ) : (
          <ul className="planning-add-dialog__list">
            {filtered.map((item) => {
              const checked = selected.has(item.id);
              return (
                <li key={item.id}>
                  <label
                    className={`planning-add-dialog__row${checked ? ' is-selected' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => undefined}
                      onClick={(e) => toggle(item.id, e.shiftKey)}
                    />
                    <span className="planning-add-dialog__title">{item.title}</span>
                    <span className="planning-add-dialog__row-meta muted small">
                      <span className="planning-add-dialog__list-name">{groupById.get(item.groupId)?.name ?? t('List')}</span>
                      {parentTitle(item.id) ? (
                        <span className="planning-card__parent">
                          <span aria-hidden>↳ </span>
                          <span className="sr-only">{t('Sub-task of')} </span>
                          {parentTitle(item.id)}
                        </span>
                      ) : null}
                      <PlanningTaskMeta item={item} />
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </AppModal>
  );
}
