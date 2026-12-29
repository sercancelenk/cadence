import { Link } from 'react-router-dom';
import type { SidebarDestination } from './sidebarDestinations';
import { t } from '../lib/i18n';

type Props = {
  items: readonly SidebarDestination[];
  pathname: string;
};

/**
 * One row of icon-only shortcuts to the destinations the user opens most. Presentational: the
 * hook decides which items to show. Renders nothing when there are none.
 */
export function QuickAccessStrip({ items, pathname }: Props) {
  if (items.length === 0) return null;
  return (
    <nav className="quick-access" aria-label={t('Quick access')}>
      <ul className="quick-access__list">
        {items.map(({ id, to, label, Icon, tone, matches }) => {
          const active = matches(pathname);
          return (
            <li key={id}>
              <Link
                to={to}
                className={`quick-access__link${active ? ' quick-access__link--active' : ''}`}
                aria-label={label}
                aria-current={active ? 'page' : undefined}
                title={label}
                data-tone={tone}
              >
                <Icon size={16} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
