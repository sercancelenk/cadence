import { formatDateShort } from '../../lib/datetime';
import type { TodoProgress } from '../../model';

/** "2/5" with a bar; on a closed group also the next date among the open sub-tasks. The pill toggles the group. */
export function TodoProgressPill({
  progress,
  title,
  expanded,
  onToggle,
  showNext,
}: {
  progress: TodoProgress;
  title: string;
  expanded?: boolean;
  onToggle?: () => void;
  showNext?: boolean;
}) {
  const { done, total, nextDueAt } = progress;
  const share = total > 0 ? Math.round((done / total) * 100) : 0;
  const label = `${done} of ${total} sub-tasks of ${title} done`;
  const body = (
    <>
      <span className="todo-progress__bar" aria-hidden>
        <span className="todo-progress__fill" style={{ width: `${share}%` }} />
      </span>
      <span aria-hidden>
        {done}/{total}
      </span>
    </>
  );
  return (
    <>
      {onToggle ? (
        <button
          type="button"
          className="todo-progress"
          aria-label={`${label}. ${expanded ? 'Hide' : 'Show'} sub-tasks`}
          aria-expanded={expanded}
          title={expanded ? 'Hide sub-tasks' : 'Show sub-tasks'}
          onClick={onToggle}
        >
          {body}
        </button>
      ) : (
        <span className="todo-progress" role="img" aria-label={label}>
          {body}
        </span>
      )}
      {showNext && nextDueAt ? <span className="todo-progress__next">Next: {formatDateShort(nextDueAt)}</span> : null}
    </>
  );
}
