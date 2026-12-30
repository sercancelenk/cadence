import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAppDataSelector } from '../AppDataContext';
import { IcArrowLeft, IcCheck, IcHalfCircle, IcListTodo, IcLock, IcStickyNote } from '../components/icons';
import { useConfirm } from '../components/ui/ConfirmProvider';
import { LabelDot, RowLabels } from '../features/labels/LabelChip';
import { archivedLens, labelCounts, recordsWithLabel } from '../features/labels/labelledRecords';
import { useFocusWhenLost } from '../features/labels/useFocusWhenLost';
import { labelPath } from '../features/labels/labelPath';
import { useLabelActions, useLabels } from '../features/labels/useLabels';
import { noteDisplayTitle } from '../features/notes/noteDisplay';
import { PLACEHOLDER_TITLE } from '../features/notes/notePreferences';
import { formatDateShort } from '../lib/datetime';
import { t, tc, tn } from '../lib/i18n';
import { PATH_LABELS, PATH_NOTES, PATH_TODOS } from '../lib/routes';
import {
  cleanLabelName,
  findLabelByName,
  isTodoOpen,
  LABEL_COLORS,
  LABEL_NAME_MAX,
  labelsOf,
  labelTone,
  TODO_STATUS_OPTIONS,
  type AppData,
  type Label,
  type LabelColor,
  type Note,
  type TodoItem,
} from '../model';

/** Rows drawn at first in each part; the rest on request. */
const FIRST_ROWS = 100;

const COLOR_NAMES: Record<LabelColor, string> = {
  blue: t('Blue'),
  green: t('Green'),
  violet: t('Purple'),
  orange: t('Orange'),
  teal: t('Turquoise'),
  pink: t('Pink'),
  amber: t('Amber'),
  coral: t('Red'),
  slate: t('Grey'),
};

const select = (d: AppData) => ({ notes: d.notes, noteGroups: d.noteGroups, todoItems: d.todoItems, todoGroups: d.todoGroups });
const same = (a: ReturnType<typeof select>, b: ReturnType<typeof select>) =>
  a.notes === b.notes && a.noteGroups === b.noteGroups && a.todoItems === b.todoItems && a.todoGroups === b.todoGroups;

/** All labels, and for the chosen one its notes and tasks together. The choice is in the address, so Back works. */
export function LabelsPage() {
  const { labels, byId } = useLabels();
  const data = useAppDataSelector(select, same);
  const [params] = useSearchParams();
  const wanted = params.get('label');
  const chosen = wanted ? byId.get(wanted) : undefined;
  const counts = useMemo(() => labelCounts(data), [data]);
  const actions = useLabelActions();
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusWhenLost(chosen?.id, heading);
  const [name, setName] = useState('');
  const taken = name.trim() ? findLabelByName(labels, name) : undefined;

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!cleanLabelName(name) || taken) return;
    const id = actions.create(name);
    if (!id) return;
    setName('');
    actions.open(id);
  };

  return (
    <div className={`page page--wide labels-page${chosen ? ' labels-page--chosen' : ''}`}>
      <header className="page-head labels-page__top">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            {t('Labels')}
          </h1>
          <p className="muted">{t('Your notes and tasks share these labels. Choose one to see both together.')}</p>
        </div>
      </header>
      {chosen ? (
        <Link className="btn btn--ghost btn--small labels-page__back" to={PATH_LABELS}>
          <IcArrowLeft size={15} />
          {t('All labels')}
        </Link>
      ) : null}
      <div className="labels-page__cols">
        <section className="card labels-page__side" aria-label={t('All labels')}>
          {labels.length ? (
            <ul className="labels-page__side-list">
              {labels.map((l) => {
                const n = counts.get(l.id)?.active ?? 0;
                return (
                  <li key={l.id} className={`labels-page__label${l.id === chosen?.id ? ' labels-page__label--on' : ''}`} data-label-tone={labelTone(l.color)}>
                    <Link className="labels-page__open" to={labelPath(l.id)} aria-current={l.id === chosen?.id ? 'page' : undefined} title={l.name}>
                      <LabelDot color={l.color} />
                      <span className="labels-page__open-name">{l.name}</span>
                      <span className="labels-page__count" aria-label={tn(n, '{n} record', '{n} records')}>
                        {n}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="labels-page__none">{t('No labels yet. Make one here, or on a note or task.')}</p>
          )}
          <form className="labels-page__new" onSubmit={onCreate}>
            <input
              className="input"
              value={name}
              maxLength={LABEL_NAME_MAX}
              placeholder={t('New label')}
              aria-label={t('Name of the new label')}
              aria-invalid={taken ? true : undefined}
              aria-describedby={taken ? 'label-new-taken' : undefined}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="btn btn--primary btn--small" disabled={!cleanLabelName(name) || !!taken}>
              {t('Create')}
            </button>
          </form>
          {taken ? <p id="label-new-taken" className="labels-page__hint">{t('There is already a label “{name}”.', { name: taken.name })}</p> : null}
        </section>
        {chosen ? (
          <ChosenLabel key={chosen.id} label={chosen} data={data} labels={labels} byId={byId} archived={counts.get(chosen.id)?.archived ?? 0} />
        ) : (
          <section className="card labels-page__main labels-page__main--empty">
            <p className="muted">
              {wanted && labels.length ? t('This label is no longer here.') : labels.length ? t('Choose a label to see its notes and tasks.') : t('A label can be on notes and tasks in any list.')}
            </p>
          </section>
        )}
      </div>
    </div>
  );
}

function ChosenLabel({ label, data, labels, byId, archived }: { label: Label; data: ReturnType<typeof select>; labels: readonly Label[]; byId: ReadonlyMap<string, Label>; archived: number }) {
  const actions = useLabelActions();
  const { confirm } = useConfirm();
  const [showArchived, setShowArchived] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // Chosen from far down a long list: its top comes into sight. In one column the list is gone, and focus goes along.
  useEffect(() => {
    card.current?.scrollIntoView?.({ block: 'nearest' });
    if (window.matchMedia?.('(max-width: 860px)').matches) title.current?.focus({ preventScroll: true });
  }, []);
  const { notes, tasks } = useMemo(() => recordsWithLabel(data, label.id, showArchived), [data, label.id, showArchived]);
  const lens = useMemo(() => archivedLens(data), [data]);
  const noteLists = useMemo(() => new Map(data.noteGroups.map((g) => [g.id, g.name])), [data.noteGroups]);
  const taskLists = useMemo(() => new Map(data.todoGroups.map((g) => [g.id, g.name])), [data.todoGroups]);
  const others = (r: Note | TodoItem) => labelsOf(r, byId).filter((l) => l.id !== label.id);
  const taken = draft === null ? undefined : findLabelByName(labels.filter((l) => l.id !== label.id), draft);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (draft === null && wasEditing.current) renameButton.current?.focus();
    wasEditing.current = draft !== null;
  }, [draft]);

  const onRename = (e: FormEvent) => {
    e.preventDefault();
    if (draft === null || !cleanLabelName(draft) || taken) return;
    if (actions.edit(label.id, { name: draft })) setDraft(null);
  };
  const onDelete = async () => {
    const all = recordsWithLabel(data, label.id, true);
    const n = all.notes.length + all.tasks.length;
    const accepted = await confirm({
      title: t('Delete label “{name}”?', { name: label.name }),
      description:
        n === 0
          ? t('It is not on any note or task.')
          : tn(
              n,
              'It is taken off {n} note or task, archived ones included. No note or task is deleted.',
              'It is taken off {n} notes and tasks, archived ones included. No note or task is deleted.',
            ),
      confirmLabel: t('Delete label'),
      danger: true,
    });
    if (accepted && actions.remove(label.id)) actions.manage();
  };

  return (
    <section ref={card} className="card labels-page__main" data-label-tone={labelTone(label.color)} aria-label={label.name}>
      <div className="labels-page__head">
        <LabelDot color={label.color} />
        {draft === null ? (
          <h2 ref={title} tabIndex={-1}>
            {label.name}
          </h2>
        ) : (
          <form className="labels-page__rename" onSubmit={onRename}>
            <input
              className="input"
              autoFocus
              value={draft}
              maxLength={LABEL_NAME_MAX}
              aria-label={t('Label name')}
              aria-invalid={taken ? true : undefined}
              aria-describedby={taken ? 'label-rename-taken' : undefined}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return;
                e.stopPropagation();
                setDraft(null);
              }}
            />
            <button type="submit" className="btn btn--primary btn--small" disabled={!cleanLabelName(draft) || !!taken}>
              {t('Save')}
            </button>
            <button type="button" className="btn btn--ghost btn--small" onClick={() => setDraft(null)}>
              {t('Cancel')}
            </button>
          </form>
        )}
        {draft === null ? (
          <div className="labels-page__head-actions">
            <button ref={renameButton} type="button" className="btn btn--ghost btn--small" onClick={() => setDraft(label.name)}>
              {t('Rename')}
            </button>
            <button type="button" className="btn btn--ghost btn--small" onClick={() => void onDelete()}>
              {t('Delete')}
            </button>
          </div>
        ) : null}
      </div>
      {taken ? <p id="label-rename-taken" className="labels-page__hint">{t('There is already a label “{name}”.', { name: taken.name })}</p> : null}
      <div className="labels-page__colors" role="group" aria-label={t('Colour')}>
        {LABEL_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className="labels-page__color"
            data-label-tone={c}
            aria-pressed={labelTone(label.color) === c}
            aria-label={COLOR_NAMES[c]}
            title={COLOR_NAMES[c]}
            onClick={() => actions.edit(label.id, { color: c })}
          >
            <LabelDot color={c} />
          </button>
        ))}
      </div>

      {notes.length === 0 && tasks.length === 0 ? (
        <p className="labels-page__none">
          {archived > 0 && !showArchived ? t('Only archived notes and tasks have this label.') : t('No note or task has this label yet.')}
        </p>
      ) : null}
      <Rows title={t('Notes · {n}', { n: notes.length })} count={notes.length}>
        {(shown) =>
          notes.slice(0, shown).map((n) => {
            const title = noteDisplayTitle(n);
            return (
              <Row
                key={n.id}
                to={`${PATH_NOTES}?focus=${encodeURIComponent(n.id)}`}
                icon={n.locked ? <IcLock size={16} /> : <IcStickyNote size={16} />}
                title={title === PLACEHOLDER_TITLE ? t('New note') : title}
                labels={others(n)}
                where={[noteLists.get(n.groupId ?? ''), lens.note(n) ? tc('activity', 'Archived') : ''].filter(Boolean).join(' · ')}
              />
            );
          })
        }
      </Rows>
      <Rows title={t('Tasks · {n}', { n: tasks.length })} count={tasks.length}>
        {(shown) =>
          tasks.slice(0, shown).map((task) => (
            <Row
              key={task.id}
              to={`${PATH_TODOS}?focus=${encodeURIComponent(task.id)}`}
              icon={task.status === 'done' ? <IcCheck size={16} /> : task.status === 'in_progress' ? <IcHalfCircle size={16} /> : <IcListTodo size={16} />}
              title={task.title}
              closed={!isTodoOpen(task.status)}
              labels={others(task)}
              where={[
                taskLists.get(task.groupId),
                isTodoOpen(task.status) ? (task.dueAt ? formatDateShort(task.dueAt) : '') : TODO_STATUS_OPTIONS.find((o) => o.value === task.status)?.label,
                lens.todo(task) ? tc('activity', 'Archived') : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            />
          ))
        }
      </Rows>
      {archived > 0 ? (
        <label className="labels-page__archived">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          <span>{t('Show archived ({n})', { n: archived })}</span>
        </label>
      ) : null}
    </section>
  );
}

function Rows({ title, count, children }: { title: string; count: number; children: (shown: number) => React.ReactNode }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The button goes with the press: focus goes on to the first row that came.
  useEffect(() => {
    if (all) list.current?.children[FIRST_ROWS]?.querySelector('a')?.focus();
  }, [all]);
  if (count === 0) return null;
  return (
    <div className="labels-page__section">
      <h3>{title}</h3>
      <ul ref={list} className="labels-page__rows">{children(all ? count : FIRST_ROWS)}</ul>
      {!all && count > FIRST_ROWS ? (
        <button type="button" className="btn btn--ghost btn--small" onClick={() => setAll(true)}>
          {t('Show all {n}', { n: count })}
        </button>
      ) : null}
    </div>
  );
}

function Row({ to, icon, title, labels, where, closed = false }: { to: string; icon: React.ReactNode; title: string; labels: readonly Label[]; where: string; closed?: boolean }) {
  return (
    <li>
      <Link className={`labels-page__row${closed ? ' labels-page__row--closed' : ''}`} to={to} title={title}>
        <span className="labels-page__row-ic" aria-hidden>
          {icon}
        </span>
        <span className="labels-page__row-title">{title}</span>
        <RowLabels labels={labels} className="labels-page__row-labels" />
        <span className="labels-page__row-where">{where}</span>
      </Link>
    </li>
  );
}
