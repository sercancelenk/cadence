import { IcLayoutGrid } from '../../components/icons';
import { PLANNING_SLOT_NAMES, type PlanningSideEdge } from '../../lib/planningBoardLayout';
import type { PlanningQuadrant } from '../../lib/planningMatrix';
import { CardMenu } from './PlanningMatrix';

export const planningBoxMoveLabel = (title: string) => `Move ${title} box`;

export type PlanningBoxSwapTarget = { box: PlanningQuadrant; title: string; slot: number };

/** Header menu of one box: swap its place with any other box (grid cell or side column). */
export function PlanningBoxMoveMenu({
  title,
  targets,
  onSwap,
}: {
  title: string;
  targets: PlanningBoxSwapTarget[];
  onSwap: (other: PlanningQuadrant) => void;
}) {
  return (
    <CardMenu
      label={<IcLayoutGrid size={14} />}
      title={`Move the ${title} box: swap its place with another box`}
      ariaLabel={planningBoxMoveLabel(title)}
      className="planning-quadrant__layout-btn"
      menuClassName="planning-card__move-menu planning-box__menu"
    >
      {(close) =>
        targets.map((t) => (
          <button
            key={t.box}
            type="button"
            role="menuitem"
            className="planning-card__move-item"
            onClick={() => {
              close();
              onSwap(t.box);
            }}
          >
            <span>Swap with {t.title}</span>
            <span className="muted small">{PLANNING_SLOT_NAMES[t.slot]}</span>
          </button>
        ))
      }
    </CardMenu>
  );
}

/** Board-level layout menu: which side the side column is on, and reset. */
export function PlanningLayoutMenu({
  side,
  isDefault,
  onSide,
  onReset,
}: {
  side: PlanningSideEdge;
  isDefault: boolean;
  onSide: (side: PlanningSideEdge) => void;
  onReset: () => void;
}) {
  const other: PlanningSideEdge = side === 'end' ? 'start' : 'end';
  return (
    <CardMenu
      label={
        <>
          <IcLayoutGrid size={16} /> Layout
        </>
      }
      title="Board layout: move the side column or reset sizes and places"
      ariaLabel="Board layout"
      className="btn btn--ghost planning-matrix__layout-menu"
      menuClassName="planning-card__move-menu planning-box__menu"
    >
      {(close) => (
        <>
          <button
            type="button"
            role="menuitem"
            className="planning-card__move-item"
            onClick={() => {
              close();
              onSide(other);
            }}
          >
            Side column on the {other === 'start' ? 'left' : 'right'}
          </button>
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
            Reset layout
          </button>
        </>
      )}
    </CardMenu>
  );
}
