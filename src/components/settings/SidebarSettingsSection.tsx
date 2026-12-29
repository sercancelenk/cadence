import { useId } from 'react';
import { useAccount } from '../../AccountContext';
import { t, tc } from '../../lib/i18n';
import type { SidebarDestination } from '../sidebarDestinations';
import {
  defaultShownInSidebar,
  resetSidebarItems,
  setSidebarItemShown,
  shownInSidebar,
  sidebarItemChoices,
} from '../sidebarPrefs';
import { useSidebarItemOverrides } from '../useSidebarItems';

const CHOICES = sidebarItemChoices();

function ItemLabel({ dest }: { dest: SidebarDestination }) {
  return (
    <span className="sidebar-settings__name">
      <span className="sidebar-settings__ic" data-tone={dest.tone} aria-hidden>
        <dest.Icon size={16} />
      </span>
      {dest.label}
    </span>
  );
}

/**
 * Which places the left sidebar lists, per user on this device. Home, Planning, To-dos and Notes are
 * always there; the rest can be switched on or off and apply at once. Hiding a row hides only the row:
 * the page, its shortcuts, links, breadcrumb and quick-access entry keep working. The bottom-left
 * toolbar and the top-bar buttons are not part of this choice.
 */
export function SidebarSettingsSection() {
  const { user } = useAccount();
  const userId = user?.id ?? '';
  const overrides = useSidebarItemOverrides(userId);
  const fixedHintId = useId();
  const isDefault = CHOICES.optional.every((d) => shownInSidebar(d, overrides) === defaultShownInSidebar(d));
  const resetUnavailable = !userId || isDefault;

  return (
    <section id="sidebar" className="sidebar-settings-panel card" aria-label={t('Sidebar')}>
      <p className="muted">
        {t(
          'Pick the places listed in the left sidebar. Hiding one removes only its row: the page still opens from the command palette, shortcuts, the quick-access strip and links.',
        )}{' '}
        <span className="card__badge">{t('This device')}</span>
      </p>

      <div className="sidebar-settings">
        <div className="sidebar-settings__group">
          <h3 className="sidebar-settings__heading">{t('Always shown')}</h3>
          <p className="sidebar-settings__hint muted small" id={fixedHintId}>
            {t('These four stay in the sidebar and cannot be removed.')}
          </p>
          <ul className="sidebar-settings__list">
            {CHOICES.fixed.map((dest) => (
              <li key={dest.id} className="sidebar-settings__row">
                <ItemLabel dest={dest} />
                <label className="sidebar-settings__switch sidebar-settings__switch--fixed">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={t('Show {name} in the sidebar', { name: dest.label })}
                    aria-describedby={fixedHintId}
                    checked
                    disabled
                    readOnly
                  />
                  <span aria-hidden>{t('Always on')}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>

        <div className="sidebar-settings__group">
          <h3 className="sidebar-settings__heading">{tc('sidebar', 'Optional')}</h3>
          <ul className="sidebar-settings__list">
            {CHOICES.optional.map((dest) => {
              const shown = shownInSidebar(dest, overrides);
              return (
                <li key={dest.id} className="sidebar-settings__row">
                  <ItemLabel dest={dest} />
                  <label className="sidebar-settings__switch">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={t('Show {name} in the sidebar', { name: dest.label })}
                      checked={shown}
                      disabled={!userId}
                      onChange={(e) => setSidebarItemShown(userId, dest.id, e.target.checked)}
                    />
                    <span aria-hidden>{shown ? tc('switch', 'On') : tc('switch', 'Off')}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="row">
          {/* aria-disabled, not disabled: a reset makes the rows the default, and a disabled button would drop
              keyboard focus to the page body right after the click. */}
          <button
            type="button"
            className="btn btn--ghost btn--sm sidebar-settings__reset"
            aria-disabled={resetUnavailable}
            onClick={() => {
              if (!resetUnavailable) resetSidebarItems(userId);
            }}
          >
            {t('Reset to default')}
          </button>
        </div>
      </div>
    </section>
  );
}
