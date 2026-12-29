import { useRef, type ReactNode } from 'react';
import { IcPlus } from '../../components/icons';
import { t } from '../../lib/i18n';
import { isTodoOpen, type TodoItem, type TodoProgress } from '../../model';
import { TodoAddField } from './TodoAddField';

/**
 * The sub-tasks under a parent row, one level in, each tied to the parent's circle by a line. Below them: the line that
 * offers to close the parent once every sub-task is done (it never closes by itself), and the add controls.
 */
export function TodoSubtaskGroup({
  parent,
  progress,
  rows,
  archivedView,
  folded = false,
  adding,
  onAddingChange,
  draft,
  onDraftChange,
  onAdd,
  onAddExisting,
  onFinishParent,
}: {
  parent: TodoItem;
  progress: TodoProgress | null;
  rows: ReactNode[];
  archivedView: boolean;
  /** The group is closed and only what holds unsaved words is still shown. */
  folded?: boolean;
  adding: boolean;
  onAddingChange: (open: boolean) => void;
  /** The words in the add field; kept by the list, so closing the field or folding the group does not drop them. */
  draft: string;
  onDraftChange: (draft: string) => void;
  /** False when nothing was added: the words stay in the field. */
  onAdd?: (parentId: string, title: string) => void | boolean;
  onAddExisting?: (parentId: string) => void;
  onFinishParent: () => void;
}) {
  const allDone = !!progress && progress.total > 0 && progress.open === 0 && isTodoOpen(parent.status) && !archivedView && !folded;
  const canAdd = !archivedView && parent.archived !== true;

  const root = useRef<HTMLLIElement>(null);
  const add = () => {
    const title = draft.trim();
    if (!title || !onAdd) return;
    if (onAdd(parent.id, title) !== false) onDraftChange('');
  };

  return (
    <li ref={root} className="todos-subtasks" data-parent-id={parent.id}>
      <div className="todos-subtasks__body">
        {rows.length > 0 ? (
          <ul className="todos-subtasks__list" aria-label={t('Sub-tasks of {title}', { title: parent.title })}>
            {rows}
          </ul>
        ) : null}
        {allDone ? (
          <div className="todos-subtasks__done" role="status">
            <span>{progress.total === 1 ? t('The sub-task is done.') : t('All {n} sub-tasks are done.', { n: progress.total })}</span>
            <button type="button" className="todos-subtasks__link" onClick={onFinishParent}>
              {t('Mark this task done')}
            </button>
          </div>
        ) : null}
        {canAdd && adding && onAdd ? (
          <TodoAddField
            level="sub"
            value={draft}
            onChange={onDraftChange}
            onAdd={add}
            onClose={() => {
              const title = root.current?.previousElementSibling?.querySelector<HTMLElement>('.todos-row__title');
              onAddingChange(false);
              title?.focus({ preventScroll: true });
            }}
            label={t('New sub-task of {title}', { title: parent.title })}
            placeholder={t('Sub-task title')}
          />
        ) : canAdd && !folded && (onAdd || onAddExisting) ? (
          <div className="todos-subtasks__adds">
            {onAdd ? (
              <button type="button" className="todos-subtasks__add" onClick={() => onAddingChange(true)}>
                <IcPlus size={14} strokeWidth={2.5} /> {t('Add sub-task')}
              </button>
            ) : null}
            {onAddExisting ? (
              <button type="button" className="todos-subtasks__add" onClick={() => onAddExisting(parent.id)}>
                {t('Add existing tasks…')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
