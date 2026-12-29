import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AppSidebar } from './AppSidebar';
import { TopBar } from './TopBar';
import { MobileTabBar } from './MobileTabBar';
import { BackToTopFab } from './BackToTopFab';
import { useNavPreference } from './useNavPreference';
import { useAccount } from '../AccountContext';
import { useAppDataActions, usePersistStatus } from '../AppDataContext';
import { isSaveNowShortcut } from '../lib/saveNowShortcut';
import { routeSaveShortcut } from '../features/fileMode/fileModeSaveRoute';
import { IcAlertTriangle, IcX } from './icons';
import { PATH_SETTINGS } from '../lib/routes';
import { isElectronApp } from '../lib/runtime';
import { ErrorBoundary } from './ErrorBoundary';
import { UpdateReadyNotice } from './UpdateReadyNotice';
import { UnfinishedImportBanner } from './UnfinishedImportBanner';
import { WayBackReminder } from './WayBackReminder';
import { EarlierPasswordBanner } from './EarlierPassword';
import { pageLabelForPath, usePageTitle } from './pageTitle';
import { t, tx } from '../lib/i18n';

const MOBILE_BREAKPOINT = 700;
/** Below this width the sidebar starts as the icon-only rail, until the user chooses otherwise. */
const NARROW_BREAKPOINT = 1000;

function detectIsMobile(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`).matches;
}

function detectIsNarrow(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia(`(max-width: ${NARROW_BREAKPOINT - 1}px)`).matches;
}

export function Layout() {
  const [isMobile, setIsMobile] = useState<boolean>(detectIsMobile);
  const [isNarrow, setIsNarrow] = useState<boolean>(detectIsNarrow);
  // On phones we want the user to see content first; the sidebar opens as a
  // slide-in drawer when the hamburger is tapped. On desktop the sidebar is
  // visible by default and the toggle switches between full / collapsed. Narrow
  // desktop windows start collapsed, but only until the user chooses: an explicit
  // choice is remembered per user on this device and always wins.
  const [drawerClosed, setDrawerClosed] = useState<boolean>(true);
  const refocusNavToggle = useRef(false);
  const { user } = useAccount();
  const [navPreference, chooseNavCollapsed] = useNavPreference(user?.id ?? '');
  const desktopCollapsed = navPreference ?? isNarrow;
  const navCollapsed = isMobile ? drawerClosed : desktopCollapsed;
  // Stable between renders: the memoised sidebar receives it, and a fresh function each render would
  // defeat that memo (and re-run its badge scans).
  const toggleNav = useCallback(() => {
    if (isMobile) setDrawerClosed((c) => !c);
    else chooseNavCollapsed(!desktopCollapsed);
  }, [isMobile, chooseNavCollapsed, desktopCollapsed]);
  const location = useLocation();
  const { flushPendingSave } = useAppDataActions();

  // ⌘S / Ctrl+S: commit the open editor and write now, without waiting for the
  // autosave interval. (Shift+⌘S saves the open note to a file instead.)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isSaveNowShortcut(e)) return;
      e.preventDefault();
      // File mode on screen: ⌘S saves the open file instead (and only that).
      if (routeSaveShortcut()) return;
      flushPendingSave().catch((err: unknown) => {
        // The save banner already shows the failure; nothing else to do here.
        console.error('[cadence] save now failed', err);
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [flushPendingSave]);

  // Track viewport changes (rotate / resize). Entering the phone layout closes the drawer; the
  // narrow flag only matters while the user has not chosen a sidebar state.
  useEffect(() => {
    const mobileQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`);
    const narrowQuery = window.matchMedia(`(max-width: ${NARROW_BREAKPOINT - 1}px)`);
    const onMobileChange = (e: MediaQueryListEvent) => {
      // The toggle moves between the sidebar and the top bar here, so the focused one is about to unmount.
      const active = document.activeElement;
      refocusNavToggle.current = active instanceof HTMLElement && active.hasAttribute('data-nav-toggle');
      setIsMobile(e.matches);
      setDrawerClosed(true);
    };
    const onNarrowChange = (e: MediaQueryListEvent) => setIsNarrow(e.matches);
    mobileQuery.addEventListener('change', onMobileChange);
    narrowQuery.addEventListener('change', onNarrowChange);
    return () => {
      mobileQuery.removeEventListener('change', onMobileChange);
      narrowQuery.removeEventListener('change', onNarrowChange);
    };
  }, []);

  // A keyboard user on the toggle keeps their place when a resize moves it to the other bar.
  useEffect(() => {
    if (!refocusNavToggle.current) return;
    refocusNavToggle.current = false;
    document.querySelector<HTMLElement>('[data-nav-toggle]')?.focus();
  }, [isMobile]);

  // On mobile, dismiss the drawer whenever the route changes so taps on a
  // sidebar link don't leave the overlay covering the page.
  useEffect(() => {
    if (isMobile) setDrawerClosed(true);
  }, [location.pathname, isMobile]);

  // Lock the body scroll while the mobile drawer is open.
  useEffect(() => {
    if (!isMobile) return;
    document.body.style.overflow = drawerClosed ? '' : 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobile, drawerClosed]);

  const drawerOpen = isMobile && !drawerClosed;
  // Web only (desktop keeps today's drawer): the phone drawer lists every destination, Escape closes
  // it, focus moves into it on open and back to the control that opened it on close.
  const webDrawer = isMobile && !isElectronApp();
  const drawerOpener = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!webDrawer || !drawerOpen) return undefined;
    const active = document.activeElement;
    drawerOpener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    document.querySelector<HTMLElement>('.app-sidebar a[href], .app-sidebar button:not([disabled])')?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setDrawerClosed(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const opener = drawerOpener.current;
      drawerOpener.current = null;
      if (opener?.isConnected) opener.focus();
    };
  }, [webDrawer, drawerOpen]);

  usePageTitle(pageLabelForPath(location.pathname));

  return (
    <div
      className={[
        'app-shell',
        navCollapsed ? 'app-shell--nav-collapsed' : '',
        isMobile ? 'app-shell--mobile' : '',
        isMobile ? 'app-shell--has-tabbar' : '',
        drawerOpen ? 'app-shell--drawer-open' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* First tab stop of the shell; drawn only while focused. Not an in-page anchor: the desktop
          HashRouter would treat "#main-content" as a route. */}
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          focusMainContent(mainRef.current);
        }}
      >
        {t('Skip to content')}
      </a>
      <TopBar
        navCollapsed={navCollapsed}
        onToggleNav={toggleNav}
        mobile={isMobile}
      />
      <SaveErrorBanner />
      <DataIntegrityBanner />
      <UnfinishedImportBanner />
      <EarlierPasswordBanner />
      <WayBackReminder />
      <div className="app-shell__body">
        <AppSidebar
          collapsed={navCollapsed && !isMobile}
          onToggleNav={isMobile ? undefined : toggleNav}
          allDestinations={webDrawer}
          userId={user?.id ?? ''}
        />
        {drawerOpen ? (
          <button
            type="button"
            aria-label={t('Close navigation')}
            title={t('Close navigation')}
            className="app-shell__backdrop"
            onClick={() => setDrawerClosed(true)}
          />
        ) : null}
        <main id="main-content" ref={mainRef} className="main main--scroll main--canvas">
          {/* Per-route boundary: a render crash in one page shows a recoverable
              error in the content area while keeping the sidebar / top bar
              usable so the user can navigate away. Keyed on the path so moving
              to another route automatically clears a previous error. */}
          <ErrorBoundary key={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
      <BackToTopFab />
      <UpdateReadyNotice />
      {isMobile ? (
        <MobileTabBar onToggleMore={() => setDrawerClosed((c) => !c)} moreActive={drawerOpen} />
      ) : null}
    </div>
  );
}

/**
 * Moves focus to the page content. The tabindex exists only while focus is there: a permanent one
 * would make every click on empty page space focus <main> instead of the body, which the game
 * pages' arrow-key fallback relies on.
 */
function focusMainContent(main: HTMLElement | null) {
  if (!main) return;
  main.setAttribute('tabindex', '-1');
  main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
  main.focus();
}

/**
 * High-priority banner shown when boot detects that the freshly loaded
 * workspace is meaningfully smaller than the last-known-good
 * fingerprint we persisted on the previous successful save. This is
 * how we surface "looks like data may have been lost" without ever
 * silently mutating the user's file — the user decides whether to
 * restore a backup, dismiss the alarm (= accept the current state),
 * or just inspect.
 *
 * UX choices:
 *   - Yellow / amber tone, NOT red. Red is reserved for "save failed
 *     right now"; this banner reports a historical suspicion.
 *   - The numbers are spelled out ("12 items → 0 items") because
 *     percentage-only is too abstract under stress.
 *   - "Open Backups & Recovery" is the primary action — it's almost
 *     always what the user wants.
 *   - Dismiss is not destructive: it just rebases the fingerprint to
 *     the current shape. If the user signs out and back in, no banner.
 */
function DataIntegrityBanner() {
  const { dataLossSuspicion, dismissDataLossSuspicion } = usePersistStatus();
  const navigate = useNavigate();
  const electron = isElectronApp();
  if (!dataLossSuspicion) return null;
  const { current, previous } = dataLossSuspicion;
  return (
    <div role="alert" className="data-integrity-banner">
      <span className="data-integrity-banner__icon" aria-hidden>
        <IcAlertTriangle size={16} />
      </span>
      <div className="data-integrity-banner__text">
        <strong>{t('Looks like data may be missing.')}</strong>{' '}
        <span className="data-integrity-banner__detail">
          {tx(
            'Your previous session had <b>{previousTotal} items</b> ({previousTeams} teams, {previousTodos} todos, {previousNotes} notes); this boot loaded <b>{currentTotal} items</b> ({currentTeams} teams, {currentTodos} todos, {currentNotes} notes).',
            {
              b: (c) => <strong>{c}</strong>,
              previousTotal: previous.total,
              previousTeams: previous.teams,
              previousTodos: previous.todoItems,
              previousNotes: previous.notes,
              currentTotal: current.total,
              currentTeams: current.teams,
              currentTodos: current.todoItems,
              currentNotes: current.notes,
            },
          )}
          {electron
            ? ' ' + t('Autosave is paused so nothing overwrites your file. Open Backups & Recovery to restore an earlier snapshot.')
            : ' ' + t('Autosave is paused. Export a JSON backup now if anything looks wrong.')}
        </span>
      </div>
      <div className="data-integrity-banner__actions">
        <button
          type="button"
          className="data-integrity-banner__btn data-integrity-banner__btn--primary"
          onClick={() => navigate(`${PATH_SETTINGS}#backups`)}
        >
          {electron ? t('Open Backups') : t('Export backup')}
        </button>
        <button
          type="button"
          className="data-integrity-banner__btn"
          onClick={dismissDataLossSuspicion}
          aria-label={t('Dismiss (accept current state and resume autosave)')}
          title={t('Dismiss (accept current state and resume autosave)')}
        >
          <IcX size={14} />
        </button>
      </div>
    </div>
  );
}

/**
 * Top-of-screen banner that warns the user when an autosave failed. Shown
 * regardless of which page they're on, because losing a write silently is
 * the worst failure mode for a local-first app. Dismiss is best-effort —
 * the next successful save clears it automatically.
 */
function SaveErrorBanner() {
  const { lastSaveError, clearSaveError } = usePersistStatus();
  const navigate = useNavigate();
  const electron = isElectronApp();
  if (!lastSaveError) return null;
  const reason = lastSaveError.reason ?? 'unknown';
  const detail = lastSaveError.error ?? t('Autosave failed.');
  // A file of a newer Cadence does not open however often it is read; its own message says what to do.
  if (lastSaveError.unreadable && reason !== 'unsupported-version') return <UnreadableBanner reason={reason} />;
  return (
    <div role="alert" className="save-error-banner">
      <span className="save-error-banner__icon" aria-hidden>
        <IcAlertTriangle size={16} />
      </span>
      <div className="save-error-banner__text">
        {/* 'storage-full' = STORAGE_FULL_REASON in providers/AppDataContext (literal: tests mock that module). */}
        {reason === 'storage-full' ? (
          // Plain-language state: the detail is our own copy, no browser error text or reason code.
          <>
            <strong>{t('Browser storage is full.')}</strong>{' '}
            <span className="save-error-banner__detail">{detail}</span>
          </>
        ) : (
          <>
            <strong>{t('Autosave failed.')}</strong>{' '}
            <span className="save-error-banner__detail">{t('{detail} (reason: {reason})', { detail, reason })}</span>
          </>
        )}
      </div>
      <div className="save-error-banner__actions">
        <button
          type="button"
          className="save-error-banner__btn save-error-banner__btn--primary"
          onClick={() => navigate(`${PATH_SETTINGS}#backups`)}
        >
          {electron ? t('Open Backups') : t('Export backup')}
        </button>
        <button
          type="button"
          className="save-error-banner__btn"
          onClick={clearSaveError}
          aria-label={t('Dismiss')}
          title={t('Dismiss')}
        >
          <IcX size={14} />
        </button>
      </div>
    </div>
  );
}

/**
 * The stored workspace could not be read, so the pages behind this look empty and refuse edits. Often that passes (a
 * busy or slow disk): reading again brings everything back. No way to dismiss it, or only an empty app would be left.
 */
function UnreadableBanner({ reason }: { reason: string }) {
  const { reload } = useAppDataActions();
  const navigate = useNavigate();
  const [reading, setReading] = useState(false);
  // One read at a time: a second one would find the first one's result and skip the "much smaller" check.
  const readAgain = () => {
    if (reading) return;
    setReading(true);
    void reload()
      .catch((err: unknown) => console.error('[cadence] reload failed', err))
      .finally(() => setReading(false));
  };
  return (
    <div role="alert" className="save-error-banner">
      <span className="save-error-banner__icon" aria-hidden>
        <IcAlertTriangle size={16} />
      </span>
      <div className="save-error-banner__text">
        <strong>{t('Your workspace could not be opened.')}</strong>{' '}
        <span className="save-error-banner__detail">
          {t(
            'Your saved notes and tasks were not changed, and nothing is saved until they open. If trying again does not help, restart Cadence. (reason: {reason})',
            { reason },
          )}
        </span>
      </div>
      <div className="save-error-banner__actions">
        <button
          type="button"
          className="save-error-banner__btn save-error-banner__btn--primary"
          onClick={readAgain}
          disabled={reading}
        >
          {t('Try again')}
        </button>
        <button type="button" className="save-error-banner__btn" onClick={() => navigate(`${PATH_SETTINGS}#backups`)}>
          {t('Open Backups')}
        </button>
      </div>
    </div>
  );
}
