import { useEffect, useMemo, useRef, useState } from 'react';
import { AppModal } from '../../components/ui/AppModal';
import { t, tn } from '../../lib/i18n';
import type { TodoGroup, TodoItem } from '../../model';

export type FinishChoice = 'all' | 'one';

/** Closing a parent while some of its sub-tasks are still open: finish (or cancel) those too, or only the parent. */
export function FinishSubtasksDialog({
  title,
  openCount,
  status,
  onChoose,
}: {
  title: string;
  openCount: number;
  status: 'done' | 'cancelled';
  onChoose: (choice: FinishChoice | null) => void;
}) {
  const cancelled = status === 'cancelled';
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  return (
    <AppModal
      size="sm"
      title={cancelled ? t('Cancel the sub-tasks too?') : t('Finish the sub-tasks too?')}
      description={tn(openCount, '{n} sub-task of “{title}” is still open.', '{n} sub-tasks of “{title}” are still open.', { title })}
      onClose={() => onChoose(null)}
      footer={
        <div className="app-modal__actions todo-choice__actions">
          <button ref={back} type="button" className="app-modal__btn-cancel" onClick={() => onChoose(null)}>
            {cancelled ? t('Go back') : t('Cancel')}
          </button>
          <button type="button" className="app-modal__btn-cancel" onClick={() => onChoose('one')}>
            {t('Only this one')}
          </button>
          <button type="button" className="app-modal__btn-confirm" onClick={() => onChoose('all')}>
            {cancelled ? t('Cancel those too') : t('Finish those too')}
          </button>
        </div>
      }
    />
  );
}

export type DeleteChoice = 'all' | 'one';

/**
 * Deleting a parent never happens directly. The main button deletes exactly the sub-tasks named here with it; the
 * quieter one deletes only the parent, its sub-tasks stay as ordinary tasks. Cancel has the focus.
 */
export function DeleteParentDialog({
  item,
  subtasks,
  onChoose,
}: {
  item: TodoItem;
  subtasks: readonly TodoItem[];
  onChoose: (choice: DeleteChoice | null) => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  const n = subtasks.length;
  const open = subtasks.filter((t) => t.status === 'todo' || t.status === 'in_progress').length;
  const description =
    open === 0
      ? tn(
          n,
          'It has {n} sub-task, none of them open. Delete them with it, or keep them as separate tasks.',
          'It has {n} sub-tasks, none of them open. Delete them with it, or keep them as separate tasks.',
        )
      : open === n
        ? tn(
            n,
            'It has {n} sub-task, still open. Delete them with it, or keep them as separate tasks.',
            'It has {n} sub-tasks, all {n} still open. Delete them with it, or keep them as separate tasks.',
          )
        : tn(
            n,
            'It has {n} sub-task, {open} of them still open. Delete them with it, or keep them as separate tasks.',
            'It has {n} sub-tasks, {open} of them still open. Delete them with it, or keep them as separate tasks.',
            { open },
          );
  return (
    <AppModal
      size="sm"
      title={t('Delete “{title}”?', { title: item.title })}
      description={description}
      onClose={() => onChoose(null)}
      footer={
        <div className="app-modal__actions todo-choice__actions">
          <button ref={cancel} type="button" className="app-modal__btn-cancel" onClick={() => onChoose(null)}>
            {t('Cancel')}
          </button>
          <button type="button" className="app-modal__btn-cancel" onClick={() => onChoose('one')}>
            {t('Delete only this task')}
          </button>
          <button
            type="button"
            className="app-modal__btn-confirm app-modal__btn-confirm--danger"
            onClick={() => onChoose('all')}
          >
            {tn(n, 'Delete with {n} sub-task', 'Delete with {n} sub-tasks')}
          </button>
        </div>
      }
    />
  );
}

export type TaskChoice = { item: TodoItem; group: TodoGroup | undefined };

/** Tasks grouped by list, the given list first. */
function byList(choices: readonly TaskChoice[], firstGroupId: string) {
  const groups = new Map<string, { name: string; items: TodoItem[] }>();
  const sorted = [...choices].sort((a, b) => Number(b.item.groupId === firstGroupId) - Number(a.item.groupId === firstGroupId));
  for (const c of sorted) {
    const key = c.item.groupId;
    const at = groups.get(key);
    if (at) at.items.push(c.item);
    else groups.set(key, { name: c.group?.name ?? t('Other list'), items: [c.item] });
  }
  return [...groups.entries()];
}

function matchesQuery(t: TodoItem, q: string) {
  const s = q.trim().toLowerCase();
  return !s || t.title.toLowerCase().includes(s);
}

/** Picks the parent for a task: open top-level tasks that may take it, the task's own list first. */
export function MoveUnderDialog({
  item,
  choices,
  onPick,
  onClose,
}: {
  item: TodoItem;
  choices: readonly TaskChoice[];
  onPick: (parentId: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const search = useRef<HTMLInputElement>(null);
  // After the modal has focused its panel (a parent's effect runs after its child's).
  useEffect(() => search.current?.focus(), []);
  const lists = useMemo(() => byList(choices.filter((c) => matchesQuery(c.item, q)), item.groupId), [choices, item.groupId, q]);
  return (
    <AppModal
      size="md"
      title={t('Move under…')}
      description={t('“{title}” becomes a sub-task of the task you pick.', { title: item.title })}
      onClose={onClose}
      showCloseButton
    >
      <input
        className="input todo-pick__search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        ref={search}
        placeholder={t('Search tasks…')}
        aria-label={t('Search tasks')}
      />
      {lists.length === 0 ? (
        <p className="muted small">{choices.length === 0 ? t('No open task can take it.') : t('No matching task.')}</p>
      ) : (
        lists.map(([groupId, g]) => (
          <section key={groupId} className="todo-pick__list" aria-label={g.name}>
            <h3 className="todo-pick__list-name">{g.name}</h3>
            {g.items.map((t) => (
              <button key={t.id} type="button" className="todo-pick__option" onClick={() => onPick(t.id)}>
                {t.title}
              </button>
            ))}
          </section>
        ))
      )}
    </AppModal>
  );
}

/** Several existing tasks at once become sub-tasks of `parent`. */
export function AddExistingTasksDialog({
  parent,
  choices,
  onAdd,
  onClose,
}: {
  parent: TodoItem;
  choices: readonly TaskChoice[];
  onAdd: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const search = useRef<HTMLInputElement>(null);
  // After the modal has focused its panel (a parent's effect runs after its child's).
  useEffect(() => search.current?.focus(), []);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const lists = useMemo(() => byList(choices.filter((c) => matchesQuery(c.item, q)), parent.groupId), [choices, parent.groupId, q]);
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <AppModal
      size="md"
      title={t('Add existing tasks')}
      description={t('They become sub-tasks of “{title}”. A task from another list moves to this one.', { title: parent.title })}
      onClose={onClose}
      showCloseButton
      footer={
        <div className="app-modal__actions">
          <button type="button" className="app-modal__btn-cancel" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button
            type="button"
            className="app-modal__btn-confirm"
            disabled={picked.size === 0}
            onClick={() => onAdd(choices.map((c) => c.item.id).filter((id) => picked.has(id)))}
          >
            {picked.size > 1 ? t('Add {n} tasks', { n: picked.size }) : t('Add selected')}
          </button>
        </div>
      }
    >
      <input
        className="input todo-pick__search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        ref={search}
        placeholder={t('Search tasks…')}
        aria-label={t('Search tasks')}
      />
      {lists.length === 0 ? (
        <p className="muted small">{choices.length === 0 ? t('No other open task can become a sub-task.') : t('No matching task.')}</p>
      ) : (
        lists.map(([groupId, g]) => (
          <fieldset key={groupId} className="todo-pick__list">
            <legend className="todo-pick__list-name">{g.name}</legend>
            {g.items.map((t) => (
              <label key={t.id} className="todo-pick__check">
                <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
                <span>{t.title}</span>
              </label>
            ))}
          </fieldset>
        ))
      )}
    </AppModal>
  );
}
