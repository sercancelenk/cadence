import type { DragEvent } from 'react';
import type { TodoGroup, TodoItem } from '../../model';
import { t, tx } from '../../lib/i18n';

type Props = {
  allGroupsSorted: TodoGroup[];
  todoItems: TodoItem[];
  showArchived: boolean;
  onShowArchived: () => void;
};

export function TodosFilteredEmptyHint({
  allGroupsSorted,
  todoItems,
  showArchived,
  onShowArchived,
}: Props) {
  const archived = allGroupsSorted.filter((g) => g.archived).length;
  const allArchived = archived > 0 && archived === allGroupsSorted.length;
  const itemsInArchived = todoItems.filter((it) =>
    allGroupsSorted.some((g) => g.id === it.groupId && g.archived),
  ).length;

  return (
    <section
      className={`card todos-empty-hint${allArchived ? ' todos-empty-hint--alarm' : ''}`}
      role={allArchived ? 'alert' : undefined}
    >
      <h3 className="todos-empty-hint__title">
        {allArchived
          ? t('⚠ Your data is safe — all {n} of your lists are archived ({items} items inside).', {
              n: archived,
              items: itemsInArchived,
            })
          : t('No lists match the current filters.')}
      </h3>
      <p className="muted small todos-empty-hint__body">
        {allArchived
          ? t(
              'Your todos are still on disk. Click below to bring them back, or pick "Unarchive" from each list\'s menu to permanently restore it. (You can also restore an earlier snapshot from Settings → Backups & Recovery.)',
            )
          : t('Adjust the status filter or search box above, or create a new list below.')}
      </p>
      {allArchived && !showArchived ? (
        <button type="button" className="btn btn--primary" onClick={onShowArchived}>
          {t('Show archived lists')}
        </button>
      ) : null}
    </section>
  );
}

/**
 * Nothing on the page passes the label or priority filter: every list is left out then, so the page says why it is
 * empty. `by`: which of the two is on. The button clears both.
 */
export function TodosNoLabelMatchHint({ by = 'label', onClear }: { by?: 'label' | 'priority' | 'both'; onClear: () => void }) {
  return (
    <section className="card todos-empty-hint">
      <h3 className="todos-empty-hint__title">
        {by === 'label'
          ? t('No tasks match the label filter')
          : by === 'priority'
            ? t('No tasks match the priority filter')
            : t('No tasks match the label and priority filters')}
      </h3>
      <p className="muted small todos-empty-hint__body">
        {by === 'both' ? t('Your tasks are all still here. Clear the filters to see them.') : t('Your tasks are all still here. Clear the filter to see them.')}
      </p>
      <button type="button" className="btn btn--ghost" onClick={onClear}>
        {by === 'both' ? t('Clear filters') : t('Clear filter')}
      </button>
    </section>
  );
}

export function TodosArchivedEmptyHint() {
  return (
    <section className="card todos-empty-hint">
      <h3 className="todos-empty-hint__title">{t('No archived tasks')}</h3>
      <p className="muted small todos-empty-hint__body">
        {tx(
          'Archive a task from the <b>Active</b> view using the archive icon on its row. Archived tasks stay on disk and can be restored anytime.',
          { b: (c) => <strong>{c}</strong> },
        )}
      </p>
    </section>
  );
}

export function TodosNoListsHint() {
  return (
    <section className="card todos-empty-hint">
      <h3 className="todos-empty-hint__title">{t('No lists yet')}</h3>
      <p className="muted small todos-empty-hint__body">
        {tx('Use <b>Add list</b> at the top of the page to create your first list.', { b: (c) => <strong>{c}</strong> })}
      </p>
    </section>
  );
}

export function TodosGroupDropTail({
  active,
  isDropTarget,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  active: boolean;
  isDropTarget: boolean;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent) => void;
}) {
  if (!active) return null;
  return (
    <div
      className={`todos-drop-tail${isDropTarget ? ' todos-drop-tail--active' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {t('Drop here to move to the end')}
    </div>
  );
}
