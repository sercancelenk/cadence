import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { IcSearch } from './icons';
import { NavToggleButton } from './NavToggleButton';
import { CMD_PALETTE_OPEN_EVENT } from './CommandPalette';
import { useAccount } from '../AccountContext';
import { useAppDataActions, useAppDataSelector, usePersistStatus } from '../AppDataContext';
import { useFeatures } from '../lib/features';
import { useMobileWeb } from '../lib/runtime';
import { TopBarHistoryNav } from './TopBarHistoryNav';
import { SaveStatusIndicator } from './SaveStatusIndicator';
import { QuickAddFab } from './QuickAddFab';
import { TopBarShortcuts } from './TopBarShortcuts';
import { QuickAccessStrip } from './QuickAccessStrip';
import { Breadcrumb } from './Breadcrumb';
import { breadcrumbFromPath } from './breadcrumbPath';
import { quickAccessCandidates as quickAccessCandidatesFor } from './sidebarDestinations';
import { useQuickAccess } from './useQuickAccess';
import { t } from '../lib/i18n';

type TopBarProps = {
  navCollapsed: boolean;
  onToggleNav: () => void;
  /** Phone layout: the sidebar is a closed drawer, so the save status stays in the bar. */
  mobile?: boolean;
};

export function TopBar({ navCollapsed, onToggleNav, mobile = false }: TopBarProps) {
  const location = useLocation();
  const mobileWeb = useMobileWeb();
  const { flushPendingSave } = useAppDataActions();
  const { lastSaveError, saving, hasPendingSave } = usePersistStatus();
  const topBarData = useAppDataSelector(
    (d) => ({ teams: d.teams, people: d.people }),
    (a, b) => a.teams === b.teams && a.people === b.people,
  );
  const breadcrumb = useMemo(
    () => breadcrumbFromPath({ teams: topBarData.teams, people: topBarData.people }, location.pathname),
    [topBarData.teams, topBarData.people, location.pathname],
  );
  const { user } = useAccount();
  // The lite mobile-web menu lists fewer links, so the strip only offers what the menu shows. The top
  // bar is mounted once for the whole session, so this is the single place the visits are counted.
  const { features } = useFeatures();
  const gamesEnabled = features.games;
  // Destinations with their own top-bar button (Utilities, Analytics, Games) are never strip candidates.
  const quickAccessCandidates = useMemo(
    () => quickAccessCandidatesFor({ mobileWeb, gamesEnabled }),
    [mobileWeb, gamesEnabled],
  );
  const quickAccess = useQuickAccess(user?.id ?? '', quickAccessCandidates);

  /** Detect the platform once for the keyboard-shortcut badge — Mac users
   *  see ⌘K, everyone else sees Ctrl+K. We can't rely on the OS in the
   *  Electron environment, but `navigator.platform` is good enough here
   *  for a label that's purely cosmetic. */
  const searchTitle = useMemo(() => {
    if (typeof navigator === 'undefined') return t('Search (Ctrl+K)');
    return /mac|iphone|ipad/i.test(navigator.platform) ? t('Search (⌘K)') : t('Search (Ctrl+K)');
  }, []);

  const openSearch = () => window.dispatchEvent(new Event(CMD_PALETTE_OPEN_EVENT));

  return (
    <header className="topbar">
      <div className="topbar__left">
        {/* On desktop the toggle lives in the sidebar's brand row; the phone drawer is closed, so its opener stays here. */}
        {mobile ? <NavToggleButton className="topbar__menu-btn" expanded={!navCollapsed} onToggle={onToggleNav} /> : null}
        <TopBarHistoryNav
          onBeforeNavigate={async () => {
            // Await the 400ms autosave debounce drain so a quick back-hop
            // cannot strand the last keystrokes of the previous screen.
            try {
              await flushPendingSave();
            } catch {
              /* best effort — still allow navigation */
            }
          }}
        />
        <Breadcrumb crumbs={breadcrumb} />
      </div>

      {/* Always rendered, even with no items, so the grid keeps the strip in the middle column. */}
      <div className="topbar__center">
        <QuickAccessStrip items={quickAccess} pathname={location.pathname} />
      </div>

      <div className="topbar__right">
        {/* The sidebar footer carries the save status; with the drawer closed it would be out of sight. */}
        {mobile ? <SaveStatusIndicator lastSaveError={lastSaveError} saving={saving} hasPendingSave={hasPendingSave} /> : null}
        <TopBarShortcuts userId={user?.id ?? ''} />
        {/* Global search trigger. Clicking (or focusing + Enter) opens the existing ⌘K command palette via
            a custom DOM event; the palette is the single source of truth for cross-app search. */}
        <button
          type="button"
          className="icon-btn topbar__search"
          data-tone="blue"
          onClick={openSearch}
          onKeyDown={(e) => {
            if (e.key === '/') {
              e.preventDefault();
              openSearch();
            }
          }}
          aria-label={t('Search across notes, teams, people, items and to-dos')}
          title={searchTitle}
        >
          <IcSearch size={18} />
        </button>
        {/* The "+" menu and its dialogs; it sits beside the search button so it never covers page content. */}
        <QuickAddFab />
      </div>
    </header>
  );
}
