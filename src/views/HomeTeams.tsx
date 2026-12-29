import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { IcArrowRight, IcPencil, IcPlus, IcSave, IcStar, IcTrash } from '../components/icons';
import { Button } from '../components/ui/Button';
import { useConfirm } from '../components/ui/ConfirmProvider';
import { useAppData } from '../AppDataContext';
import { sortedTeams } from '../lib/teamSort';
import { TEAM_STATUS_OPTIONS, teamStatusLabel } from '../lib/teamStatus';
import { teamBase } from '../lib/teamPaths';
import type { TeamStatus } from '../model';
import { teamPeople } from '../model';
import { activePersonItems } from '../lib/archive/activeRecords';
import { countPersonRecords } from '../lib/archive/personRecordCounts';
import { t, tn, tx } from '../lib/i18n';

export function HomeTeams() {
  const { confirm } = useConfirm();
  const { data, addTeam, removeTeam, updateTeam, toggleFavoriteTeam } = useAppData();
  const [name, setName] = useState('');
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');

  const profile = data.profile ?? { displayName: 'Me', favoriteTeamIds: [] };
  const favSet = useMemo(() => new Set(profile.favoriteTeamIds), [profile.favoriteTeamIds]);

  const cards = useMemo(() => {
    const order = sortedTeams(data).map((team) => team.id);
    const byId = new Map(data.teams.map((team) => [team.id, team]));
    const items = activePersonItems(data);
    return order
      .map((id) => byId.get(id))
      .filter((team): team is NonNullable<typeof team> => !!team)
      .map((team) => {
        const members = teamPeople(data, team.id);
        const openTasks = items.filter(
          (it) =>
            !it.done &&
            it.kind === 'task' &&
            data.people.some((p) => p.id === it.personId && p.teamId === team.id),
        ).length;
        return { team, members, openTasks };
      });
  }, [data]);

  return (
    <div className="page page--wide">
      <header className="page-head">
        <h1>{t('Teams')}</h1>
        <p className="muted">
          {t('Each team has a private "Me" workspace and individual pages for every member. Add more teams to separate different groups of work.')}
        </p>
      </header>

      <section className="card">
        <h2 className="card__title">{t('New team')}</h2>
        <form
          className="row"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!name.trim()) return;
            addTeam(name.trim());
            setName('');
          }}
        >
          <input className="input input--grow" placeholder={t('Team name')} aria-label={t('Team name')} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="primary" icon={<IcPlus size={18} />}>
            {t('Create team')}
          </Button>
        </form>
      </section>

      <section className="card">
        <h2 className="card__title">{t('All teams')}</h2>
        {cards.length === 0 ? (
          <p className="muted">{t('No teams yet.')}</p>
        ) : (
          <ul className="list home-teams__list">
            {cards.map(({ team, members, openTasks }) => (
              <li key={team.id} className="list__row home-teams__row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  {renameId === team.id ? (
                    <form
                      className="row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        updateTeam(team.id, { name: renameVal });
                        setRenameId(null);
                      }}
                    >
                      <input className="input input--grow" value={renameVal} onChange={(e) => setRenameVal(e.target.value)} autoFocus />
                      <Button type="submit" variant="primary" size="sm" icon={<IcSave size={16} />}>
                        {t('Save')}
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setRenameId(null)}>
                        {t('Cancel')}
                      </Button>
                    </form>
                  ) : (
                    <>
                      <div className="row" style={{ alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <span className={`team-dot team-dot--${team.status ?? 'active'}`} aria-hidden />
                        <div className="list__title" style={{ margin: 0 }}>
                          {team.name}
                        </div>
                        <span className="pill">{teamStatusLabel(team.status)}</span>
                      </div>
                      <div className="muted small">
                        {tn(members.length, '{n} member', '{n} members')} · {tn(openTasks, '{n} open task', '{n} open tasks')}
                      </div>
                    </>
                  )}
                </div>
                {renameId === team.id ? null : (
                  <div className="row home-teams__actions">
                    <select
                      className="select select--compact"
                      value={team.status ?? 'active'}
                      onChange={(e) => updateTeam(team.id, { status: e.target.value as TeamStatus })}
                      aria-label={t('{name} status', { name: team.name })}
                      title={t('{name} status', { name: team.name })}
                    >
                      {TEAM_STATUS_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={`fav-star${favSet.has(team.id) ? ' fav-star--on' : ''}`}
                      title={favSet.has(team.id) ? t('Remove from favourites') : t('Add to favourites')}
                      onClick={() => toggleFavoriteTeam(team.id)}
                    >
                      <IcStar size={18} />
                    </button>
                    <Link
                      className="btn btn--primary btn--icon"
                      to={teamBase(team.id)}
                      title={t('Open team overview')}
                      aria-label={t('Open team overview')}
                    >
                      <span className="btn__icon">
                        <IcArrowRight size={17} />
                      </span>
                    </Link>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      icon={<IcPencil size={16} />}
                      onClick={() => {
                        setRenameId(team.id);
                        setRenameVal(team.name);
                      }}
                    >
                      {t('Rename')}
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      icon={<IcTrash size={16} />}
                      disabled={data.teams.length <= 1}
                      title={data.teams.length <= 1 ? t('You must keep at least one team') : undefined}
                      onClick={async () => {
                        if (data.teams.length <= 1) return;
                        const { archived } = countPersonRecords(
                          data.items,
                          new Set(data.people.filter((p) => p.teamId === team.id).map((p) => p.id)),
                        );
                        if (
                          await confirm({
                            title: t('Delete “{name}”?', { name: team.name }),
                            description:
                              archived > 0
                                ? tn(
                                    archived,
                                    'This team and all its people and records will be removed permanently. That includes {n} archived record in the Archive.',
                                    'This team and all its people and records will be removed permanently. That includes {n} archived records in the Archive.',
                                  )
                                : t('This team and all its people and records will be removed permanently.'),
                            confirmLabel: t('Delete team'),
                            danger: true,
                          })
                        ) {
                          removeTeam(team.id);
                        }
                      }}
                    >
                      {t('Delete')}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.lastTeamId && data.teams.some((team) => team.id === data.lastTeamId) ? (
        <p className="muted small">
          {tx('Last team: {team}', {
            team: <Link to={teamBase(data.lastTeamId!)}>{data.teams.find((team) => team.id === data.lastTeamId)?.name}</Link>,
          })}
        </p>
      ) : null}
    </div>
  );
}
