import { useRef, useState, type ReactNode } from 'react';
import { IcPlus } from '../../components/icons';
import { isTodoOpen, type TodoItem, type TodoProgress } from '../../model';

/**
 * The sub-tasks under a parent row, one level in, with a line under the parent's circle. Below them: the line that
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
  onAdd?: (parentId: string, title: string) => void;
  onAddExisting?: (parentId: string) => void;
  onFinishParent: () => void;
}) {
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const allDone = !!progress && progress.total > 0 && progress.open === 0 && isTodoOpen(parent.status) && !archivedView && !folded;
  const canAdd = !archivedView && parent.archived !== true;

  const add = () => {
    const title = draft.trim();
    if (!title || !onAdd) return;
    onAdd(parent.id, title);
    setDraft('');
    input.current?.focus();
  };

  return (
    <li className="todos-subtasks" data-parent-id={parent.id}>
      <div className="todos-subtasks__body">
        {rows.length > 0 ? (
          <ul className="todos-subtasks__list" aria-label={`Sub-tasks of ${parent.title}`}>
            {rows}
          </ul>
        ) : null}
        {allDone ? (
          <div className="todos-subtasks__done" role="status">
            <span>{progress.total === 1 ? 'The sub-task is done.' : `All ${progress.total} sub-tasks are done.`}</span>
            <button type="button" className="todos-subtasks__link" onClick={onFinishParent}>
              Mark this task done
            </button>
          </div>
        ) : null}
        {canAdd && adding && onAdd ? (
          <div className="todos-subtasks__add-form">
            <input
              ref={input}
              className="input todos-subtasks__input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Sub-task title"
              aria-label={`New sub-task of ${parent.title}`}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  add();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setDraft('');
                  onAddingChange(false);
                }
              }}
            />
            <button type="button" className="btn btn--small btn--primary" onClick={add} disabled={!draft.trim()}>
              Add
            </button>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                setDraft('');
                onAddingChange(false);
              }}
            >
              Done
            </button>
          </div>
        ) : canAdd && !folded && (onAdd || onAddExisting) ? (
          <div className="todos-subtasks__adds">
            {onAdd ? (
              <button type="button" className="todos-subtasks__link" onClick={() => onAddingChange(true)}>
                <IcPlus size={14} strokeWidth={2.5} /> Add sub-task
              </button>
            ) : null}
            {onAddExisting ? (
              <button type="button" className="todos-subtasks__link" onClick={() => onAddExisting(parent.id)}>
                Add existing tasks…
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
