import { useEffect } from 'react';
import { APP_NAME } from '../lib/appBranding';
import { isElectronApp } from '../lib/runtime';
import { breadcrumbFromPath } from './breadcrumbPath';
import { t } from '../lib/i18n';

export const APP_TITLE: string = APP_NAME;

const NO_NAMES = { teams: [], people: [] };

/**
 * The page name for the browser tab. Static labels only: team and person names never reach the tab
 * title, history or bookmarks, so a team page is just "Teams".
 */
export function pageLabelForPath(pathname: string): string {
  if (pathname === '/teams' || pathname.startsWith('/teams/')) return t('Teams');
  const crumbs = breadcrumbFromPath(NO_NAMES, pathname);
  const label = crumbs[crumbs.length - 1]?.label;
  return label && label !== APP_TITLE ? label : '';
}

export function documentTitleFor(label: string): string {
  return label ? `${label} · ${APP_TITLE}` : APP_TITLE;
}

/**
 * Web only: the tab title follows the page ("To-dos · Cadence"). In Electron `document.title` is the
 * window title, so it is left exactly as the shell sets it.
 */
export function usePageTitle(label: string): void {
  useEffect(() => {
    if (isElectronApp()) return;
    document.title = documentTitleFor(label);
  }, [label]);
}
