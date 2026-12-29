import { IcLayoutGrid } from '../../components/icons';
import { PLANNING_LAYOUT_PRESETS, type PlanningLayoutPreset } from '../../lib/planningBoardLayout';
import { t } from '../../lib/i18n';
import { CardMenu } from './PlanningMatrix';

/** Board-level layout menu: ready-made arrangements and reset. */
export function PlanningLayoutMenu({
  current,
  isDefault,
  onPreset,
  onReset,
}: {
  /** The preset the board is in now, if any. */
  current: PlanningLayoutPreset | null;
  isDefault: boolean;
  onPreset: (preset: PlanningLayoutPreset) => void;
  onReset: () => void;
}) {
  return (
    <CardMenu
      label={
        <>
          <IcLayoutGrid size={16} /> {t('Layout')}
        </>
      }
      title={t('Board layout: arrange the boxes or reset their sizes and places')}
      ariaLabel={t('Board layout')}
      className="btn btn--ghost planning-matrix__action planning-matrix__layout-menu"
      menuClassName="planning-card__move-menu planning-box__menu"
    >
      {(close) => (
        <>
          {PLANNING_LAYOUT_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitemradio"
              aria-checked={current === p.id}
              className={`planning-card__move-item${current === p.id ? ' is-active' : ''}`}
              onClick={() => {
                close();
                onPreset(p.id);
              }}
            >
              {p.title}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            className="planning-card__move-item"
            disabled={isDefault}
            onClick={() => {
              close();
              onReset();
            }}
          >
            {t('Reset layout')}
          </button>
        </>
      )}
    </CardMenu>
  );
}
