import {
  closestCenter,
  DndContext,
  DragOverlay,
  getFirstCollision,
  KeyboardSensor,
  MeasuringStrategy,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { IcGrip, IcSparkles } from '../../components/icons';
import type { DelegateOption } from '../../lib/ai/delegates';
import { PATH_SETTINGS } from '../../lib/routes';
import { PlanningPointerSensor, PlanningTouchSensor } from './planningDragSensors';
import type { TodoGroup, TodoItem } from '../../model';
import {
  PLANNING_FOCUS_MAX,
  PLANNING_HUB_MAX_ITEMS,
  PLANNING_QUADRANT_META,
  PLANNING_UNSORTED_META,
  groupPlanningItemsByQuadrant,
  type PlanningQuadrant,
} from '../../lib/planningMatrix';
import {
  PLANNING_SIDE_SLOT,
  PLANNING_SLOT_NAMES,
  isDefaultPlanningBoardLayout,
  planningGridTracks,
  planningLayoutColumns,
  type PlanningBoardLayout,
} from '../../lib/planningBoardLayout';
import {
  PLANNING_CONTAINER_PREFIX,
  PLANNING_MOVE_TARGETS,
  PlanningQuadrantCell,
  PlanningTaskCard,
  type PlanningCardHandlers,
} from './PlanningMatrix';
import { PlanningBoxMoveMenu, PlanningLayoutMenu, planningBoxMoveLabel } from './PlanningBoardLayoutMenus';
import { PlanningSplitter } from './PlanningSplitter';
import {
  isPlanningArrowKey,
  planningBoxGripLabel,
  planningBoxInDirection,
  planningBoxOfActive,
} from './planningBoxMove';
import { usePlanningBoardLayout } from './usePlanningBoardLayout';
import { usePlanningBoardResize } from './usePlanningBoardResize';

type Columns = Record<PlanningQuadrant, string[]>;

/** A box being moved: by header drag (pointer, touch) or from its grip (keyboard). */
type BoxMove = { box: PlanningQuadrant; target: PlanningQuadrant | null; via: 'pointer' | 'keyboard' };

const BOX_DRAG_HELP_ID = 'planning-box-drag-help';

const QUADRANTS: PlanningQuadrant[] = ['do', 'schedule', 'delegate', 'eliminate', 'unsorted'];

/** localStorage key: whether the Eliminate quadrant is folded. UI-only, never synced. */
export const PLANNING_ELIMINATE_COLLAPSED_KEY = 'cadence.planning.eliminateCollapsed';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(PLANNING_ELIMINATE_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Track sizes as CSS custom properties: the stylesheet uses them only on wide windows,
 * so the stacked layout below 1100px ignores custom sizes without forgetting them.
 */
function layoutStyle(layout: PlanningBoardLayout): CSSProperties {
  return { '--plan-layout-cols': planningLayoutColumns(layout) } as CSSProperties;
}

function gridStyle(layout: PlanningBoardLayout): CSSProperties {
  const { cols, rows } = planningGridTracks(layout);
  return { '--plan-grid-cols': cols, '--plan-grid-rows': rows } as CSSProperties;
}

function quadrantOfContainerId(id: UniqueIdentifier): PlanningQuadrant | null {
  const s = String(id);
  if (!s.startsWith(PLANNING_CONTAINER_PREFIX)) return null;
  const q = s.slice(PLANNING_CONTAINER_PREFIX.length) as PlanningQuadrant;
  return QUADRANTS.includes(q) ? q : null;
}

function findQuadrant(columns: Columns, id: UniqueIdentifier): PlanningQuadrant | null {
  const container = quadrantOfContainerId(id);
  if (container) return container;
  return QUADRANTS.find((q) => columns[q].includes(String(id))) ?? null;
}

export type PlanningMatrixBoardProps = {
  hubItems: TodoItem[];
  groups: TodoGroup[];
  focusIds: Set<string>;
  handlers: PlanningCardHandlers;
  /** Put a card at `index` of `quadrant` (drag and drop). */
  onPlace: (itemId: string, quadrant: PlanningQuadrant, index: number) => void;
  /** Move several cards to the end of `quadrant` in one step. */
  onMoveMany: (ids: string[], quadrant: PlanningQuadrant) => void;
  /** Take several cards out of Planning in one step. */
  onRemoveMany: (ids: string[]) => void;
  delegates?: DelegateOption[];
  /** Set when AI is available: shows "Classify with AI" (disabled while nothing is unsorted). */
  onClassifyWithAi?: () => void;
  /** AI is switched on but no connection is set up yet: shows a link to the AI settings instead. */
  aiNeedsSetup?: boolean;
  /** Signed-in user: the board layout is remembered per user on this device. Empty: not remembered. */
  userId?: string;
};

export function PlanningMatrixBoard({
  hubItems,
  groups,
  focusIds,
  handlers,
  onPlace,
  onMoveMany,
  onRemoveMany,
  delegates,
  onClassifyWithAi,
  aiNeedsSetup = false,
  userId = '',
}: PlanningMatrixBoardProps) {
  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const byQuadrant = useMemo(() => groupPlanningItemsByQuadrant(hubItems), [hubItems]);
  const itemById = useMemo(() => new Map(hubItems.map((i) => [i.id, i])), [hubItems]);
  const baseColumns = useMemo<Columns>(
    () => ({
      do: byQuadrant.do.map((i) => i.id),
      schedule: byQuadrant.schedule.map((i) => i.id),
      delegate: byQuadrant.delegate.map((i) => i.id),
      eliminate: byQuadrant.eliminate.map((i) => i.id),
      unsorted: byQuadrant.unsorted.map((i) => i.id),
    }),
    [byQuadrant],
  );

  // While a drag runs, the board shows the live preview in `dragColumns`; the
  // store is written once, on drop. Cancel (Escape, drop outside) writes nothing.
  const [dragColumns, setDragColumns] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const columns = dragColumns ?? baseColumns;
  const columnsRef = useRef(columns);
  columnsRef.current = columns;

  const [eliminateCollapsed, setEliminateCollapsed] = useState(readCollapsed);
  const toggleEliminate = useCallback(() => {
    setEliminateCollapsed((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(PLANNING_ELIMINATE_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        /* UI preference only */
      }
      return next;
    });
  }, []);

  // ---- Box layout (places and sizes; a device-only UI preference) -----------
  const rootRef = useRef<HTMLDivElement | null>(null);
  const layoutApi = usePlanningBoardLayout(userId);
  const { layout, apply: applyLayout } = layoutApi;
  const boxTitle = useCallback(
    (q: PlanningQuadrant) =>
      q === 'unsorted' ? PLANNING_UNSORTED_META.title : PLANNING_QUADRANT_META.find((m) => m.id === q)?.title ?? q,
    [],
  );
  const splitters = usePlanningBoardResize(rootRef, layoutApi, boxTitle);
  const [layoutNote, setLayoutNote] = useState('');
  /** aria-label of the control to focus once a swap has been drawn. */
  const focusAfterMove = useRef<string | null>(null);

  /**
   * The one way boxes change places: the box menu, a header drag and the keyboard grip all
   * end here. `focus` names the control of box `a` that keeps focus (none after a pointer drop).
   */
  const swapBoxes = (a: PlanningQuadrant, b: PlanningQuadrant, focus: 'menu' | 'grip' | null) => {
    const i = layout.slots.indexOf(a);
    const j = layout.slots.indexOf(b);
    if (i < 0 || j < 0 || i === j) return;
    applyLayout({ type: 'swap', a, b });
    focusAfterMove.current =
      focus === 'menu' ? planningBoxMoveLabel(boxTitle(a)) : focus === 'grip' ? planningBoxGripLabel(boxTitle(a)) : null;
    setLayoutNote(`${boxTitle(a)} moved to ${PLANNING_SLOT_NAMES[j]}. ${boxTitle(b)} moved to ${PLANNING_SLOT_NAMES[i]}.`);
  };

  // A swap remounts the moved box (grid cell and side column are different parents):
  // put focus back on the control it was moved with so keyboard users keep their place.
  useEffect(() => {
    const label = focusAfterMove.current;
    if (!label) return;
    focusAfterMove.current = null;
    const buttons = rootRef.current?.querySelectorAll<HTMLElement>('button[aria-label]') ?? [];
    [...buttons].find((el) => el.getAttribute('aria-label') === label)?.focus();
  }, [layout]);

  // ---- Moving a box by drag (header) or keyboard (grip) ----------------------
  const [boxMove, setBoxMove] = useState<BoxMove | null>(null);
  // Kept after the drop so the overlay's drop animation matches the drag that just ended:
  // a dropped box has a new place, so its ghost must not fly back to where it started.
  const [lastDragKind, setLastDragKind] = useState<'box' | 'card'>('card');
  const boxMoveRef = useRef(boxMove);
  boxMoveRef.current = boxMove;

  const boxRect = (q: PlanningQuadrant) =>
    rootRef.current?.querySelector(`section[data-quadrant="${q}"]`)?.getBoundingClientRect() ?? null;

  const endKeyboardMove = (note: string) => {
    boxMoveRef.current = null;
    setBoxMove(null);
    setLayoutNote(note);
  };

  // Picks the box up, or puts it down (on its target, or in place). Space/Enter on the grip,
  // and a click with detail 0 (screen readers in browse mode send a click, not keys).
  const toggleKeyboardMove = (box: PlanningQuadrant) => {
    const move = boxMoveRef.current;
    const picked = move?.via === 'keyboard' && move.box === box ? move : null;
    if (!picked) {
      const next: BoxMove = { box, target: null, via: 'keyboard' };
      boxMoveRef.current = next;
      setBoxMove(next);
      setLayoutNote(
        `Picked up ${boxTitle(box)} box, in the ${PLANNING_SLOT_NAMES[layout.slots.indexOf(box)]}. ` +
          'Use the arrow keys to choose the box to swap with, then press Space or Enter. Escape cancels.',
      );
      return;
    }
    const target = picked.target;
    boxMoveRef.current = null;
    setBoxMove(null);
    if (target) swapBoxes(box, target, 'grip');
    else setLayoutNote(`Dropped in place. ${boxTitle(box)} box stays where it was.`);
  };

  // Set when Space/Enter toggled the move, so the button's own synthetic click (also detail 0)
  // does not toggle it a second time. Cleared on the next click or just after keyup.
  const gripKeyToggled = useRef(false);

  const onGripKeyDown = (box: PlanningQuadrant, event: KeyboardEvent<HTMLButtonElement>) => {
    const move = boxMoveRef.current;
    const picked = move?.via === 'keyboard' && move.box === box ? move : null;
    const key = event.key;
    if (key === ' ' || key === 'Enter') {
      event.preventDefault();
      // A held key auto-repeats: it must not drop the box it just picked up.
      if (event.repeat) return;
      gripKeyToggled.current = true;
      toggleKeyboardMove(box);
      return;
    }
    if (!picked) return;
    if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      endKeyboardMove(`Cancelled. ${boxTitle(box)} box stays where it was.`);
      return;
    }
    if (!isPlanningArrowKey(key)) return;
    event.preventDefault();
    const at = boxRect(picked.target ?? box);
    if (!at) return;
    const others = layout.slots
      .filter((q) => q !== (picked.target ?? box))
      .map((q) => ({ box: q, rect: boxRect(q) }))
      .filter((o): o is { box: PlanningQuadrant; rect: DOMRect } => o.rect !== null);
    const next = planningBoxInDirection(at, others, key);
    if (!next) return;
    const target = next === box ? null : next;
    const moved: BoxMove = { ...picked, target };
    boxMoveRef.current = moved;
    setBoxMove(moved);
    // The chosen box may be off screen (a tall board, a scrolled page): bring it into view.
    rootRef.current?.querySelector(`section[data-quadrant="${next}"]`)?.scrollIntoView?.({ block: 'nearest' });
    setLayoutNote(
      target
        ? `Over ${boxTitle(target)}, ${PLANNING_SLOT_NAMES[layout.slots.indexOf(target)]}. Space or Enter swaps.`
        : `Back over its own place. Space or Enter leaves it there.`,
    );
  };

  const onGripKeyUp = () => {
    if (gripKeyToggled.current) setTimeout(() => (gripKeyToggled.current = false), 0);
  };

  const onGripClick = (box: PlanningQuadrant, event: MouseEvent<HTMLButtonElement>) => {
    // A real pointer click (detail >= 1) does nothing here: the pointer drags the header.
    if (event.detail !== 0) return;
    if (gripKeyToggled.current) {
      gripKeyToggled.current = false;
      return;
    }
    toggleKeyboardMove(box);
  };

  // Leaving the grip (Tab, a click elsewhere) puts the box down where it was.
  const onGripBlur = (box: PlanningQuadrant) => {
    const move = boxMoveRef.current;
    if (move?.via === 'keyboard' && move.box === box) endKeyboardMove(`Cancelled. ${boxTitle(box)} box stays where it was.`);
  };

  // ---- Unsorted multi-select -------------------------------------------------
  const [selectedRaw, setSelectedRaw] = useState<Set<string>>(() => new Set());
  const lastSelected = useRef<string | null>(null);
  const unsortedIds = baseColumns.unsorted;
  const selected = useMemo(() => new Set([...selectedRaw].filter((id) => unsortedIds.includes(id))), [selectedRaw, unsortedIds]);
  useEffect(() => {
    if (selected.size !== selectedRaw.size) setSelectedRaw(selected);
  }, [selected, selectedRaw]);

  const onSelect = useCallback(
    (id: string, range: boolean) => {
      setSelectedRaw((prev) => {
        const next = new Set([...prev].filter((x) => unsortedIds.includes(x)));
        const anchor = lastSelected.current;
        if (range && anchor && unsortedIds.includes(anchor)) {
          const a = unsortedIds.indexOf(anchor);
          const b = unsortedIds.indexOf(id);
          const [from, to] = a < b ? [a, b] : [b, a];
          const turnOn = !prev.has(id);
          for (const x of unsortedIds.slice(from, to + 1)) {
            if (turnOn) next.add(x);
            else next.delete(x);
          }
        } else if (next.has(id)) next.delete(id);
        else next.add(id);
        lastSelected.current = id;
        return next;
      });
    },
    [unsortedIds],
  );
  const allUnsortedSelected = unsortedIds.length > 0 && selected.size === unsortedIds.length;

  // A move on a selected card moves the whole selection.
  const boardHandlers = useMemo<PlanningCardHandlers>(
    () => ({
      ...handlers,
      onMove: (id, quadrant) => {
        if (selected.has(id) && selected.size > 1) {
          onMoveMany(unsortedIds.filter((x) => selected.has(x)), quadrant);
          setSelectedRaw(new Set());
        } else {
          handlers.onMove(id, quadrant);
        }
      },
    }),
    [handlers, onMoveMany, selected, unsortedIds],
  );

  // ---- Drag and drop --------------------------------------------------------
  const sensors = useSensors(
    // Pointer listeners sit on the whole card, so the distance is what keeps a click a click.
    useSensor(PlanningPointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(PlanningTouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    // Keyboard drag starts only from the grip (its activator node), so Space and Enter on the
    // card itself stay the card's own shortcuts.
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /**
   * Pointer first (what the user is actually over), then rectangle overlap.
   * When the hit is a quadrant that has cards, snap to the closest card in it,
   * so the drop line lands between cards rather than at the end.
   */
  const collisionDetection = useCallback<CollisionDetection>((args) => {
    if (planningBoxOfActive(args.active)) {
      // A box drag: only whole boxes are targets, and only the one under the pointer.
      const boxes = args.droppableContainers.filter((c) => quadrantOfContainerId(c.id) !== null);
      const hit = getFirstCollision(pointerWithin({ ...args, droppableContainers: boxes }), 'id');
      return hit == null ? [] : [{ id: hit }];
    }
    const pointer = pointerWithin(args);
    const hits = pointer.length > 0 ? pointer : rectIntersection(args);
    let overId = getFirstCollision(hits, 'id');
    if (overId == null) return [];
    const container = quadrantOfContainerId(overId);
    if (container) {
      const ids = columnsRef.current[container];
      if (ids.length > 0) {
        const inside = closestCenter({
          ...args,
          droppableContainers: args.droppableContainers.filter((c) => ids.includes(String(c.id))),
        });
        overId = getFirstCollision(inside, 'id') ?? overId;
      }
    }
    return [{ id: overId }];
  }, []);

  const boxTarget = (box: PlanningQuadrant, overId: UniqueIdentifier | undefined) => {
    const q = overId == null ? null : quadrantOfContainerId(overId);
    return q && q !== box ? q : null;
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    const box = planningBoxOfActive(active);
    setLastDragKind(box ? 'box' : 'card');
    if (box) {
      setBoxMove({ box, target: null, via: 'pointer' });
      return;
    }
    setActiveId(String(active.id));
    setDragColumns(baseColumns);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const box = planningBoxOfActive(active);
    if (box) {
      setBoxMove({ box, target: boxTarget(box, over?.id), via: 'pointer' });
      return;
    }
    if (!over) return;
    setDragColumns((prev) => {
      const cols = prev ?? baseColumns;
      const from = findQuadrant(cols, active.id);
      const to = findQuadrant(cols, over.id);
      if (!from || !to || from === to) return prev;
      const id = String(active.id);
      const target = cols[to];
      const overIndex = target.indexOf(String(over.id));
      const translated = active.rect.current.translated;
      const below = overIndex >= 0 && translated ? translated.top > over.rect.top + over.rect.height / 2 : false;
      const insertAt = overIndex >= 0 ? overIndex + (below ? 1 : 0) : target.length;
      return {
        ...cols,
        [from]: cols[from].filter((x) => x !== id),
        [to]: [...target.slice(0, insertAt), id, ...target.slice(insertAt)],
      };
    });
  };

  const resetDrag = () => {
    setActiveId(null);
    setDragColumns(null);
    if (boxMoveRef.current?.via === 'pointer') setBoxMove(null);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const box = planningBoxOfActive(active);
    if (box) {
      setBoxMove(null);
      const target = boxTarget(box, over?.id);
      if (target) swapBoxes(box, target, null);
      return;
    }
    const cols = columnsRef.current;
    const id = String(active.id);
    const to = over ? findQuadrant(cols, over.id) : null;
    resetDrag();
    if (!over || !to || !itemById.has(id)) return;
    let list = cols[to];
    const from = list.indexOf(id);
    const overIndex = list.indexOf(String(over.id));
    if (from >= 0 && overIndex >= 0 && from !== overIndex) list = arrayMove(list, from, overIndex);
    const index = list.indexOf(id);
    if (index < 0) return;
    onPlace(id, to, index);
  };

  const overQuadrant = useMemo(
    () => (activeId ? findQuadrant(columns, activeId) : null),
    [activeId, columns],
  );
  const activeItem = activeId ? itemById.get(activeId) ?? null : null;
  // The overlay copy keeps the look of the card where the drag began: following the live
  // preview would swap its done box and select box each time it crosses Unsorted.
  const activeOrigin = useMemo(
    () => (activeId ? findQuadrant(baseColumns, activeId) : null),
    [activeId, baseColumns],
  );

  const itemsFor = (q: PlanningQuadrant) =>
    columns[q].map((id) => itemById.get(id)).filter((x): x is TodoItem => x !== undefined);

  const quadrantTitle = (q: PlanningQuadrant) => PLANNING_MOVE_TARGETS.find((t) => t.id === q)?.title ?? q;

  const unsortedToolbar =
    unsortedIds.length > 0 ? (
      <div className="planning-unsorted__toolbar" role="toolbar" aria-label="Unsorted selection">
        <label className="planning-unsorted__select-all small">
          <input
            type="checkbox"
            checked={allUnsortedSelected}
            ref={(el) => {
              if (el) el.indeterminate = selected.size > 0 && !allUnsortedSelected;
            }}
            onChange={() => setSelectedRaw(allUnsortedSelected ? new Set() : new Set(unsortedIds))}
          />
          <span>{selected.size > 0 ? `${selected.size} selected` : 'Select all'}</span>
        </label>
        {selected.size > 0 ? (
          <div className="planning-unsorted__bulk">
            {PLANNING_QUADRANT_META.map((m, i) => (
              <button
                key={m.id}
                type="button"
                className="planning-unsorted__bulk-btn"
                title={`Move selected to ${m.title} (key ${i + 1})`}
                onClick={() => {
                  onMoveMany(unsortedIds.filter((x) => selected.has(x)), m.id);
                  setSelectedRaw(new Set());
                }}
              >
                {m.title}
              </button>
            ))}
            <button
              type="button"
              className="planning-unsorted__bulk-btn planning-unsorted__bulk-btn--danger"
              onClick={() => {
                onRemoveMany(unsortedIds.filter((x) => selected.has(x)));
                setSelectedRaw(new Set());
              }}
            >
              Remove
            </button>
          </div>
        ) : null}
      </div>
    ) : null;

  const renderBox = (box: PlanningQuadrant, slot: number) => {
    const meta = box === 'unsorted' ? PLANNING_UNSORTED_META : PLANNING_QUADRANT_META.find((m) => m.id === box);
    if (!meta) return null;
    const fixedRow = slot < PLANNING_SIDE_SLOT && layout.rows[slot < 2 ? 0 : 1] !== null;
    const placement =
      slot === PLANNING_SIDE_SLOT
        ? 'planning-matrix__side'
        : `planning-matrix__slot planning-matrix__slot--${slot}${fixedRow ? ' planning-matrix__slot--fixed' : ''}`;
    const targets = layout.slots
      .map((other, otherSlot) => ({ box: other, title: boxTitle(other), slot: otherSlot }))
      .filter((t) => t.box !== box);
    const shared = {
      quadrant: box,
      title: meta.title,
      hint: meta.hint,
      items: itemsFor(box),
      groupById,
      focusIds,
      handlers: boardHandlers,
      dropActive: activeId !== null && overQuadrant === box,
      className: placement,
      headerActions: <PlanningBoxMoveMenu title={meta.title} targets={targets} onSwap={(other) => swapBoxes(box, other, 'menu')} />,
      rearrange: {
        lifted: boxMove?.box === box,
        swapTarget: boxMove !== null && boxMove.target === box,
        grip: (
          <button
            type="button"
            className="planning-quadrant__grip"
            aria-label={planningBoxGripLabel(meta.title)}
            aria-describedby={BOX_DRAG_HELP_ID}
            aria-pressed={boxMove?.via === 'keyboard' && boxMove.box === box}
            title="Drag the header onto another box to swap places (keyboard: Space, arrows, Space)"
            data-drag-handle=""
            onKeyDown={(e) => onGripKeyDown(box, e)}
            onKeyUp={onGripKeyUp}
            onClick={(e) => onGripClick(box, e)}
            onBlur={() => onGripBlur(box)}
          >
            <IcGrip size={14} />
          </button>
        ),
      },
    };
    if (box === 'unsorted') {
      return <PlanningQuadrantCell key={box} {...shared} selectable selectedIds={selected} onSelect={onSelect} toolbar={unsortedToolbar} />;
    }
    return (
      <PlanningQuadrantCell
        key={box}
        {...shared}
        delegates={delegates}
        collapsible={box === 'eliminate'}
        collapsed={box === 'eliminate' && eliminateCollapsed && activeId === null}
        onToggleCollapsed={box === 'eliminate' ? toggleEliminate : undefined}
        onClear={() => onRemoveMany(baseColumns[box])}
      />
    );
  };
  const sideBox = renderBox(layout.slots[PLANNING_SIDE_SLOT], PLANNING_SIDE_SLOT);
  const sideSplitter = <PlanningSplitter orientation="vertical" className="planning-splitter--side" {...splitters.side} />;

  return (
    <div className="planning-matrix" ref={rootRef}>
      <p className="sr-only planning-matrix__layout-note" aria-live="polite" role="status">
        {layoutNote}
      </p>
      <p className="sr-only" id={BOX_DRAG_HELP_ID}>
        Drag a box by its header onto another box to swap their places. With the keyboard, press Space or Enter on
        this grip to pick the box up, the arrow keys to choose the box to swap with, Space or Enter to swap, and
        Escape to cancel.
      </p>
      <div className="planning-matrix__head">
        <h2 className="planning-matrix__title">Eisenhower matrix</h2>
        <p className="planning-matrix__lead muted small">
          {hubItems.length}/{PLANNING_HUB_MAX_ITEMS} in hub · drag a card to sort or move · drag a box header to swap boxes · keys 1–4 on a card ·
          today focus up to {PLANNING_FOCUS_MAX}
        </p>
        {!onClassifyWithAi && aiNeedsSetup ? (
          <Link to={`${PATH_SETTINGS}#ai`} className="btn btn--ghost planning-matrix__ai" title="Connect an AI provider to sort tasks with AI">
            <IcSparkles size={16} /> Set up AI
          </Link>
        ) : null}
        <PlanningLayoutMenu
          side={layout.side}
          isDefault={isDefaultPlanningBoardLayout(layout)}
          onSide={(side) => {
            applyLayout({ type: 'setSide', side });
            setLayoutNote(`Side column moved to the ${side === 'start' ? 'left' : 'right'}.`);
          }}
          onReset={() => {
            applyLayout({ type: 'reset' });
            setLayoutNote('Board layout reset to the default.');
          }}
        />
        {onClassifyWithAi ? (
          <button
            type="button"
            className="btn btn--ghost planning-matrix__ai"
            onClick={onClassifyWithAi}
            disabled={byQuadrant.unsorted.length === 0}
            title={
              hubItems.length === 0
                ? 'Add tasks to the hub first, then AI can sort them'
                : byQuadrant.unsorted.length === 0
                  ? 'Every task is already sorted'
                  : 'Let AI suggest importance and urgency for the unsorted tasks'
            }
          >
            <IcSparkles size={16} /> Classify with AI
          </button>
        ) : null}
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={resetDrag}
        accessibility={{
          announcements: {
            onDragStart: ({ active }) => {
              const box = planningBoxOfActive(active);
              if (box) return `Picked up ${boxTitle(box)} box.`;
              return `Picked up ${itemById.get(String(active.id))?.title ?? 'task'}.`;
            },
            onDragOver: ({ active, over }) => {
              const box = planningBoxOfActive(active);
              if (box) {
                const target = boxTarget(box, over?.id);
                return target ? `Over ${boxTitle(target)}. Drop to swap.` : 'Not over another box.';
              }
              return over
                ? `Over ${quadrantTitle(findQuadrant(columnsRef.current, over.id) ?? 'unsorted')}.`
                : 'Not over a quadrant.';
            },
            onDragEnd: ({ active, over }) => {
              const box = planningBoxOfActive(active);
              // A swap is announced by the board's own layout note, the same as from the menu.
              if (box) return boxTarget(box, over?.id) ? undefined : `${boxTitle(box)} box stays where it was.`;
              return over
                ? `Dropped in ${quadrantTitle(findQuadrant(columnsRef.current, over.id) ?? 'unsorted')}.`
                : 'Drop cancelled.';
            },
            onDragCancel: ({ active }) =>
              planningBoxOfActive(active) ? 'Box move cancelled. Nothing moved.' : 'Drag cancelled. Nothing moved.',
          },
        }}
      >
        <div className="planning-matrix__layout" style={layoutStyle(layout)}>
          {layout.side === 'start' ? sideBox : null}
          {layout.side === 'start' ? sideSplitter : null}
          <div className="planning-matrix__grid" style={gridStyle(layout)}>
            {renderBox(layout.slots[0], 0)}
            <PlanningSplitter orientation="vertical" className="planning-splitter--col" {...splitters.col} />
            {renderBox(layout.slots[1], 1)}
            <PlanningSplitter orientation="horizontal" className="planning-splitter--row0" {...splitters.row0} />
            {renderBox(layout.slots[2], 2)}
            {renderBox(layout.slots[3], 3)}
            <PlanningSplitter orientation="horizontal" className="planning-splitter--row1" {...splitters.row1} />
          </div>
          {layout.side === 'end' ? sideSplitter : null}
          {layout.side === 'end' ? sideBox : null}
        </div>
        <DragOverlay dropAnimation={lastDragKind === 'box' ? null : { duration: 160, easing: 'ease-out' }}>
          {boxMove?.via === 'pointer' ? (
            // Header-sized chip, not the whole box: a tall box (Unsorted) would hide the target's outline.
            <div className={`planning-box-ghost planning-quadrant--${boxMove.box}`} aria-hidden="true">
              <IcGrip size={14} />
              <span className="planning-box-ghost__title">{boxTitle(boxMove.box)}</span>
              <span className="planning-box-ghost__hint">
                {boxMove.target ? `Swap with ${boxTitle(boxMove.target)}` : 'Drop on another box'}
              </span>
            </div>
          ) : activeItem ? (
            <PlanningTaskCard
              item={activeItem}
              groupName={groupById.get(activeItem.groupId)?.name ?? 'List'}
              focused={focusIds.has(activeItem.id)}
              currentQuadrant={activeOrigin ?? 'unsorted'}
              handlers={boardHandlers}
              overlay
            />
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
