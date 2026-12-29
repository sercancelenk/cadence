import { shownPersonName } from '../lib/people/defaultNames';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { IcArrowRight, IcCheck, IcPlus } from '../components/icons';
import { Button } from '../components/ui/Button';
import { useAppData } from '../AppDataContext';
import { PATH_TEAMS } from '../lib/routes';
import { TEAM_STATUS_OPTIONS } from '../lib/teamStatus';
import { distinctCategoriesForTeam, SUGGESTED_CATEGORIES } from '../lib/categories';
import { formatShort, isPast } from '../lib/datetime';
import { kindLabel } from '../lib/labels';
import {
  teamPeople as teamPeoplePath,
  teamPersonWorkspacePath,
  withItemFocus,
  withWorkspaceTab,
} from '../lib/teamPaths';
import {
  arrangeMemberSummaries,
  MEMBER_SORT_OPTIONS,
  summarizeTeamMembers,
  type MemberSort,
  type TeamMemberRole,
} from '../lib/teamMemberSummary';
import type { Item, ItemKind, Person, TeamStatus } from '../model';
import { getSelfPerson, isLeaderPerson, isSelfPerson, isSkipLevelPerson, teamMemberCount } from '../model';
import { t, tc, tn } from '../lib/i18n';

/** Show the search/sort controls only once a roster is big enough to warrant them. */
const MEMBER_CONTROLS_THRESHOLD = 6;

function openTasks(items: Item[]) {
  return items.filter((i) => i.kind === 'task' && !i.done);
}

function openGoals(items: Item[]) {
  return items.filter((i) => i.kind === 'goal' && !i.done);
}

function upcomingReminders(items: Item[]) {
  const now = Date.now();
  const week = now + 7 * 24 * 60 * 60 * 1000;
  return items.filter((i) => {
    if (!i.remindAt || i.done) return false;
    const at = Date.parse(i.remindAt);
    if (Number.isNaN(at)) return false;
    return at >= now && at <= week;
  });
}

function DashSpark({ d }: { d: string }) {
  return (
    <svg className="dash-stat__spark" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function TeamDashboard() {
  const { teamId } = useParams();
  const { data, addItem, toggleItemDone, updateTeam } = useAppData();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [personId, setPersonId] = useState('');
  const [kind, setKind] = useState<ItemKind>('task');
  const [memberQuery, setMemberQuery] = useState('');
  const [memberSort, setMemberSort] = useState<MemberSort>('name');
  const submittingRef = useRef(false);

  const team = teamId ? data.teams.find((tm) => tm.id === teamId) : undefined;
  const self = teamId ? getSelfPerson(data, teamId) : undefined;
  const allInTeam = useMemo(
    () => [...data.people].filter((p) => p.teamId === teamId).sort((a, b) => a.name.localeCompare(b.name)),
    [data.people, teamId],
  );

  const categoryHints = useMemo(() => {
    if (!teamId) return [...SUGGESTED_CATEGORIES];
    const d = distinctCategoriesForTeam(data, teamId);
    return [...new Set([...SUGGESTED_CATEGORIES, ...d])];
  }, [data, teamId]);

  const personIds = useMemo(() => new Set(allInTeam.map((p) => p.id)), [allInTeam]);
  const items = useMemo(() => data.items.filter((i) => i.archived !== true && personIds.has(i.personId)), [data.items, personIds]);

  const tasks = useMemo(() => openTasks(items).sort(compareDue), [items]);
  const goals = useMemo(() => openGoals(items).sort(compareDue), [items]);
  const reminders = useMemo(() => upcomingReminders(items).sort(compareRemind), [items]);
  const memberSummaries = useMemo(
    () => (teamId ? summarizeTeamMembers(data, teamId) : []),
    [data, teamId],
  );
  const arrangedMembers = useMemo(
    () => arrangeMemberSummaries(memberSummaries, { query: memberQuery, sort: memberSort }),
    [memberSummaries, memberQuery, memberSort],
  );

  useEffect(() => {
    setPersonId(self?.id ?? '');
  }, [self?.id, teamId]);

  if (!teamId || !team) return <Navigate to={PATH_TEAMS} replace />;

  const defaultPerson = self?.id ?? allInTeam[0]?.id ?? '';
  const effectivePersonId = personId && personIds.has(personId) ? personId : defaultPerson;

  return (
    <div className="page">
      <header className="page-head page-head--actions">
        <div className="page-head__text">
          <h1>{team.name}</h1>
          <p className="muted">{t('Team overview: tasks, goals and reminders at a glance.')}</p>
        </div>
        <select
          className="select select--compact"
          value={team.status ?? 'active'}
          onChange={(e) => updateTeam(team.id, { status: e.target.value as TeamStatus })}
          aria-label={t('Team status')}
          title={t('Team status')}
        >
          {TEAM_STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </header>

      <div className="dash-stat-grid" aria-label={t('Team overview')}>
        <article className="dash-stat dash-stat--violet">
          <div className="dash-stat__value">{tasks.length}</div>
          <div className="dash-stat__label">{t('Open tasks')}</div>
          <DashSpark d="M0 22 L18 18 L36 24 L54 12 L72 16 L90 6 L108 14 L120 8" />
        </article>
        <article className="dash-stat dash-stat--blue">
          <div className="dash-stat__value">{goals.length}</div>
          <div className="dash-stat__label">{t('Active goals')}</div>
          <DashSpark d="M0 14 L20 22 L40 10 L60 18 L80 8 L100 20 L120 12" />
        </article>
        <article className="dash-stat dash-stat--amber">
          <div className="dash-stat__value">{reminders.length}</div>
          <div className="dash-stat__label">{t('Reminders (7 days)')}</div>
          <DashSpark d="M0 20 L24 8 L48 22 L72 14 L96 24 L120 16" />
        </article>
        <article className="dash-stat dash-stat--rose">
          <div className="dash-stat__value">{teamMemberCount(data, teamId)}</div>
          <div className="dash-stat__label">{t('Team members')}</div>
          <DashSpark d="M0 26 L22 20 L44 28 L66 12 L88 18 L110 10 L120 14" />
        </article>
      </div>

      <section className="card">
        <div className="row row--between">
          <h2 className="card__title">
            {t('Team members')} <span className="pill">{memberSummaries.length}</span>
          </h2>
          <Link className="btn btn--ghost btn--small" to={teamPeoplePath(teamId)}>
            {t('Manage members')}
          </Link>
        </div>

        {memberSummaries.length > MEMBER_CONTROLS_THRESHOLD ? (
          <div className="row member-roster__controls" style={{ marginBottom: 12 }}>
            <input
              className="input input--grow"
              type="search"
              placeholder={t('Filter by name or role…')}
              value={memberQuery}
              onChange={(e) => setMemberQuery(e.target.value)}
              aria-label={t('Filter team members')}
            />
            <select
              className="select"
              value={memberSort}
              onChange={(e) => setMemberSort(e.target.value as MemberSort)}
              aria-label={t('Sort team members')}
            >
              {MEMBER_SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {memberSummaries.length === 0 ? (
          <p className="muted">{t('No members yet.')}</p>
        ) : arrangedMembers.length === 0 ? (
          <p className="muted">{t('No members match “{query}”.', { query: memberQuery.trim() })}</p>
        ) : (
          <div className="tiles">
            {arrangedMembers.map((m) => {
              const workspace = personLink(data, teamId, m.person.id);
              const meeting = withWorkspaceTab(workspace, 'meeting');
              return (
                <div key={m.person.id} className="tile member-tile">
                  <Link
                    to={workspace}
                    className="tile__link"
                    title={t("Open {name}'s workspace", { name: m.person.name })}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div className="tile__name">
                        {shownPersonName(m.person.name)}
                        {m.role === 'self' ? <span className="pill" style={{ marginLeft: 6 }}>{t('You')}</span> : null}
                        {m.role === 'leader' ? <span className="pill" style={{ marginLeft: 6 }}>{t('Leader')}</span> : null}
                        {m.role === 'skipLevel' ? (
                          <span className="pill" style={{ marginLeft: 6 }}>{t('Skip-level')}</span>
                        ) : null}
                      </div>
                      <div className="muted small">{m.person.title || roleHint(m.role)}</div>
                    </div>
                    <div className="member-tile__stats muted small">
                      <span>{tn(m.openTasks, '{n} open task', '{n} open tasks')}</span>
                      {m.overdueTasks > 0 ? (
                        <span className="pill pill--danger">{t('{n} overdue', { n: m.overdueTasks })}</span>
                      ) : null}
                      <span>·</span>
                      <span>{tn(m.openGoals, '{n} goal', '{n} goals')}</span>
                      <span>·</span>
                      <span>{tn(m.upcomingReminders, '{n} reminder', '{n} reminders')}</span>
                    </div>
                    <div className="muted small">
                      {m.lastActivityAt
                        ? t('Last activity {date}', { date: formatShort(m.lastActivityAt) })
                        : t('No activity yet')}
                    </div>
                  </Link>
                  <div className="member-tile__actions row" style={{ marginTop: 8 }}>
                    <Link className="btn btn--ghost btn--small" to={meeting}>
                      1:1
                    </Link>
                    <Link className="btn btn--ghost btn--small" to={workspace}>
                      {t('Workspace')}
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="card__title">{t('Quick add')}</h2>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (submittingRef.current) return;
            const trimmed = title.trim();
            if (!trimmed || !effectivePersonId) return;
            submittingRef.current = true;
            try {
              addItem(effectivePersonId, kind, { title: trimmed, category: category.trim() || undefined });
              setTitle('');
              setCategory('');
            } finally {
              submittingRef.current = false;
            }
          }}
        >
          <input
            className="input input--grow"
            placeholder={t('Title (e.g. 1:1 note, follow-up…)')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            className="input"
            style={{ minWidth: 140 }}
            placeholder={t('Category (optional)')}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            list={`dash-cat-${teamId}`}
          />
          <datalist id={`dash-cat-${teamId}`}>
            {categoryHints.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <select className="select" value={effectivePersonId} onChange={(e) => setPersonId(e.target.value)}>
            {allInTeam.map((p) => (
              <option key={p.id} value={p.id}>
                {shownPersonName(p.name)}
                {isSelfPerson(p) ? t(' (you)') : ''}
                {isLeaderPerson(p) ? t(' (leader)') : ''}
                {isSkipLevelPerson(p) ? t(' (skip-level)') : ''}
              </option>
            ))}
          </select>
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as ItemKind)}>
            <option value="task">{t('Task')}</option>
            <option value="note">{t('Note')}</option>
            <option value="goal">{t('Goal')}</option>
            <option value="document">{t('Document')}</option>
          </select>
          <Button type="submit" variant="primary" icon={<IcPlus size={18} />}>
            {t('Add')}
          </Button>
        </form>
      </section>

      <div className="grid-2">
        <section className="card">
          <h2 className="card__title">{t('Open tasks')}</h2>
          {tasks.length === 0 ? (
            <p className="muted">{t('No open tasks in this team.')}</p>
          ) : (
            <ul className="list">
              {tasks.slice(0, 12).map((it) => (
                <li key={it.id} className="list__row">
                  <div>
                    <div className="list__title">{it.title}</div>
                    <div className="muted small">
                      {personName(data, it.personId)} · {it.dueAt ? t('Due: {date}', { date: formatShort(it.dueAt) }) : t('No due date')}
                      {it.dueAt && isPast(it.dueAt) ? ` · ${t('overdue')}` : ''}
                      {it.category ? ` · ${it.category}` : ''}
                    </div>
                  </div>
                  <div className="row">
                    <Link
                      className="btn btn--primary btn--icon"
                      to={itemLink(data, teamId, it)}
                      title={t('Open item')}
                      aria-label={t('Open item')}
                    >
                      <span className="btn__icon">
                        <IcArrowRight size={17} />
                      </span>
                    </Link>
                    <Button type="button" variant="secondary" size="sm" icon={<IcCheck size={16} />} onClick={() => toggleItemDone(it.id)}>
                      {t('Done')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <h2 className="card__title">{t('Active goals')}</h2>
          {goals.length === 0 ? (
            <p className="muted">{t('No active goals.')}</p>
          ) : (
            <ul className="list">
              {goals.slice(0, 10).map((it) => (
                <li key={it.id} className="list__row">
                  <div>
                    <div className="list__title">{it.title}</div>
                    <div className="muted small">
                      {personName(data, it.personId)}
                      {it.category ? ` · ${it.category}` : ''}
                    </div>
                  </div>
                  <Button type="button" variant="secondary" size="sm" icon={<IcCheck size={16} />} onClick={() => toggleItemDone(it.id)}>
                    {t('Complete')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card">
        <h2 className="card__title">{t('Upcoming reminders (7 days)')}</h2>
        {reminders.length === 0 ? (
          <p className="muted">{t('No reminders in this window.')}</p>
        ) : (
          <ul className="list">
            {reminders.map((it) => {
              const to = itemLink(data, teamId, it);
              return (
                <li key={it.id} className="list__row">
                  <div>
                    <div className="list__title">
                      {it.title} <span className="pill">{kindLabel(it.kind)}</span>
                    </div>
                    <div className="muted small">
                      {personName(data, it.personId)} · {formatShort(it.remindAt)}
                      {it.category ? ` · ${it.category}` : ''}
                    </div>
                  </div>
                  <Link className="btn btn--ghost btn--icon" to={to} title={t('Open item')} aria-label={t('Open item')}>
                    <span className="btn__icon">
                      <IcArrowRight size={17} />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function roleHint(role: TeamMemberRole): string {
  if (role === 'self') return t('Your personal workspace');
  if (role === 'leader') return t('Your manager');
  if (role === 'skipLevel') return t('Your skip-level leader');
  return t('Open workspace');
}

function personName(data: { people: { id: string; name: string }[] }, id: string) {
  return data.people.find((p) => p.id === id)?.name ?? tc('person', 'Unknown');
}

function personLink(data: { people: Person[] }, teamId: string, personId: string): string {
  const p = data.people.find((x) => x.id === personId);
  if (!p) return teamPersonWorkspacePath(teamId, { id: `__self__${teamId}`, isSelf: true });
  return teamPersonWorkspacePath(teamId, p);
}

function itemLink(data: { people: Person[] }, teamId: string, item: Item): string {
  return withItemFocus(personLink(data, teamId, item.personId), item.id);
}

function compareDue(a: Item, b: Item) {
  const ad = a.dueAt ? Date.parse(a.dueAt) : Infinity;
  const bd = b.dueAt ? Date.parse(b.dueAt) : Infinity;
  if (ad !== bd) return ad - bd;
  return b.updatedAt.localeCompare(a.updatedAt);
}

function compareRemind(a: Item, b: Item) {
  const ar = a.remindAt ? Date.parse(a.remindAt) : 0;
  const br = b.remindAt ? Date.parse(b.remindAt) : 0;
  return ar - br;
}
