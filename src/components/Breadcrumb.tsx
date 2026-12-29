import { Link } from 'react-router-dom';
import type { Crumb } from './breadcrumbPath';
import { t } from '../lib/i18n';

/**
 * Where the user is. Earlier segments that are real routes link to them; the last one is plain text
 * marked as the current page. Long labels are cut with an ellipsis and never widen the top bar.
 */
export function Breadcrumb({ crumbs }: { crumbs: readonly Crumb[] }) {
  const title = crumbs.map((c) => c.label).join(' · ');
  return (
    <nav className="topbar__crumb" aria-label={t('Breadcrumb')} title={title}>
      <ol className="topbar__crumb-list">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${i}:${c.label}`} className={last ? 'topbar__crumb-item topbar__crumb-item--current' : 'topbar__crumb-item'}>
              {!last && c.to ? (
                <Link to={c.to} className="topbar__crumb-link">
                  {c.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined}>{c.label}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
