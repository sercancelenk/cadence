import { memo, useMemo, type ReactNode } from 'react';
import { NavLink, useMatch } from 'react-router-dom';
import { IcChartBar, IcLayoutGrid, IcTarget, IcUser, IcUsers } from './icons';
import { useAppDataSelector } from '../AppDataContext';
import { noteArchiveLens } from '../model';
import { brandIconUrl } from '../lib/appBranding';
import { useFeatures } from '../lib/features';
import { teamLeader, teamMe, teamPeople as teamPeopleRoute, teamBase, teamSkipLevel } from '../lib/teamPaths';
import { NavToggleButton } from './NavToggleButton';
import { AppSidebarFooter } from './AppSidebarFooter';
import { visibleDestinations, type SidebarDestination, type SidebarTone } from './sidebarDestinations';
import { useSidebarItems } from './useSidebarItems';
import { t, tn } from '../lib/i18n';

const linkCls = ({ isActive }: { isActive: boolean }) => `app-sidebar__link${isActive ? ' app-sidebar__link--active' : ''}`;

type NavItemProps = { to: string; label: string; icon: ReactNode; tone: SidebarTone; collapsed: boolean; end?: boolean; badge?: ReactNode };

function NavItem({ to, label, icon, tone, collapsed, end, badge }: NavItemProps) {
  return (
    <NavLink to={to} end={end} className={linkCls} title={label}>
      <span className="app-sidebar__ic" data-tone={tone}>
        {icon}
      </span>
      {!collapsed ? <span>{label}</span> : null}
      {!collapsed ? badge : null}
    </NavLink>
  );
}

type DestItemProps = { dest: SidebarDestination; collapsed: boolean; badge?: ReactNode };

/** A top-level link, drawn from the shared destination list (icon, tone, route and label live there). */
function DestItem({ dest, collapsed, badge }: DestItemProps) {
  return <NavItem to={dest.to} end={dest.end} label={dest.label} icon={<dest.Icon size={16} />} tone={dest.tone} collapsed={collapsed} badge={badge} />;
}

type Props = {
  collapsed: boolean;
  /** Desktop layouts pass this to show the "Toggle sidebar" button in the brand row; the phone drawer leaves it out. */
  onToggleNav?: () => void;
  /**
   * The web phone drawer: the top bar has no room for its shortcuts there, so the drawer lists every
   * destination the desktop sidebar and top-bar buttons offer (Games only with its flag on).
   */
  allDestinations?: boolean;
  /** The signed-in user, whose sidebar choices (Settings → Sidebar) pick the rows; empty means the defaults. */
  userId?: string;
};

/**
 * `memo` because the sidebar sits next to the editor in the app shell: without
 * it, every parent render re-runs the badge scans over every note and todo.
 * Its props are booleans, a string and a callback the shell keeps stable, so the comparison is always cheap.
 */
export const AppSidebar = memo(function AppSidebar({ collapsed, onToggleNav, allDestinations = false, userId = '' }: Props) {
  const { features } = useFeatures();
  const gamesEnabled = features.games;
  // The rows the user keeps (Settings → Sidebar). The phone drawer ignores that choice: it stands in
  // for the top-bar buttons too, so it always lists every place.
  const chosenItems = useSidebarItems(userId);
  const destinations = useMemo(
    () =>
      allDestinations
        ? visibleDestinations({ mobileWeb: false, gamesEnabled }).filter((d) => d.placement !== 'page')
        : chosenItems,
    [allDestinations, gamesEnabled, chosenItems],
  );
  const m = useMatch({ path: '/teams/:teamId/*', end: false });
  const teamId = m?.params.teamId;
  const sidebarData = useAppDataSelector(
    (d) => ({
      teams: d.teams,
      todoGroups: d.todoGroups,
      todoItems: d.todoItems,
      notes: d.notes,
      noteGroups: d.noteGroups,
    }),
    (a, b) =>
      a.teams === b.teams &&
      a.todoGroups === b.todoGroups &&
      a.todoItems === b.todoItems &&
      a.notes === b.notes &&
      a.noteGroups === b.noteGroups,
  );
  const team = teamId ? sidebarData.teams.find((t) => t.id === teamId) : undefined;

  // Compute small badges for nav links that have a "hidden by filter"
  // failure mode. The point is to make data presence obvious from the
  // sidebar so a user who walks into an "empty" Todos / Notes page can
  // tell at a glance that the data is on disk and just filtered out.
  //
  // - Todos: open-todo count by default, plus an "(N archived)" hint
  //   when every todo group has been archived (the exact failure mode
  //   the user reported). Showing it in the sidebar means the user sees
  //   the warning even before they click into the page.
  // - Notes: locked vs unlocked split, again only when relevant.
  //
  // Both scans are keyed on the array references, so a keystroke in the editor
  // (which replaces one note object and therefore the `notes` array) re-counts
  // notes but leaves the todo counts alone.
  const todoSummary = useMemo(() => {
    const archivedGroups = sidebarData.todoGroups.filter((g) => g.archived).length;
    const openTodos = sidebarData.todoItems.filter(
      (todo) => todo.status !== 'done' && todo.status !== 'cancelled' && todo.archived !== true,
    ).length;
    const allArchived = sidebarData.todoGroups.length > 0 && archivedGroups === sidebarData.todoGroups.length;
    return { openTodos, allArchived, archivedGroups };
  }, [sidebarData.todoGroups, sidebarData.todoItems]);
  const notesSummary = useMemo(() => {
    let total = 0;
    let locked = 0;
    const isArchived = noteArchiveLens(sidebarData.noteGroups);
    for (const n of sidebarData.notes) {
      if (isArchived(n)) continue;
      total += 1;
      if (n.locked) locked += 1;
    }
    return { total, locked };
  }, [sidebarData.notes, sidebarData.noteGroups]);

  /** The count badge of the rows that carry one; its accessible text keeps the detail the tooltip no longer shows. */
  const todoLabel = !todoSummary.allArchived
    ? tn(todoSummary.openTodos, '{n} open todo', '{n} open todos')
    : todoSummary.archivedGroups === 1
      ? tn(
          todoSummary.openTodos,
          '{n} open todo hidden in {lists} archived list',
          '{n} open todos hidden in {lists} archived list',
          { lists: todoSummary.archivedGroups },
        )
      : tn(
          todoSummary.openTodos,
          '{n} open todo hidden in {lists} archived lists',
          '{n} open todos hidden in {lists} archived lists',
          { lists: todoSummary.archivedGroups },
        );
  const extrasFor = (id: SidebarDestination['id']): { badge?: ReactNode } => {
    if (id === 'todos') {
      return {
        badge:
          todoSummary.openTodos > 0 || todoSummary.allArchived ? (
            <span
              className={`app-sidebar__badge${todoSummary.allArchived ? ' app-sidebar__badge--warn' : ''}`}
              title={todoSummary.allArchived ? todoLabel : undefined}
              aria-label={todoLabel}
            >
              {todoSummary.allArchived ? `${todoSummary.openTodos} ⚠` : todoSummary.openTodos}
            </span>
          ) : null,
      };
    }
    if (id === 'notes') {
      return {
        badge:
          notesSummary.total > 0 ? (
            <span
              className="app-sidebar__badge"
              aria-label={
                notesSummary.locked > 0
                  ? tn(notesSummary.total, '{n} note, {locked} locked', '{n} notes, {locked} locked', {
                      locked: notesSummary.locked,
                    })
                  : tn(notesSummary.total, '{n} note', '{n} notes')
              }
            >
              {notesSummary.total}
            </span>
          ) : null,
      };
    }
    return {};
  };

  return (
    <aside className="app-sidebar" aria-label={t('Main navigation')}>
      <div className="app-sidebar__brand">
        {/* First in the DOM so it is the first tab stop, and the same node in both states so focus survives the
            switch; CSS puts it at the right end of the row (expanded) or above the logo (rail). */}
        {onToggleNav ? <NavToggleButton className="app-sidebar__toggle" expanded={!collapsed} onToggle={onToggleNav} /> : null}
        <img className="app-sidebar__logo" src={brandIconUrl()} alt="" aria-hidden />
        {!collapsed ? (
          <div className="app-sidebar__brand-text">
            <span className="app-sidebar__title">Cadence</span>
            <span className="app-sidebar__subtitle">{t('Leadership workspace')}</span>
          </div>
        ) : null}
      </div>

      <nav className="app-sidebar__nav" aria-label={t('Workspace')}>
        {/* A short flat list of the places used every day (the user picks which, Settings → Sidebar). Utilities,
            Analytics, Games and AI are buttons in the top bar; Profile, Archive and Settings live in the footer. */}
        {destinations.map((dest) => (
          <div key={dest.id} className="app-sidebar__item">
            <DestItem dest={dest} collapsed={collapsed} {...extrasFor(dest.id)} />
            {dest.id === 'teams' && teamId && team ? (
              <div className="app-sidebar__team">
                {!collapsed ? <div className="app-sidebar__team-name">{team.name}</div> : null}
                <NavItem to={teamBase(teamId)} end label={t('Overview')} icon={<IcLayoutGrid size={18} />} tone="blue" collapsed={collapsed} />
                <NavItem to={teamMe(teamId)} label={t('Me')} icon={<IcUser size={18} />} tone="teal" collapsed={collapsed} />
                <NavItem to={teamLeader(teamId)} label={t('My leader')} icon={<IcTarget size={18} />} tone="orange" collapsed={collapsed} />
                <NavItem to={teamSkipLevel(teamId)} label={t('Skip-level')} icon={<IcChartBar size={18} />} tone="pink" collapsed={collapsed} />
                <NavItem to={teamPeopleRoute(teamId)} label={t('Members')} icon={<IcUsers size={18} />} tone="green" collapsed={collapsed} />
              </div>
            ) : null}
          </div>
        ))}
      </nav>

      <AppSidebarFooter collapsed={collapsed} />
    </aside>
  );
});
