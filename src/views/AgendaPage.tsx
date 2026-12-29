import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppData } from '../AppDataContext';
import { Button } from '../components/ui/Button';
import { IcCheck, IcUndo } from '../components/icons';
import {
  agendaEntryHref,
  buildAgendaWeekStrip,
  collectAgendaEntries,
  filterOverdueAgendaEntries,
  agendaScheduleKindLabel,
  type AgendaEntry,
} from '../lib/agendaEntries';
import { formatShort, isPast } from '../lib/datetime';
import { kindLabel } from '../lib/labels';
import { t, tc } from '../lib/i18n';
import { isTodoOpen } from '../model';

/**
 * Unified agenda: shows reminders + due-dates from team items and personal todos,
 * grouped by day. Today is always shown even if empty; the next 6 days are also
 * shown but only the ones that have entries.
 */
export function AgendaPage() {
  const { data, toggleItemDone, toggleTodoItem } = useAppData();
  const [showCompleted, setShowCompleted] = useState(false);

  const entries = useMemo(
    () => collectAgendaEntries(data, { showCompleted }),
    [data, showCompleted],
  );
  const days = useMemo(() => buildAgendaWeekStrip(entries), [entries]);
  const overdue = useMemo(() => filterOverdueAgendaEntries(entries), [entries]);

  return (
    <div className="page">
      <header className="page-head">
        <h1>{t('Agenda')}</h1>
        <p className="muted">{t('Reminders, due tasks and personal to-dos for the next seven days.')}</p>
        <div className="row" style={{ marginTop: 8 }}>
          <label className="row" style={{ gap: 6 }}>
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(e) => setShowCompleted(e.target.checked)}
            />
            <span className="small">{t('Include completed')}</span>
          </label>
        </div>
      </header>

      {overdue.length > 0 ? (
        <section className="card">
          <h2 className="card__title">
            {t('Overdue')} <span className="pill pill--danger">{overdue.length}</span>
          </h2>
          <EntryList entries={overdue} onToggleItem={toggleItemDone} onToggleTodo={toggleTodoItem} />
        </section>
      ) : null}

      {days.map((d) => (
        <section className="card" key={d.key}>
          <h2 className="card__title">
            {d.label} <span className="muted small">{d.subtitle}</span>
            {d.entries.length > 0 ? <span className="pill">{d.entries.length}</span> : null}
          </h2>
          {d.entries.length === 0 ? (
            d.isToday ? (
              <p className="muted">{t('Nothing scheduled for today.')}</p>
            ) : null
          ) : (
            <EntryList entries={d.entries} onToggleItem={toggleItemDone} onToggleTodo={toggleTodoItem} />
          )}
        </section>
      ))}
    </div>
  );
}

function EntryList({
  entries,
  onToggleItem,
  onToggleTodo,
}: {
  entries: AgendaEntry[];
  onToggleItem: (id: string) => void;
  onToggleTodo: (id: string) => void;
}) {
  return (
    <ul className="list">
      {entries.map((e) => {
        if (e.kind === 'item') {
          const { item, teamId, teamName, personName } = e;
          const overdue = !item.done && isPast(e.when.toISOString());
          return (
            <li key={e.key} className="list__block">
              <div className="row row--between">
                <div>
                  <div className="list__title">
                    {item.title || t('(untitled)')} {item.done ? <span className="pill pill--ok">{t('done')}</span> : null}
                    {overdue ? <span className="pill pill--danger">{t('overdue')}</span> : null}
                  </div>
                  <div className="muted small">
                    {kindLabel(item.kind)}
                    {teamName ? ` · ${teamName}` : ''}
                    {personName ? ` · ${personName}` : ''} · {agendaScheduleKindLabel(e.scheduleKind)} ·{' '}
                    {formatShort(e.when.toISOString())}
                  </div>
                </div>
                <div className="row">
                  {teamId ? (
                    <Link className="btn btn--ghost btn--sm" to={agendaEntryHref(e)}>
                      {tc('action', 'Open')}
                    </Link>
                  ) : null}
                  {item.kind === 'task' || item.kind === 'goal' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      icon={item.done ? <IcUndo size={16} /> : <IcCheck size={16} />}
                      onClick={() => onToggleItem(item.id)}
                    >
                      {item.done ? t('Reopen') : tc('markDone', 'Done')}
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          );
        }
        const { todo, groupName } = e;
        const open = isTodoOpen(todo.status);
        const overdue = open && isPast(e.when.toISOString());
        return (
          <li key={e.key} className="list__block">
            <div className="row row--between">
              <div>
                <div className="list__title">
                  {todo.title || t('(untitled)')}{' '}
                  {todo.status === 'done' ? <span className="pill pill--ok">{t('done')}</span> : null}
                  {todo.status === 'in_progress' ? <span className="pill pill--info">{t('in progress')}</span> : null}
                  {overdue ? <span className="pill pill--danger">{t('overdue')}</span> : null}
                </div>
                <div className="muted small">
                  {t('To-do')} {groupName ? `· ${groupName}` : ''} · {agendaScheduleKindLabel(e.scheduleKind)} ·{' '}
                  {formatShort(e.when.toISOString())}
                </div>
              </div>
              <div className="row">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon={open ? <IcCheck size={16} /> : <IcUndo size={16} />}
                  onClick={() => onToggleTodo(todo.id)}
                >
                  {open ? tc('markDone', 'Done') : t('Reopen')}
                </Button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
