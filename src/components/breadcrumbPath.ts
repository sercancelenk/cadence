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
  PATH_LABELS,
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
import { t, tc } from '../lib/i18n';

/** One breadcrumb segment. `to` is set only when the segment is a real route; the last segment never links. */
export type Crumb = { label: string; to?: string };

const TOOL_LABELS: Record<string, string> = {
  encode: t('Encode'),
  hash: 'Hash',
  text: t('Text'),
  time: tc('nav', 'Time'),
  codegen: t('Codegen'),
  erd: 'ERD',
  sketch: t('Sketch'),
};

const GAME_LABELS: Record<string, string> = { '2048': '2048', pathway: 'Pathway', sudoku: 'Sudoku' };

const SIMPLE_LABELS: Record<string, string> = {
  [PATH_HOME]: t('Home'),
  [PATH_TODOS]: t('To-dos'),
  [PATH_AGENDA]: t('Agenda'),
  [PATH_PLANNING]: t('Planning'),
  [PATH_NOTES]: t('Notes'),
  [PATH_LABELS]: t('Labels'),
  [PATH_GUIDE]: t('User guide'),
  [PATH_ANALYTICS]: t('Analytics'),
  [PATH_PROFILE]: t('Profile'),
  [PATH_SETTINGS]: t('Settings'),
  [PATH_ARCHIVE]: t('Archive'),
  [PATH_TEAMS]: t('Teams'),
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
    return [{ label: t('Analytics'), to: PATH_ANALYTICS }, { label: t('Activity') }];
  }
  if (pathname === PATH_UTILITIES_DOCUMENT) return [{ label: t('Utilities') }, { label: t('Document') }];
  if (pathname === PATH_UTILITIES_STRUCTURED) return [{ label: t('Utilities') }, { label: 'JSON / YAML' }];
  if (pathname === PATH_UTILITIES_TOOLS || pathname.startsWith(`${PATH_UTILITIES_TOOLS}/`)) {
    // Own keys only: the URL is user input, and `__proto__` / `constructor` would otherwise return
    // Object.prototype members, which React cannot render (the top bar sits outside the route boundary).
    const slug = pathname.slice(PATH_UTILITIES_TOOLS.length + 1);
    const tool = Object.hasOwn(TOOL_LABELS, slug) ? TOOL_LABELS[slug] : undefined;
    if (!tool) return [{ label: t('Utilities') }, { label: t('Tools') }];
    return [{ label: t('Utilities') }, { label: t('Tools'), to: PATH_UTILITIES_TOOLS }, { label: tool }];
  }

  // Static label only: the file name never reaches the tab title or history.
  if (pathname.startsWith(`${PATH_FILE}/`)) return [{ label: t('File') }];

  if (pathname === PATH_GAMES) return [{ label: t('Games') }];
  if (pathname.startsWith(`${PATH_GAMES}/`)) {
    const slug = pathname.slice(PATH_GAMES.length + 1);
    const game = Object.hasOwn(GAME_LABELS, slug) ? GAME_LABELS[slug] : undefined;
    return game ? [{ label: t('Games'), to: PATH_GAMES }, { label: game }] : [{ label: t('Games') }];
  }

  const tm = pathname.match(/^\/teams\/([^/]+)/);
  if (!tm) return [{ label: 'Cadence' }];
  const id = tm[1]!;
  const base = teamBase(id);
  const teamName = data.teams.find((x) => x.id === id)?.name ?? t('Team');
  const teams: Crumb = { label: t('Teams'), to: PATH_TEAMS };
  const team: Crumb = { label: teamName, to: base };
  const section = (label: string): Crumb[] => [teams, team, { label }];

  if (pathname === base) return [teams, { label: teamName }];
  if (pathname.startsWith(`${base}/me`)) return section(t('Me'));
  if (pathname.startsWith(`${base}/leader`)) return section(t('My leader'));
  if (pathname.startsWith(`${base}/skip-level`)) return section(t('Skip-level'));
  if (pathname === `${base}/people`) return section(t('Members'));
  if (pathname.startsWith(`${base}/people/`)) {
    const rest = pathname.slice(`${base}/people/`.length);
    if (rest && !rest.includes('/')) {
      return section(data.people.find((p) => p.id === rest)?.name ?? t('Person'));
    }
  }
  return [teams, { label: teamName }];
}
