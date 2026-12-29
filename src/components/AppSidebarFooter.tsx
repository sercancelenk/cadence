import { NavLink } from 'react-router-dom';
import { useAppIdentity } from '../hooks/useAppIdentity';
import { PATH_ARCHIVE, PATH_SETTINGS } from '../lib/routes';
import { usePersistStatus } from '../AppDataContext';
import { useTheme } from '../ThemeContext';
import { AccountMenu } from './AccountMenu';
import { SaveStatusIndicator } from './SaveStatusIndicator';
import { IcArchive, IcMoon, IcSettings, IcSun } from './icons';
import { t } from '../lib/i18n';

type Props = { collapsed: boolean };

/** Archive and Settings are icon links; Profile, the app profile label and the version live in the account menu, the first button of the row. */
const ACCOUNT_LINKS = [
  { to: PATH_ARCHIVE, label: t('Archive'), Icon: IcArchive },
  { to: PATH_SETTINGS, label: t('Settings'), Icon: IcSettings },
] as const;

export function AppSidebarFooter({ collapsed }: Props) {
  const { profile, version: v } = useAppIdentity();

  const { theme, toggle } = useTheme();
  const { lastSaveError, saving, hasPendingSave } = usePersistStatus();
  const themeLabel = theme === 'dark' ? t('Switch to light theme') : t('Switch to dark theme');

  const saveStatus = <SaveStatusIndicator lastSaveError={lastSaveError} saving={saving} hasPendingSave={hasPendingSave} />;

  // One toolbar row. Expanded, the save status is its last, right-most item (it is the save-failure
  // signal, so it is never tucked into a menu); on the rail it sits above the stacked buttons.
  const links = (
    <div className="app-sidebar__foot-links">
      <AccountMenu />
      <button type="button" className="app-sidebar__foot-btn" aria-label={themeLabel} title={themeLabel} onClick={toggle}>
        {theme === 'dark' ? <IcSun size={16} /> : <IcMoon size={16} />}
      </button>
      {ACCOUNT_LINKS.map(({ to, label, Icon }) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive }) => `app-sidebar__foot-btn${isActive ? ' app-sidebar__foot-btn--active' : ''}`}
          aria-label={label}
          // The rail has no room for the workspace label and version, so the Settings tooltip carries them.
          title={collapsed && to === PATH_SETTINGS ? `${label} · ${profile.label} · ${v.label}` : label}
        >
          <Icon size={16} />
        </NavLink>
      ))}
      {collapsed ? null : <span className="app-sidebar__foot-status">{saveStatus}</span>}
    </div>
  );

  if (collapsed) {
    return (
      <div className="app-sidebar__foot">
        {saveStatus}
        {links}
      </div>
    );
  }

  return <div className="app-sidebar__foot">{links}</div>;
}
