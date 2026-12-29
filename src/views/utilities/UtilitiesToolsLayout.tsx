import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  PATH_UTILITIES_TOOLS,
  PATH_UTILITIES_TOOLS_CODEGEN,
  PATH_UTILITIES_TOOLS_ENCODE,
  PATH_UTILITIES_TOOLS_ERD,
  PATH_UTILITIES_TOOLS_HASH,
  PATH_UTILITIES_TOOLS_SKETCH,
  PATH_UTILITIES_TOOLS_TEXT,
  PATH_UTILITIES_TOOLS_TIME,
} from '../../lib/routes';
import { t, tc } from '../../lib/i18n';

const TABS: Array<{ to: string; end?: boolean; label: string }> = [
  { to: PATH_UTILITIES_TOOLS, end: true, label: tc('toolsTab', 'Overview') },
  { to: PATH_UTILITIES_TOOLS_ENCODE, label: tc('toolsTab', 'Encode') },
  { to: PATH_UTILITIES_TOOLS_HASH, label: tc('toolsTab', 'Hash') },
  { to: PATH_UTILITIES_TOOLS_TEXT, label: tc('toolsTab', 'Text') },
  { to: PATH_UTILITIES_TOOLS_TIME, label: tc('toolsTab', 'Time') },
  { to: PATH_UTILITIES_TOOLS_CODEGEN, label: tc('toolsTab', 'Codegen') },
  { to: PATH_UTILITIES_TOOLS_ERD, label: 'ERD' },
  { to: PATH_UTILITIES_TOOLS_SKETCH, label: tc('toolsTab', 'Sketch') },
];

/**
 * Shared chrome for Utilities → Tools.
 * Most tools are ephemeral; ERD / Sketch can Save named copies to the workspace.
 */
export function UtilitiesToolsLayout() {
  const { pathname } = useLocation();
  // Sketch is a full-bleed board: drop the title block so the canvas gets the screen.
  // The tab row stays because it is the navigation between tools.
  const onSketch = pathname.startsWith(PATH_UTILITIES_TOOLS_SKETCH);
  return (
    <div className={`page page--wide utilities-tools-page${onSketch ? ' page--tool utilities-tools-page--sketch' : ''}`}>
      {onSketch ? null : (
        <header className="utilities-doc-page__head">
          <div>
            <h1 className="utilities-doc-page__title">{tc('toolsPage', 'Tools')}</h1>
            <p className="utilities-doc-page__lead muted">
              {t('Developer utilities. Encode/hash/text stay ephemeral; ERD and Sketch can Save named copies to your workspace.')}
            </p>
          </div>
        </header>
      )}

      <nav className="utilities-tools-tabs" aria-label={t('Utility tools')}>
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              `utilities-tools-tabs__link${isActive ? ' utilities-tools-tabs__link--active' : ''}`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>

      <div className="utilities-tools-page__body">
        <Outlet />
      </div>
    </div>
  );
}
