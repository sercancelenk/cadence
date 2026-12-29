import { NavLink, Outlet } from 'react-router-dom';
import { PATH_ANALYTICS, PATH_ANALYTICS_ACTIVITY } from '../lib/routes';
import { t } from '../lib/i18n';

const tabCls = ({ isActive }: { isActive: boolean }) =>
  `analytics-tabs__tab${isActive ? ' analytics-tabs__tab--active' : ''}`;

export function AnalyticsLayout() {
  return (
    <div className="analytics-shell">
      <nav className="analytics-tabs" aria-label={t('Analytics views')}>
        <NavLink to={PATH_ANALYTICS} end className={tabCls} title={t('Overview')}>
          {t('Overview')}
        </NavLink>
        <NavLink to={PATH_ANALYTICS_ACTIVITY} className={tabCls} title={t('Activity')}>
          {t('Activity')}
        </NavLink>
      </nav>
      <Outlet />
    </div>
  );
}
