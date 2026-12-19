import type { AppData } from '../model';
import {
  PATH_AGENDA,
  PATH_ANALYTICS,
  PATH_ANALYTICS_ACTIVITY,
  PATH_ARCHIVE,
  PATH_FILE,
  PATH_GAMES,
  PATH_GUIDE,
  PATH_HOME,
  PATH_NOTES,
  PATH_PLANNING,
  PATH_PROFILE,
  PATH_SETTINGS,
  PATH_TEAMS,
  PATH_TODOS,
  PATH_UTILITIES_DOCUMENT,
  PATH_UTILITIES_STRUCTURED,
  PATH_UTILITIES_TOOLS,
} from '../lib/routes';
import { teamBase } from '../lib/teamPaths';

/** One breadcrumb segment. `to` is set only when the segment is a real route; the last segment never links. */
export type Crumb = { label: string; to?: string };

const TOOL_LABELS: Record<string, string> = {
  encode: 'Encode',
  hash: 'Hash',
  text: 'Text',
  time: 'Time',
  codegen: 'Codegen',
  erd: 'ERD',
  sketch: 'Sketch',
};

const GAME_LABELS: Record<string, string> = { '2048': '2048', pathway: 'Pathway', sudoku: 'Sudoku' };

const SIMPLE_LABELS: Record<string, string> = {
  [PATH_HOME]: 'Home',
  [PATH_TODOS]: 'To-dos',
  [PATH_AGENDA]: 'Agenda',
  [PATH_PLANNING]: 'Planning',
  [PATH_NOTES]: 'Notes',
  [PATH_GUIDE]: 'User guide',
  [PATH_ANALYTICS]: 'Analytics',
  [PATH_PROFILE]: 'Profile',
  [PATH_SETTINGS]: 'Settings',
  [PATH_ARCHIVE]: 'Archive',
  [PATH_TEAMS]: 'Teams',
};

function trimSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

/** Segments for the top bar. Pure: reads only team and people names. */
export function breadcrumbFromPath(data: Pick<AppData, 'teams' | 'people'>, rawPath: string): Crumb[] {
  const pathname = trimSlash(rawPath);
  const simple = Object.hasOwn(SIMPLE_LABELS, pathname) ? SIMPLE_LABELS[pathname] : undefined;
  if (simple) return [{ label: simple }];

  if (pathname === PATH_ANALYTICS_ACTIVITY) {
    return [{ label: 'Analytics', to: PATH_ANALYTICS }, { label: 'Activity' }];
  }
  if (pathname === PATH_UTILITIES_DOCUMENT) return [{ label: 'Utilities' }, { label: 'Document' }];
  if (pathname === PATH_UTILITIES_STRUCTURED) return [{ label: 'Utilities' }, { label: 'JSON / YAML' }];
  if (pathname === PATH_UTILITIES_TOOLS || pathname.startsWith(`${PATH_UTILITIES_TOOLS}/`)) {
    // Own keys only: the URL is user input, and `__proto__` / `constructor` would otherwise return
    // Object.prototype members, which React cannot render (the top bar sits outside the route boundary).
    const slug = pathname.slice(PATH_UTILITIES_TOOLS.length + 1);
    const tool = Object.hasOwn(TOOL_LABELS, slug) ? TOOL_LABELS[slug] : undefined;
    if (!tool) return [{ label: 'Utilities' }, { label: 'Tools' }];
    return [{ label: 'Utilities' }, { label: 'Tools', to: PATH_UTILITIES_TOOLS }, { label: tool }];
  }

  // Static label only: the file name never reaches the tab title or history.
  if (pathname.startsWith(`${PATH_FILE}/`)) return [{ label: 'File' }];

  if (pathname === PATH_GAMES) return [{ label: 'Games' }];
  if (pathname.startsWith(`${PATH_GAMES}/`)) {
    const slug = pathname.slice(PATH_GAMES.length + 1);
    const game = Object.hasOwn(GAME_LABELS, slug) ? GAME_LABELS[slug] : undefined;
    return game ? [{ label: 'Games', to: PATH_GAMES }, { label: game }] : [{ label: 'Games' }];
  }

  const tm = pathname.match(/^\/teams\/([^/]+)/);
  if (!tm) return [{ label: 'Cadence' }];
  const id = tm[1]!;
  const base = teamBase(id);
  const teamName = data.teams.find((x) => x.id === id)?.name ?? 'Team';
  const teams: Crumb = { label: 'Teams', to: PATH_TEAMS };
  const team: Crumb = { label: teamName, to: base };
  const section = (label: string): Crumb[] => [teams, team, { label }];

  if (pathname === base) return [teams, { label: teamName }];
  if (pathname.startsWith(`${base}/me`)) return section('Me');
  if (pathname.startsWith(`${base}/leader`)) return section('My leader');
  if (pathname.startsWith(`${base}/skip-level`)) return section('Skip-level');
  if (pathname === `${base}/people`) return section('Members');
  if (pathname.startsWith(`${base}/people/`)) {
    const rest = pathname.slice(`${base}/people/`.length);
    if (rest && !rest.includes('/')) {
      return section(data.people.find((p) => p.id === rest)?.name ?? 'Person');
    }
  }
  return [teams, { label: teamName }];
}
