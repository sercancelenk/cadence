import { useState } from 'react';
import { TODO_STATUS_OPTIONS, isTodoOpen, type TodoItem, type TodoStatus } from '../../model';
import { t } from '../../lib/i18n';

/**
 * The sub-tasks of the task in the edit dialog. Each change here is a change of that sub-task and is saved at once;
 * the dialog's own fields keep their rule of writing only what changed, on Save.
 */
export function PlanningSubtaskSection({
  subtasks,
  onStatus,
  onAdd,
}: {
  subtasks: readonly TodoItem[];
  onStatus: (id: string, status: TodoStatus) => void;
  onAdd?: (title: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const title = draft.trim();
    if (!title || !onAdd) return;
    onAdd(title);
    setDraft('');
  };
  return (
    <section className="planning-edit__field" aria-label={t('Sub-tasks')}>
      <span className="planning-edit__label">{t('Sub-tasks')}</span>
      <div className="planning-subtasks">
        {subtasks.length === 0 ? <p className="muted small">{t('None yet.')}</p> : null}
        {subtasks.map((sub) => {
          const done = sub.status === 'done';
          return (
            <div key={sub.id} className={`planning-subtasks__row${isTodoOpen(sub.status) ? '' : ' planning-subtasks__row--closed'}`}>
              <button
                type="button"
                role="checkbox"
                aria-checked={done}
                className="planning-subtasks__check"
                aria-label={done ? t('Reopen: {title}', { title: sub.title }) : t('Mark done: {title}', { title: sub.title })}
                onClick={() => onStatus(sub.id, done ? 'todo' : 'done')}
              />
              <span className="planning-subtasks__title">{sub.title}</span>
              <select
                aria-label={t('Status of {title}', { title: sub.title })}
                value={sub.status}
                onChange={(e) => onStatus(sub.id, e.target.value as TodoStatus)}
              >
                {TODO_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        {onAdd ? (
          <div className="planning-subtasks__add">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t('Sub-task title')}
              aria-label={t('New sub-task title')}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  add();
                }
              }}
            />
            <button type="button" className="btn btn--small" onClick={add} disabled={!draft.trim()}>
              {t('Add sub-task')}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
