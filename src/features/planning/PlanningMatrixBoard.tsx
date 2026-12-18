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
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { IcSparkles } from '../../components/icons';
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
  PLANNING_SPLITTER_SIZE,
  isDefaultPlanningBoardLayout,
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
import { usePlanningBoardLayout } from './usePlanningBoardLayout';
import { usePlanningBoardResize } from './usePlanningBoardResize';

type Columns = Record<PlanningQuadrant, string[]>;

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

const SPLIT = `${PLANNING_SPLITTER_SIZE}px`;

/**
 * Track sizes as CSS custom properties: the stylesheet uses them only on wide windows,
 * so the stacked layout below 1100px ignores custom sizes without forgetting them.
 */
function layoutStyle(layout: PlanningBoardLayout): CSSProperties {
  const side = layout.sideWidth === null ? 'minmax(260px, 320px)' : `minmax(240px, ${layout.sideWidth}px)`;
  const main = 'minmax(0, 1fr)';
  return {
    '--plan-layout-cols': layout.side === 'end' ? `${main} ${SPLIT} ${side}` : `${side} ${SPLIT} ${main}`,
  } as CSSProperties;
}

function gridStyle(layout: PlanningBoardLayout): CSSProperties {
  // Integer fr weights (summing to 1000) so rounding never leaves part of the width unused.
  const left = Math.round(layout.colSplit * 1000);
  const row = (h: number | null) => (h === null ? 'auto' : `${h}px`);
  return {
    '--plan-grid-cols': `minmax(0, ${left}fr) ${SPLIT} minmax(0, ${1000 - left}fr)`,
    '--plan-grid-rows': `${row(layout.rows[0])} ${SPLIT} ${row(layout.rows[1])} ${SPLIT}`,
  } as CSSProperties;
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
  const focusAfterMove = useRef<PlanningQuadrant | null>(null);

  const swapBoxes = (a: PlanningQuadrant, b: PlanningQuadrant) => {
    const i = layout.slots.indexOf(a);
    const j = layout.slots.indexOf(b);
    applyLayout({ type: 'swap', a, b });
    focusAfterMove.current = a;
    setLayoutNote(`${boxTitle(a)} moved to ${PLANNING_SLOT_NAMES[j]}. ${boxTitle(b)} moved to ${PLANNING_SLOT_NAMES[i]}.`);
  };

  // A swap remounts the moved box (grid cell and side column are different parents):
  // put focus back on its layout button so keyboard users keep their place.
  useEffect(() => {
    const box = focusAfterMove.current;
    if (!box) return;
    focusAfterMove.current = null;
    const label = planningBoxMoveLabel(boxTitle(box));
    const buttons = rootRef.current?.querySelectorAll<HTMLElement>('button[aria-label]') ?? [];
    [...buttons].find((el) => el.getAttribute('aria-label') === label)?.focus();
  }, [layout, boxTitle]);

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

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id));
    setDragColumns(baseColumns);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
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
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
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
      headerActions: <PlanningBoxMoveMenu title={meta.title} targets={targets} onSwap={(other) => swapBoxes(box, other)} />,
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
      <div className="planning-matrix__head">
        <h2 className="planning-matrix__title">Eisenhower matrix</h2>
        <p className="planning-matrix__lead muted small">
          {hubItems.length}/{PLANNING_HUB_MAX_ITEMS} in hub · drag a card to sort or move · keys 1–4 on a card ·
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
            onDragStart: ({ active }) => `Picked up ${itemById.get(String(active.id))?.title ?? 'task'}.`,
            onDragOver: ({ over }) =>
              over ? `Over ${quadrantTitle(findQuadrant(columnsRef.current, over.id) ?? 'unsorted')}.` : 'Not over a quadrant.',
            onDragEnd: ({ over }) =>
              over ? `Dropped in ${quadrantTitle(findQuadrant(columnsRef.current, over.id) ?? 'unsorted')}.` : 'Drop cancelled.',
            onDragCancel: () => 'Drag cancelled. Nothing moved.',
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
        <DragOverlay dropAnimation={{ duration: 160, easing: 'ease-out' }}>
          {activeItem ? (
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
