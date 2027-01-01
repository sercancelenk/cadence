import { lazy, Suspense, type ReactElement } from 'react';
import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AccountProvider, useAccount } from './providers/AccountContext';
import { usePersistentStorageRequest } from './lib/storageDurability';
import { AuthGate, AuthProvider } from './providers/AuthContext';
import { useRetirePlainImageCopies } from './hooks/useRetirePlainImageCopies';
import { AppDataProvider, useElectronReminderBridge, usePersistStatus, usePwaReminderBridge, useReminderWatcher } from './providers/AppDataContext';
import { Layout } from './components/Layout';
import { TeamLayout } from './components/TeamLayout';
import { ThemeProvider } from './providers/ThemeContext';
import { ToastProvider } from './components/ui/Toast';
import { ConfirmProvider } from './components/ui/ConfirmProvider';
import { PATH_GAMES, PATH_TEAMS } from './lib/routes';
import { CommandPalette } from './components/CommandPalette';
import { AiLauncher } from './components/AiLauncher';
import { NotesUnlockProvider } from './providers/NotesUnlockContext';
import { WelcomeTour } from './components/WelcomeTour';
import { WhatsNewHost } from './features/whatsNew/WhatsNewHost';
import { useAnswerQuitSave } from './hooks/useAnswerQuitSave';
import { useAppDeepLink } from './hooks/useAppDeepLink';
import { useConnectLink } from './features/agentAccess/useConnectLink';
import { FeaturesProvider } from './lib/features';
import { BreakReminderCard } from './features/breakReminder/BreakReminderCard';
import { DesktopBackgroundBridge } from './features/desktopBackground/DesktopBackgroundBridge';
import { AgentAccessBridge } from './features/agentAccess/AgentAccessBridge';
import { StickiesBridge } from './features/stickies/StickiesBridge';
import { ShortcutsCheatSheetHost } from './features/shortcuts/ShortcutsCheatSheet';
import { useAppCommands } from './features/shortcuts/useAppCommands';
import { shellFallbackRoutes } from './views/NotFoundPage';
import { FileModeHost } from './features/fileMode/FileModeHost';
import { FileModeQuitGuard } from './features/fileMode/FileModeQuitGuard';
import './app.css';
import { t } from './lib/i18n';

// Each route lives in its own JS chunk. The Markdown editor and `react-markdown`
// only ship with the `People` chunk because that's the only place that needs
// them — initial bundle drops dramatically (especially on the mobile PWA).
const HomePage = lazy(() => import('./views/HomePage').then((m) => ({ default: m.HomePage })));
const HomeTeams = lazy(() => import('./views/HomeTeams').then((m) => ({ default: m.HomeTeams })));
const LoginPage = lazy(() => import('./views/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./views/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const RecoverAccountPage = lazy(() =>
  import('./views/RecoverAccountPage').then((m) => ({ default: m.RecoverAccountPage })),
);
const TodosPage = lazy(() => import('./views/TodosPage').then((m) => ({ default: m.TodosPage })));
const AgendaPage = lazy(() => import('./views/AgendaPage').then((m) => ({ default: m.AgendaPage })));
const AnalyticsPage = lazy(() => import('./views/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const AnalyticsLayout = lazy(() =>
  import('./views/AnalyticsLayout').then((m) => ({ default: m.AnalyticsLayout })),
);
const ActivityReportPage = lazy(() =>
  import('./views/ActivityReportPage').then((m) => ({ default: m.ActivityReportPage })),
);
const ProfilePage = lazy(() => import('./views/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const Settings = lazy(() => import('./views/Settings').then((m) => ({ default: m.Settings })));
const UserGuidePage = lazy(() => import('./views/UserGuidePage').then((m) => ({ default: m.UserGuidePage })));
const ArchivePage = lazy(() => import('./views/ArchivePage').then((m) => ({ default: m.ArchivePage })));
const GamesGate = lazy(() => import('./features/games').then((m) => ({ default: m.GamesGate })));
const GamesHubPage = lazy(() => import('./features/games').then((m) => ({ default: m.GamesHubPage })));
const Game2048Page = lazy(() => import('./features/games').then((m) => ({ default: m.Game2048Page })));
const PathwayPage = lazy(() => import('./features/games').then((m) => ({ default: m.PathwayPage })));
const SudokuPage = lazy(() => import('./features/games').then((m) => ({ default: m.SudokuPage })));
const NotesPage = lazy(() => import('./views/NotesPage').then((m) => ({ default: m.NotesPage })));
const LabelsPage = lazy(() => import('./views/LabelsPage').then((m) => ({ default: m.LabelsPage })));
const FileModePage = lazy(() =>
  import('./features/fileMode/FileModePage').then((m) => ({ default: m.FileModePage })),
);
const UtilitiesDocumentPage = lazy(() =>
  import('./views/UtilitiesDocumentPage').then((m) => ({ default: m.UtilitiesDocumentPage })),
);
const UtilitiesStructuredPage = lazy(() =>
  import('./views/UtilitiesStructuredPage').then((m) => ({ default: m.UtilitiesStructuredPage })),
);
const UtilitiesToolsLayout = lazy(() =>
  import('./views/utilities/UtilitiesToolsLayout').then((m) => ({ default: m.UtilitiesToolsLayout })),
);
const UtilitiesToolsHubPage = lazy(() =>
  import('./views/utilities/UtilitiesToolsHubPage').then((m) => ({ default: m.UtilitiesToolsHubPage })),
);
const UtilitiesToolsEncodePage = lazy(() =>
  import('./views/utilities/UtilitiesToolsEncodePage').then((m) => ({
    default: m.UtilitiesToolsEncodePage,
  })),
);
const UtilitiesToolsHashPage = lazy(() =>
  import('./views/utilities/UtilitiesToolsHashPage').then((m) => ({ default: m.UtilitiesToolsHashPage })),
);
const UtilitiesToolsTextPage = lazy(() =>
  import('./views/utilities/UtilitiesToolsTextPage').then((m) => ({ default: m.UtilitiesToolsTextPage })),
);
const UtilitiesToolsTimePage = lazy(() =>
  import('./views/utilities/UtilitiesToolsTimePage').then((m) => ({ default: m.UtilitiesToolsTimePage })),
);
const UtilitiesToolsCodegenPage = lazy(() =>
  import('./views/utilities/UtilitiesToolsCodegenPage').then((m) => ({
    default: m.UtilitiesToolsCodegenPage,
  })),
);
const UtilitiesToolsErdPage = lazy(() =>
  import('./views/utilities/UtilitiesToolsErdPage').then((m) => ({
    default: m.UtilitiesToolsErdPage,
  })),
);
const UtilitiesToolsSketchPage = lazy(() =>
  import('./views/utilities/UtilitiesToolsSketchPage').then((m) => ({
    default: m.UtilitiesToolsSketchPage,
  })),
);
const PlanningPage = lazy(() =>
  import('./views/PlanningPage').then((m) => ({ default: m.PlanningPage })),
);
const TeamDashboard = lazy(() => import('./views/TeamDashboard').then((m) => ({ default: m.TeamDashboard })));
// All four People routes share the same chunk (they import each other) — using
// individual lazy() calls is fine: Rollup keeps them in one file and Vite
// dedupes the dynamic import promise.
const PeoplePage = lazy(() => import('./views/People').then((m) => ({ default: m.People })));
const PersonRoute = lazy(() => import('./views/People').then((m) => ({ default: m.PersonRoute })));
const TeamMePage = lazy(() => import('./views/People').then((m) => ({ default: m.TeamMePage })));
const TeamLeaderPage = lazy(() => import('./views/People').then((m) => ({ default: m.TeamLeaderPage })));
const TeamSkipLevelPage = lazy(() =>
  import('./views/People').then((m) => ({ default: m.TeamSkipLevelPage })),
);

/**
 * Pick the router and its basename based on where this bundle is being
 * served from. There are three distinct runtime contexts the same source
 * has to support:
 *
 *   1. Electron desktop (`file://`)   — BASE_URL='./' → HashRouter, no basename.
 *   2. Vite dev server (`http://localhost:5173/`) — BASE_URL='/' → BrowserRouter, '/'.
 *   3. GitHub Pages PWA (`/cadence/app/`)         — BASE_URL='/cadence/app/' → BrowserRouter, '/cadence/app'.
 *
 * The trap is a relative-base build (BASE_URL='./') served over http(s):
 * BrowserRouter would activate with basename='.', a string React Router
 * cannot parse — every route silently fails to match and the page renders
 * as a bare <body> ("black screen").
 *
 * The fix: any build that emitted relative asset paths (BASE_URL='./')
 * is an Electron-style bundle. Treat it as HashRouter regardless of how
 * it's being delivered.
 */
const baseUrl = import.meta.env.BASE_URL || '/';
const isElectronStyleBundle = baseUrl === './';
const isFileProtocol =
  typeof window !== 'undefined' && window.location.protocol === 'file:';
const HistoryRouter = isFileProtocol || isElectronStyleBundle ? HashRouter : BrowserRouter;
const routerBasename = (() => {
  // HashRouter ignores basename entirely; only the PWA build (with an
  // absolute Vite base) needs a basename for BrowserRouter to keep its
  // history segments aligned with the GitHub Pages sub-path.
  if (isFileProtocol || isElectronStyleBundle) return undefined;
  // Keep the trailing slash ('/cadence/app/'): links to Home then point at
  // the app root the static host and the service worker scope actually use.
  // Without it Home links to '/cadence/app', which lies outside the SW scope,
  // so reloading Home offline failed. React Router supports a slashed basename.
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
})();

function BootLoading({ label }: { label: string }) {
  return (
    <div className="boot">
      <div className="boot__card">{label}</div>
    </div>
  );
}

function ProtectedShell() {
  const { user, loading } = useAccount();
  const location = useLocation();
  usePersistentStorageRequest(user?.id);
  if (loading) return <BootLoading label={t('Loading session…')} />;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return (
    <AppDataProvider key={user.id}>
      <AuthProvider>
        {/* Beside the gate, not under it: it watches the lock itself, clearing the menu bar focus
            rows and stopping quick capture while the lock screen is up. */}
        <DesktopBackgroundBridge />
        {/* Same place for the same reason: desktop sticky notes get content only while unlocked. */}
        <StickiesBridge />
        {/* And again: AI agents are answered only while unlocked. */}
        <AgentAccessBridge />
        <AuthGate>
          <NotesUnlockProvider>
            <Boot />
          </NotesUnlockProvider>
        </AuthGate>
      </AuthProvider>
    </AppDataProvider>
  );
}

/**
 * When the app is launched from the iOS/Android home-screen shortcut
 * (start_url has `?source=pwa`) and the user lands on `/`, jump straight
 * into the To-dos screen — the primary mobile use-case.
 */
function MobileStartRedirect({ children }: { children: ReactElement }) {
  const location = useLocation();
  const isPwaLaunch =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('source') === 'pwa';
  if (isPwaLaunch && location.pathname === '/') {
    return <Navigate to="/todos" replace />;
  }
  return children;
}

export default function App() {
  useAnswerQuitSave();
  return (
    // Off: a navigation renders at once, as it did before React Router 7. As a transition the old page could stay up, and typed into, after the address changed.
    <HistoryRouter basename={routerBasename} useTransitions={false}>
      <ThemeProvider>
        {/* ToastProvider sits inside ThemeProvider so toasts inherit the
            active CSS theme variables. It sits OUTSIDE the routed surfaces
            (Routes / ProtectedShell) so a toast queued by a route can
            survive a navigation that unmounts that route's tree. */}
        <ToastProvider>
          <ConfirmProvider>
          {/* FeaturesProvider must wrap AccountProvider — login/register routes
              also consult the feature flags (e.g. to hide "Sign up" if a strict
              shared-device policy is in place). */}
          {/* Outside the signed-in shell and the lock gate: quit / window close must get an answer
              about unsaved File mode text on the lock screen and after sign-out too. */}
          <FileModeQuitGuard />
          <FeaturesProvider>
            <AccountProvider>
              <Suspense fallback={<BootLoading label={t('Loading…')} />}>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/recover" element={<RecoverAccountPage />} />
                  <Route path="*" element={<ProtectedShell />} />
                </Routes>
              </Suspense>
            </AccountProvider>
          </FeaturesProvider>
          </ConfirmProvider>
        </ToastProvider>
      </ThemeProvider>
    </HistoryRouter>
  );
}

function Boot() {
  const { ready } = usePersistStatus();
  if (!ready) {
    return (
      <div className="boot">
        <div className="boot__card">{t('Loading data…')}</div>
      </div>
    );
  }
  return <AppRoutes />;
}

function AppRoutes() {
  useAppDeepLink();
  useConnectLink();
  useAppCommands();
  useElectronReminderBridge();
  usePwaReminderBridge();
  useReminderWatcher();
  useRetirePlainImageCopies();
  return (
    <>
      <CommandPalette />
      <AiLauncher />
      <WelcomeTour />
      <WhatsNewHost />
      <BreakReminderCard />
      <ShortcutsCheatSheetHost />
      <FileModeHost />
      <Suspense fallback={<BootLoading label={t('Loading…')} />}>
        <Routes>
          <Route element={<Layout />}>
            <Route
              index
              element={
                <MobileStartRedirect>
                  <HomePage />
                </MobileStartRedirect>
              }
            />
            <Route path={PATH_TEAMS.replace(/^\//, '')} element={<HomeTeams />} />
            <Route path="todos" element={<TodosPage />} />
            <Route path="agenda" element={<AgendaPage />} />
            <Route path="planning" element={<PlanningPage />} />
            <Route path="notes" element={<NotesPage />} />
            <Route path="labels" element={<LabelsPage />} />
            <Route path="file/:id" element={<FileModePage />} />
            <Route path="utilities/document" element={<UtilitiesDocumentPage />} />
            <Route path="utilities/structured" element={<UtilitiesStructuredPage />} />
            <Route path="utilities/tools" element={<UtilitiesToolsLayout />}>
              <Route index element={<UtilitiesToolsHubPage />} />
              <Route path="encode" element={<UtilitiesToolsEncodePage />} />
              <Route path="hash" element={<UtilitiesToolsHashPage />} />
              <Route path="text" element={<UtilitiesToolsTextPage />} />
              <Route path="time" element={<UtilitiesToolsTimePage />} />
              <Route path="codegen" element={<UtilitiesToolsCodegenPage />} />
              <Route path="erd" element={<UtilitiesToolsErdPage />} />
              <Route path="sketch" element={<UtilitiesToolsSketchPage />} />
            </Route>
            <Route path="games" element={<GamesGate />}>
              <Route index element={<GamesHubPage />} />
              <Route path="2048" element={<Game2048Page />} />
              <Route path="pathway" element={<PathwayPage />} />
              <Route path="sudoku" element={<SudokuPage />} />
              <Route path="*" element={<Navigate to={PATH_GAMES} replace />} />
            </Route>
            <Route path="analytics" element={<AnalyticsLayout />}>
              <Route index element={<AnalyticsPage />} />
              <Route path="activity" element={<ActivityReportPage />} />
            </Route>
            <Route path="profile" element={<ProfilePage />} />
            <Route path="guide" element={<UserGuidePage />} />
            <Route path="archive" element={<ArchivePage />} />
            <Route path="settings" element={<Settings />} />
            <Route path="teams/:teamId" element={<TeamLayout />}>
              <Route index element={<TeamDashboard />} />
              <Route path="me" element={<TeamMePage />} />
              <Route path="leader" element={<TeamLeaderPage />} />
              <Route path="skip-level" element={<TeamSkipLevelPage />} />
              <Route path="people" element={<PeoplePage />} />
              <Route path="people/:personId" element={<PersonRoute />} />
            </Route>
            {shellFallbackRoutes()}
          </Route>
        </Routes>
      </Suspense>
    </>
  );
}
