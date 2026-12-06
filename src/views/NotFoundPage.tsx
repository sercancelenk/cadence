import { Link, Navigate, Route, useLocation } from 'react-router-dom';
import { PATH_HOME, PATH_UTILITIES_TOOLS } from '../lib/routes';

/**
 * In-shell fallback for any path the signed-in route table does not know.
 * Rendered inside <Layout>, so the sidebar and top bar stay usable; without
 * it an unknown URL rendered an empty main area with no way back.
 */
export function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <div className="page not-found-page">
      <header className="page-head">
        <h1>Page not found</h1>
        <p className="muted">
          There is no page at <code>{pathname}</code>. It may have moved, or the link may be mistyped.
        </p>
      </header>
      <p>
        <Link className="btn btn--primary" to={PATH_HOME}>
          Go to Home
        </Link>
      </p>
    </div>
  );
}

/**
 * Last children of the signed-in <Layout> route group. Kept here (not inline
 * in App.tsx) so the fallback behaviour is unit-testable without the app's
 * providers. `/utilities` is only a menu group; its first real page is Tools.
 */
export function shellFallbackRoutes() {
  return (
    <>
      <Route path="utilities" element={<Navigate to={PATH_UTILITIES_TOOLS} replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </>
  );
}
