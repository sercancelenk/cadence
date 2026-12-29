import { formatDateShort, formatTimeOnly } from '../../lib/datetime';
import { isPlanningTodoOverdue } from '../../lib/planningMatrix';
import { t } from '../../lib/i18n';
import { PRIORITY_OPTIONS, type TodoItem } from '../../model';
import { priorityShort } from '../todos/todoUiUtils';

/** Compact due + priority chips for planning cards and focus rows. */
export function PlanningTaskMeta({ item }: { item: TodoItem }) {
  const overdue = isPlanningTodoOverdue(item);
  const prio = item.priority
    ? PRIORITY_OPTIONS.find((o) => o.value === item.priority)
    : undefined;
  const dueDate = formatDateShort(item.dueAt);
  const dueTime = formatTimeOnly(item.dueAt);

  if (!dueDate && !prio) return null;

  return (
    <span className="planning-task-meta">
      {dueDate ? (
        <span
          className={`planning-task-meta__due${overdue ? ' planning-task-meta__due--overdue' : ''}`}
          title={overdue ? t('Overdue · {date}', { date: `${dueDate}${dueTime ? ` ${dueTime}` : ''}` }) : undefined}
        >
          {overdue ? t('Overdue · {date}', { date: dueDate }) : t('Due {date}', { date: dueDate })}
          {dueTime ? ` · ${dueTime}` : ''}
        </span>
      ) : null}
      {prio ? (
        <span
          className={`planning-task-meta__prio planning-task-meta__prio--${prio.value}`}
          title={t('Priority: {priority}', { priority: prio.label })}
        >
          {priorityShort(prio.value)}
        </span>
      ) : null}
    </span>
  );
}
