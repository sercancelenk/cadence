import { Link, NavLink } from 'react-router-dom';
import { useAppVersion } from '../hooks/useAppVersion';
import { formatAppVersion } from '../lib/appVersionLabel';
import { resolveAppProfileLabel } from '../lib/appProfileLabel';
import { useFeatures } from '../lib/features';
import { PATH_ARCHIVE, PATH_SETTINGS } from '../lib/routes';
import { usePersistStatus } from '../AppDataContext';
import { useTheme } from '../ThemeContext';
import { AccountMenu } from './AccountMenu';
import { SaveStatusIndicator } from './SaveStatusIndicator';
import { IcArchive, IcMoon, IcSettings, IcSun } from './icons';

type Props = { collapsed: boolean };

/** Archive and Settings are icon links; Profile lives in the account menu, the first button of the row. */
const ACCOUNT_LINKS = [
  { to: PATH_ARCHIVE, label: 'Archive', Icon: IcArchive },
  { to: PATH_SETTINGS, label: 'Settings', Icon: IcSettings },
] as const;

export function AppSidebarFooter({ collapsed }: Props) {
  const { features, managed, source } = useFeatures();
  const version = useAppVersion();
  const profile = resolveAppProfileLabel(features, managed, source);
  const v = formatAppVersion(version);
  // Friendly label up front, with the exact build string in the tooltip.
  const versionTooltip = v.isCalVer ? `${v.label} · build ${v.build} · ${v.raw}` : v.raw;

  const { theme, toggle } = useTheme();
  const { lastSaveError, saving, hasPendingSave } = usePersistStatus();
  const themeLabel = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';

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
    </div>
  );

  const saveStatus = <SaveStatusIndicator lastSaveError={lastSaveError} saving={saving} hasPendingSave={hasPendingSave} />;

  if (collapsed) {
    return (
      <div className="app-sidebar__foot">
        {saveStatus}
        {links}
      </div>
    );
  }

  return (
    <div className="app-sidebar__foot">
      <div className="app-sidebar__foot-row">
        <div className="app-sidebar__foot-meta">
          <Link
            to={`${PATH_SETTINGS}#app-profile`}
            className={`app-sidebar__foot-profile${profile.managed ? ' app-sidebar__foot-profile--managed' : ''}`}
            title="Change app profile in Settings"
          >
            {profile.label}
          </Link>
          <Link to={`${PATH_SETTINGS}#version`} className="app-sidebar__foot-version muted small" title={versionTooltip}>
            {v.label}
          </Link>
        </div>
        {saveStatus}
      </div>
      {links}
    </div>
  );
}
