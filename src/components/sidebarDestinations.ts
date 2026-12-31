import type { ComponentType } from 'react';
import {
  IcBraces,
  IcCalendar,
  IcChartBar,
  IcClock,
  IcFileText,
  IcFolder,
  IcGamepad,
  IcHome,
  IcLayoutGrid,
  IcListTodo,
  IcPencil,
  IcSliders,
  IcStickyNote,
  IcTag,
  IcTarget,
} from './icons';
import {
  PATH_AGENDA,
  PATH_ANALYTICS,
  PATH_GAMES,
  PATH_HOME,
  PATH_LABELS,
  PATH_NOTES,
  PATH_PLANNING,
  PATH_TEAMS,
  PATH_TODOS,
  PATH_UTILITIES_DOCUMENT,
  PATH_UTILITIES_STRUCTURED,
  PATH_UTILITIES_TOOLS,
  PATH_UTILITIES_TOOLS_ERD,
  PATH_UTILITIES_TOOLS_SKETCH,
  PATH_UTILITIES_TOOLS_TIME,
} from '../lib/routes';
import { t, tc } from '../lib/i18n';

export type SidebarTone = 'amber' | 'coral' | 'orange' | 'green' | 'blue' | 'pink' | 'violet' | 'teal' | 'slate' | 'ai';

export type SidebarDestinationId =
  | 'home'
  | 'agenda'
  | 'planning'
  | 'todos'
  | 'notes'
  | 'labels'
  | 'analytics'
  | 'document'
  | 'sketch'
  | 'time'
  | 'erd'
  | 'structured'
  | 'others'
  | 'games'
  | 'teams';

/** Where a destination is drawn: a sidebar row, a permanent top-bar button, or only reachable from a page. */
export type DestinationPlacement = 'sidebar' | 'topbar' | 'page';

export type SidebarDestination = {
  id: SidebarDestinationId;
  placement: DestinationPlacement;
  to: string;
  /** Active only on the exact path (Home, Teams): a NavLink `end`. */
  end?: boolean;
  /** The visible name; also the tooltip and accessible name, so a row never says more than it shows. */
  label: string;
  Icon: ComponentType<{ size?: number }>;
  tone: SidebarTone;
  /** Whether the lite mobile-web navigation lists it. */
  mobileWeb: boolean;
  /** True when the path is this destination or a page inside it. */
  matches: (pathname: string) => boolean;
};

const underPath = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Tool pages that have their own menu item; every other page under /utilities/tools belongs to the Utilities hub. */
export const OWN_TOOL_PATHS = [PATH_UTILITIES_TOOLS_TIME, PATH_UTILITIES_TOOLS_ERD, PATH_UTILITIES_TOOLS_SKETCH];

/**
 * Every top-level destination. The sidebar, the top-bar shortcuts, the quick-access strip and the
 * breadcrumb matching all derive from this one list. The order of the `sidebar` entries is the
 * order the sidebar shows them; `topbar` and `page` entries follow.
 */
export const SIDEBAR_DESTINATIONS: readonly SidebarDestination[] = [
  { id: 'home', placement: 'sidebar', to: PATH_HOME, end: true, label: t('Home'), Icon: IcHome, tone: 'amber', mobileWeb: false, matches: (p) => p === PATH_HOME },
  { id: 'agenda', placement: 'sidebar', to: PATH_AGENDA, label: t('Agenda'), Icon: IcCalendar, tone: 'coral', mobileWeb: true, matches: (p) => underPath(p, PATH_AGENDA) },
  { id: 'planning', placement: 'sidebar', to: PATH_PLANNING, label: t('Planning'), Icon: IcTarget, tone: 'orange', mobileWeb: true, matches: (p) => underPath(p, PATH_PLANNING) },
  { id: 'todos', placement: 'sidebar', to: PATH_TODOS, label: t('To-dos'), Icon: IcListTodo, tone: 'green', mobileWeb: true, matches: (p) => underPath(p, PATH_TODOS) },
  { id: 'notes', placement: 'sidebar', to: PATH_NOTES, label: t('Notes'), Icon: IcStickyNote, tone: 'blue', mobileWeb: true, matches: (p) => underPath(p, PATH_NOTES) },
  { id: 'labels', placement: 'sidebar', to: PATH_LABELS, label: t('Labels'), Icon: IcTag, tone: 'teal', mobileWeb: true, matches: (p) => underPath(p, PATH_LABELS) },
  { id: 'sketch', placement: 'sidebar', to: PATH_UTILITIES_TOOLS_SKETCH, label: t('Sketch'), Icon: IcPencil, tone: 'violet', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_TOOLS_SKETCH) },
  { id: 'document', placement: 'sidebar', to: PATH_UTILITIES_DOCUMENT, label: t('Document'), Icon: IcFileText, tone: 'blue', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_DOCUMENT) },
  { id: 'structured', placement: 'sidebar', to: PATH_UTILITIES_STRUCTURED, label: 'JSON / YAML', Icon: IcBraces, tone: 'amber', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_STRUCTURED) },
  { id: 'teams', placement: 'sidebar', to: PATH_TEAMS, end: true, label: t('Teams'), Icon: IcFolder, tone: 'violet', mobileWeb: false, matches: (p) => underPath(p, PATH_TEAMS) },
  {
    id: 'others',
    placement: 'topbar',
    to: PATH_UTILITIES_TOOLS,
    label: t('Utilities'),
    Icon: IcSliders,
    tone: 'slate',
    mobileWeb: false,
    matches: (p) => underPath(p, PATH_UTILITIES_TOOLS) && !OWN_TOOL_PATHS.some((own) => underPath(p, own)),
  },
  { id: 'analytics', placement: 'topbar', to: PATH_ANALYTICS, label: t('Analytics'), Icon: IcChartBar, tone: 'pink', mobileWeb: false, matches: (p) => underPath(p, PATH_ANALYTICS) },
  { id: 'games', placement: 'topbar', to: PATH_GAMES, label: t('Games'), Icon: IcGamepad, tone: 'teal', mobileWeb: false, matches: (p) => underPath(p, PATH_GAMES) },
  { id: 'time', placement: 'page', to: PATH_UTILITIES_TOOLS_TIME, label: tc('nav', 'Time'), Icon: IcClock, tone: 'teal', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_TOOLS_TIME) },
  { id: 'erd', placement: 'page', to: PATH_UTILITIES_TOOLS_ERD, label: t('ER diagram'), Icon: IcLayoutGrid, tone: 'green', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_TOOLS_ERD) },
];

/**
 * The destinations the signed-in user may see: the lite mobile-web menu lists fewer, and Games
 * exists only when its feature flag is on. Every list built from the destinations goes through here
 * so a stale quick-access log can never surface a destination the flag hides. `placement` narrows
 * the list to where the destination is drawn.
 */
export function visibleDestinations(opts: { mobileWeb: boolean; gamesEnabled: boolean; placement?: DestinationPlacement }): SidebarDestination[] {
  return SIDEBAR_DESTINATIONS.filter(
    (d) =>
      (!opts.mobileWeb || d.mobileWeb) &&
      (d.id !== 'games' || opts.gamesEnabled) &&
      (opts.placement === undefined || d.placement === opts.placement),
  );
}

/**
 * What the quick-access strip may offer: every visible destination except those with a permanent top-bar
 * button (Utilities, Analytics, Games), so Time and ER diagram can still surface when used often.
 */
export function quickAccessCandidates(opts: { mobileWeb: boolean; gamesEnabled: boolean }): SidebarDestination[] {
  return visibleDestinations(opts).filter((d) => d.placement !== 'topbar');
}

export function sidebarDestination(id: SidebarDestinationId): SidebarDestination {
  const found = SIDEBAR_DESTINATIONS.find((d) => d.id === id);
  if (!found) throw new Error(`Unknown sidebar destination: ${id}`);
  return found;
}

/** The destination a path belongs to (a sub-route counts for its parent), or undefined for pages outside the menu. */
export function destinationForPath(pathname: string): SidebarDestination | undefined {
  return SIDEBAR_DESTINATIONS.find((d) => d.matches(pathname));
}
