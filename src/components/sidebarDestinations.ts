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
  IcTarget,
} from './icons';
import {
  PATH_AGENDA,
  PATH_ANALYTICS,
  PATH_GAMES,
  PATH_HOME,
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

export type SidebarTone = 'amber' | 'coral' | 'orange' | 'green' | 'blue' | 'pink' | 'violet' | 'teal' | 'slate' | 'ai';

export type SidebarDestinationId =
  | 'home'
  | 'agenda'
  | 'planning'
  | 'todos'
  | 'notes'
  | 'analytics'
  | 'document'
  | 'sketch'
  | 'time'
  | 'erd'
  | 'structured'
  | 'others'
  | 'games'
  | 'teams';

export type SidebarDestination = {
  id: SidebarDestinationId;
  to: string;
  /** Active only on the exact path (Home, Teams): a NavLink `end`. */
  end?: boolean;
  label: string;
  title: string;
  Icon: ComponentType<{ size?: number }>;
  tone: SidebarTone;
  /** Whether the lite mobile-web navigation lists it. */
  mobileWeb: boolean;
  /** True when the path is this destination or a page inside it. */
  matches: (pathname: string) => boolean;
};

const underPath = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Tool pages that have their own menu item; every other page under /utilities/tools belongs to "Others". */
export const OWN_TOOL_PATHS = [PATH_UTILITIES_TOOLS_TIME, PATH_UTILITIES_TOOLS_ERD, PATH_UTILITIES_TOOLS_SKETCH];

/**
 * The sidebar's top-level links, in the order the sidebar shows them. The sidebar renders them from
 * here and the quick-access strip derives its icons from here, so there is a single list.
 */
export const SIDEBAR_DESTINATIONS: readonly SidebarDestination[] = [
  { id: 'home', to: PATH_HOME, end: true, label: 'Home', title: 'Home', Icon: IcHome, tone: 'amber', mobileWeb: false, matches: (p) => p === PATH_HOME },
  { id: 'agenda', to: PATH_AGENDA, label: 'Agenda', title: 'Agenda', Icon: IcCalendar, tone: 'coral', mobileWeb: true, matches: (p) => underPath(p, PATH_AGENDA) },
  { id: 'planning', to: PATH_PLANNING, label: 'Planning', title: 'Planning — personal Eisenhower matrix', Icon: IcTarget, tone: 'orange', mobileWeb: true, matches: (p) => underPath(p, PATH_PLANNING) },
  { id: 'todos', to: PATH_TODOS, label: 'To-dos', title: 'To-dos', Icon: IcListTodo, tone: 'green', mobileWeb: true, matches: (p) => underPath(p, PATH_TODOS) },
  { id: 'notes', to: PATH_NOTES, label: 'Notes', title: 'Notes', Icon: IcStickyNote, tone: 'blue', mobileWeb: true, matches: (p) => underPath(p, PATH_NOTES) },
  { id: 'analytics', to: PATH_ANALYTICS, label: 'Analytics', title: 'Analytics', Icon: IcChartBar, tone: 'pink', mobileWeb: false, matches: (p) => underPath(p, PATH_ANALYTICS) },
  { id: 'document', to: PATH_UTILITIES_DOCUMENT, label: 'Document', title: 'Document — scratch pad', Icon: IcFileText, tone: 'blue', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_DOCUMENT) },
  { id: 'sketch', to: PATH_UTILITIES_TOOLS_SKETCH, label: 'Sketch', title: 'Sketch — whiteboard', Icon: IcPencil, tone: 'violet', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_TOOLS_SKETCH) },
  { id: 'time', to: PATH_UTILITIES_TOOLS_TIME, label: 'Time', title: 'Time — durations, epoch, cron', Icon: IcClock, tone: 'teal', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_TOOLS_TIME) },
  { id: 'erd', to: PATH_UTILITIES_TOOLS_ERD, label: 'ER diagram', title: 'ER diagram', Icon: IcLayoutGrid, tone: 'green', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_TOOLS_ERD) },
  { id: 'structured', to: PATH_UTILITIES_STRUCTURED, label: 'JSON / YAML', title: 'JSON / YAML editor', Icon: IcBraces, tone: 'amber', mobileWeb: false, matches: (p) => underPath(p, PATH_UTILITIES_STRUCTURED) },
  {
    id: 'others',
    to: PATH_UTILITIES_TOOLS,
    label: 'Others',
    title: 'Other developer tools — encode, hash, text, codegen',
    Icon: IcSliders,
    tone: 'slate',
    mobileWeb: false,
    matches: (p) => underPath(p, PATH_UTILITIES_TOOLS) && !OWN_TOOL_PATHS.some((own) => underPath(p, own)),
  },
  { id: 'games', to: PATH_GAMES, label: 'Games', title: 'Games — a short break', Icon: IcGamepad, tone: 'pink', mobileWeb: false, matches: (p) => underPath(p, PATH_GAMES) },
  { id: 'teams', to: PATH_TEAMS, end: true, label: 'Teams', title: 'Teams', Icon: IcFolder, tone: 'violet', mobileWeb: false, matches: (p) => underPath(p, PATH_TEAMS) },
];

/**
 * The destinations the signed-in user may see: the lite mobile-web menu lists fewer, and Games
 * exists only when its feature flag is on. Every list built from the destinations goes through here
 * so a stale quick-access log can never surface a destination the flag hides.
 */
export function visibleDestinations(opts: { mobileWeb: boolean; gamesEnabled: boolean }): SidebarDestination[] {
  return SIDEBAR_DESTINATIONS.filter((d) => (!opts.mobileWeb || d.mobileWeb) && (d.id !== 'games' || opts.gamesEnabled));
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
