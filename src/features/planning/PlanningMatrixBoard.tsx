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
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { IcGrip, IcHelpCircle, IcSparkles } from '../../components/icons';
import type { DelegateOption } from '../../lib/ai/delegates';
import { PATH_SETTINGS } from '../../lib/routes';
import { PlanningPointerSensor, PlanningTouchSensor } from './planningDragSensors';
import type { TodoGroup, TodoItem } from '../../model';
import {
  PLANNING_FOCUS_MAX,
  PLANNING_QUADRANT_META,
  PLANNING_UNSORTED_META,
  groupPlanningItemsByQuadrant,
  type PlanningQuadrant,
} from '../../lib/planningMatrix';
import {
  PLANNING_GRID_COLS,
  PLANNING_GRID_GAP,
  PLANNING_LAYOUT_PRESETS,
  PLANNING_ROW_UNIT,
  defaultPlanningBoardLayout,
  isDefaultPlanningBoardLayout,
  movePlanningBox,
  planningBoxOrder,
  planningGridPlacement,
  planningKeyboardStep,
  planningPresetLayout,
  planningPresetOf,
  planningViewBoxes,
  resizePlanningBox,
  samePlanningBoxes,
  type PlanningBoardLayout,
  type PlanningBoxRect,
  type PlanningBoxes,
} from '../../lib/planningBoardLayout';
import {
  PLANNING_CONTAINER_PREFIX,
  PLANNING_MOVE_TARGETS,
  PlanningQuadrantCell,
  PlanningTaskCard,
  planningBoxId,
  type PlanningCardHandlers,
} from './PlanningMatrix';
import { PlanningLayoutMenu } from './PlanningBoardLayoutMenus';
import { PlanningHowToDialog } from './PlanningHowToDialog';
import { t, tn } from '../../lib/i18n';
import {
  isPlanningArrowKey,
  planningBoxDragOf,
  planningBoxGripLabel,
  planningStepOfKey,
  planningTravelLimits,
  type PlanningResizeEdge,
  type PlanningTravelLimits,
} from './planningBoxMove';
import { usePlanningBoardLayout } from './usePlanningBoardLayout';

type Columns = Record<PlanningQuadrant, string[]>;

/**
 * A box being moved or resized. `start` is the layout when it began (Escape goes back to it),
 * `preview` what the board shows now and stores on drop. Pointer: the header (move) or a
 * resize handle. Keyboard: the grip, where `target` is the place and size asked for.
 */
type BoxOp = {
  box: PlanningQuadrant;
  via: 'pointer' | 'keyboard';
  kind: 'move' | 'resize';
  edge: PlanningResizeEdge | null;
  start: PlanningBoardLayout;
  preview: PlanningBoardLayout;
  /** Pointer move: where the box was drawn when picked up (it follows the pointer from there). */
  origin: PlanningBoxRect;
  target: PlanningBoxRect;
  /** Pointer move: how far sideways the box may be drawn, measured once at pick-up. */
  travelX?: PlanningTravelLimits | null;
};

/**
 * Auto-scroll while a box is moved or resized: up and down only (a tall board needs it).
 * Boxes never leave the grid sideways, so there is nothing to scroll to there. The y value is
 * dnd-kit's default.
 */
const BOX_AUTO_SCROLL = { threshold: { x: 0, y: 0.2 } };

const BOX_DRAG_HELP_ID = 'planning-box-drag-help';

const QUADRANTS: PlanningQuadrant[] = ['do', 'schedule', 'delegate', 'eliminate', 'unsorted'];

/** At or below this window width the boxes are stacked and saved sizes are not used (kept). */
export const PLANNING_NARROW_QUERY = '(max-width: 1100px)';
/** Column pitch when the grid cannot be measured (no layout): 12 columns of 100px. */
const FALLBACK_COL_PITCH = 100;

/** localStorage key: whether the Eliminate quadrant is folded. UI-only, never synced. */
export const PLANNING_ELIMINATE_COLLAPSED_KEY = 'cadence.planning.eliminateCollapsed';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(PLANNING_ELIMINATE_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function matchesNarrow(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(PLANNING_NARROW_QUERY).matches;
}

/** Narrow windows stack the boxes; no matchMedia (tests, very old engines) means wide. */
function useNarrowBoard(): boolean {
  const [narrow, setNarrow] = useState(matchesNarrow);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(PLANNING_NARROW_QUERY);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);
  return narrow;
}

/**
 * Grid placement as custom properties: the stylesheet uses them only on wide windows, so the
 * stacked layout of narrow windows ignores saved sizes without forgetting them.
 */
function placementStyle(rect: PlanningBoxRect): CSSProperties {
  const { column, row } = planningGridPlacement(rect);
  return { '--plan-col': column, '--plan-row': row } as CSSProperties;
}

const describeRect = (r: PlanningBoxRect) =>
  t('column {column}, row {row}, {w} columns wide, {h} rows tall', { column: r.x + 1, row: r.y + 1, w: r.w, h: r.h });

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
  /**
   * Shown under the board header and above the boxes (the page's Today focus panel), with a
   * divider under it, so the page reads: header and actions, focus, then the boxes.
   */
  focusPanel?: ReactNode;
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
  focusPanel,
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
  // A folded Eliminate stays folded while a card is dragged: its header takes the card, and
  // unfolding it would re-flow the board and move the boxes under it mid-drag.
  const eliminateFolded = eliminateCollapsed;

  // ---- Box layout (places and sizes; a device-only UI preference) -----------
  const rootRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const narrow = useNarrowBoard();
  const { layout, commit } = usePlanningBoardLayout(userId);
  const boxTitle = useCallback(
    (q: PlanningQuadrant) =>
      q === 'unsorted' ? PLANNING_UNSORTED_META.title : PLANNING_QUADRANT_META.find((m) => m.id === q)?.title ?? q,
    [],
  );
  const [layoutNote, setLayoutNote] = useState('');
  const [howToOpen, setHowToOpen] = useState(false);
  /** aria-label of the control to focus once a change has been drawn (boxes may reorder). */
  const focusAfterMove = useRef<string | null>(null);

  useEffect(() => {
    const label = focusAfterMove.current;
    if (!label) return;
    focusAfterMove.current = null;
    const buttons = rootRef.current?.querySelectorAll<HTMLElement>('button[aria-label]') ?? [];
    [...buttons].find((el) => el.getAttribute('aria-label') === label)?.focus();
  }, [layout]);

  const [boxOp, setBoxOpState] = useState<BoxOp | null>(null);
  const boxOpRef = useRef<BoxOp | null>(null);
  const setBoxOp = (op: BoxOp | null) => {
    boxOpRef.current = op;
    setBoxOpState(op);
  };
  const folded = useMemo<PlanningQuadrant[]>(() => (eliminateFolded ? ['eliminate'] : []), [eliminateFolded]);
  const viewOf = (boxes: PlanningBoxes) => planningViewBoxes(boxes, folded);

  // Stacked boxes cannot be moved or resized: a narrow window ends whatever was going on.
  useEffect(() => {
    const op = boxOpRef.current;
    if (narrow && op) {
      boxOpRef.current = null;
      setBoxOpState(null);
      setLayoutNote(t('Cancelled. {box} box stays where it was: the window is too narrow to arrange boxes.', { box: boxTitle(op.box) }));
    }
  }, [narrow, boxTitle]);

  /** A box as the keyboard notes say it: where it is drawn (a folded box is header-high). */
  const describeBox = (boxes: PlanningBoxes, box: PlanningQuadrant) => {
    const r = viewOf(boxes)[box];
    return folded.includes(box)
      ? t('column {column}, row {row}, {w} columns wide, folded', { column: r.x + 1, row: r.y + 1, w: r.w })
      : describeRect(r);
  };

  /** Stores `next` (if it differs) and says what happened. */
  const commitLayout = (next: PlanningBoardLayout, note: string, unchanged: string) => {
    setLayoutNote(commit(next) ? note : unchanged);
  };

  // ---- Keyboard: the grip picks the box up; arrows move, Shift+arrows resize --
  const sectionOf = (q: PlanningQuadrant) => rootRef.current?.querySelector<HTMLElement>(`section[data-quadrant="${q}"]`) ?? null;

  const cancelKeyboard = (box: PlanningQuadrant) => {
    setBoxOp(null);
    setLayoutNote(t('Cancelled. {box} box stays where it was.', { box: boxTitle(box) }));
  };

  // Picks the box up, or puts it down. Space/Enter on the grip, and a click with detail 0
  // (screen readers in browse mode send a click, not keys).
  const toggleKeyboardMove = (box: PlanningQuadrant) => {
    const op = boxOpRef.current;
    if (op && op.via === 'keyboard' && op.box === box) {
      setBoxOp(null);
      if (commit(op.preview)) {
        // The new reading order can move the box in the DOM: focus goes back to its grip.
        focusAfterMove.current = planningBoxGripLabel(boxTitle(box));
        setLayoutNote(t('{box} box placed: {place}.', { box: boxTitle(box), place: describeBox(op.preview.boxes, box) }));
      } else {
        setLayoutNote(t('Dropped in place. {box} box stays where it was.', { box: boxTitle(box) }));
      }
      return;
    }
    if (op) return;
    const rect = layout.boxes[box];
    setBoxOp({ box, via: 'keyboard', kind: 'move', edge: null, start: layout, preview: layout, origin: rect, target: rect });
    setLayoutNote(
      t(
        'Picked up {box} box: {place}. Arrow keys move it, Shift and the arrow keys resize it, Space or Enter puts it down, Escape cancels.',
        { box: boxTitle(box), place: describeBox(layout.boxes, box) },
      ),
    );
  };

  // Set when Space/Enter toggled the move, so the button's own synthetic click (also detail 0)
  // does not toggle it a second time. Cleared on the next click or just after keyup.
  const gripKeyToggled = useRef(false);

  const onGripKeyDown = (box: PlanningQuadrant, event: KeyboardEvent<HTMLButtonElement>) => {
    const op = boxOpRef.current;
    const picked = op?.via === 'keyboard' && op.box === box ? op : null;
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
      cancelKeyboard(box);
      return;
    }
    if (!isPlanningArrowKey(key)) return;
    event.preventDefault();
    const resize = event.shiftKey;
    if (resize && folded.includes(box) && (key === 'ArrowUp' || key === 'ArrowDown')) {
      setLayoutNote(t('{box} box is folded: expand it to change its height.', { box: boxTitle(box) }));
      return;
    }
    const step = planningKeyboardStep(picked.start, picked.preview, box, picked.target, planningStepOfKey(key), resize, folded);
    if (!step) {
      const name = boxTitle(box);
      const limitNote =
        key === 'ArrowLeft'
          ? t('{box} box cannot get any narrower.', { box: name })
          : key === 'ArrowRight'
            ? t('{box} box cannot get any wider.', { box: name })
            : key === 'ArrowUp'
              ? t('{box} box cannot get any shorter.', { box: name })
              : t('{box} box cannot get any taller.', { box: name });
      setLayoutNote(resize ? limitNote : t('{box} box cannot move further that way.', { box: name }));
      return;
    }
    setBoxOp({ ...picked, target: step.target, preview: step.layout });
    setLayoutNote(`${boxTitle(box)}: ${describeBox(step.layout.boxes, box)}.`);
  };

  // The picked-up box may move off screen (a tall board, a scrolled page): keep it in view.
  const keyboardPreview = boxOp?.via === 'keyboard' ? boxOp.preview : null;
  const keyboardBox = boxOp?.via === 'keyboard' ? boxOp.box : null;
  useEffect(() => {
    if (keyboardPreview && keyboardBox) sectionOf(keyboardBox)?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyboardPreview, keyboardBox]);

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

  // Leaving the grip (Tab, a click elsewhere) puts the box back where it was.
  const onGripBlur = (box: PlanningQuadrant) => {
    const op = boxOpRef.current;
    if (op?.via === 'keyboard' && op.box === box) cancelKeyboard(box);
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
    // Moving or resizing a box hits nothing: the board turns the pointer's travel into cells.
    if (planningBoxDragOf(args.active)) return [];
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

  // ---- Pointer: header moves a box, handles resize it -------------------------
  const colPitch = useRef(FALLBACK_COL_PITCH);

  const startPointerOp = (box: PlanningQuadrant, kind: 'move' | 'resize', edge: PlanningResizeEdge | null) => {
    const grid = gridRef.current?.getBoundingClientRect();
    const width = grid?.width ?? 0;
    colPitch.current = width > 0 ? (width + PLANNING_GRID_GAP) / PLANNING_GRID_COLS : FALLBACK_COL_PITCH;
    const origin = viewOf(layout.boxes)[box];
    const travelX =
      kind === 'move' ? planningTravelLimits(grid, document.getElementById(planningBoxId(box))?.getBoundingClientRect()) : null;
    setBoxOp({ box, via: 'pointer', kind, edge, start: layout, preview: layout, origin, target: layout.boxes[box], travelX });
  };

  /** The layout a pointer at `delta` px from where it was pressed asks for. */
  const pointerPreview = (op: BoxOp, delta: { x: number; y: number }): PlanningBoardLayout => {
    const dx = Math.round(delta.x / colPitch.current);
    const dy = Math.round(delta.y / PLANNING_ROW_UNIT);
    if (op.kind === 'move') return movePlanningBox(op.start, op.box, op.origin.x + dx, op.origin.y + dy);
    const r = op.start.boxes[op.box];
    return resizePlanningBox(op.start, op.box, r.w + (op.edge === 's' ? 0 : dx), r.h + (op.edge === 'e' ? 0 : dy));
  };

  const onDragMove = ({ delta }: DragMoveEvent) => {
    const op = boxOpRef.current;
    if (!op || op.via !== 'pointer') return;
    const next = pointerPreview(op, delta);
    // A new state only when the snapped cell changes, not on every pixel.
    if (!samePlanningBoxes(next.boxes, op.preview.boxes)) setBoxOp({ ...op, preview: next });
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    const boxDrag = planningBoxDragOf(active);
    if (boxDrag) {
      if (boxOpRef.current) return;
      startPointerOp(boxDrag.box, boxDrag.type === 'box' ? 'move' : 'resize', boxDrag.type === 'resize' ? boxDrag.edge : null);
      return;
    }
    setActiveId(String(active.id));
    setDragColumns(baseColumns);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (planningBoxDragOf(active)) return;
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

  const onDragCancel = ({ active }: { active: DragStartEvent['active'] }) => {
    const op = boxOpRef.current;
    if (planningBoxDragOf(active) && op?.via === 'pointer') {
      setBoxOp(null);
      setLayoutNote(t('Cancelled. {box} box stays as it was.', { box: boxTitle(op.box) }));
      return;
    }
    resetDrag();
  };

  const onDragEnd = ({ active, over, delta }: DragEndEvent) => {
    if (planningBoxDragOf(active)) {
      const op = boxOpRef.current;
      if (!op || op.via !== 'pointer') return;
      setBoxOp(null);
      // The release point counts even if its last move was not rendered yet.
      const next = pointerPreview(op, delta);
      const r = next.boxes[op.box];
      commitLayout(
        next,
        op.kind === 'move'
          ? t('{box} box moved: {place}.', { box: boxTitle(op.box), place: describeRect(r) })
          : t('{box} box resized: {place}.', { box: boxTitle(op.box), place: describeRect(r) }),
        t('{box} box stays as it was.', { box: boxTitle(op.box) }),
      );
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

  const quadrantTitle = (q: PlanningQuadrant) => PLANNING_MOVE_TARGETS.find((target) => target.id === q)?.title ?? q;

  const unsortedToolbar =
    unsortedIds.length > 0 ? (
      <div className="planning-unsorted__toolbar" role="toolbar" aria-label={t('Unsorted selection')}>
        <label className="planning-unsorted__select-all small">
          <input
            type="checkbox"
            checked={allUnsortedSelected}
            ref={(el) => {
              if (el) el.indeterminate = selected.size > 0 && !allUnsortedSelected;
            }}
            onChange={() => setSelectedRaw(allUnsortedSelected ? new Set() : new Set(unsortedIds))}
          />
          <span>{selected.size > 0 ? t('{n} selected', { n: selected.size }) : t('Select all')}</span>
        </label>
        {selected.size > 0 ? (
          <div className="planning-unsorted__bulk">
            {PLANNING_QUADRANT_META.map((m, i) => (
              <button
                key={m.id}
                type="button"
                className="planning-unsorted__bulk-btn"
                title={t('Move selected to {box} (key {key})', { box: m.title, key: i + 1 })}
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
              {t('Remove')}
            </button>
          </div>
        ) : null}
      </div>
    ) : null;

  // ---- Boxes on the grid ------------------------------------------------------
  const shownBoxes = viewOf((boxOp?.preview ?? layout).boxes);
  const pointerMove = boxOp?.via === 'pointer' && boxOp.kind === 'move' ? boxOp : null;
  // DOM (and so Tab and narrow stacking) order follows the stored layout, not a preview, so
  // nothing is re-parented while a box is moved: a moving node would lose focus.
  const domOrder = planningBoxOrder(layout.boxes);
  const rearrangeOn = !narrow;
  const currentPreset = planningPresetOf(layout);

  const renderBox = (box: PlanningQuadrant) => {
    const meta = box === 'unsorted' ? PLANNING_UNSORTED_META : PLANNING_QUADRANT_META.find((m) => m.id === box);
    if (!meta) return null;
    const active = boxOp?.box === box;
    // A box picked up by its header stays drawn where it started and follows the pointer.
    const rect = pointerMove && active ? pointerMove.origin : shownBoxes[box];
    const isFolded = box === 'eliminate' && eliminateFolded;
    const shared = {
      quadrant: box,
      title: meta.title,
      hint: meta.hint,
      items: itemsFor(box),
      groupById,
      focusIds,
      handlers: boardHandlers,
      dropActive: activeId !== null && overQuadrant === box,
      keepId: activeId,
      style: placementStyle(rect),
      rearrange: rearrangeOn
        ? {
            // Lifted: following the pointer. A keyboard pick-up shows the resizing outline only.
            lifted: active && boxOp?.via === 'pointer' && boxOp.kind === 'move',
            resizing: active && (boxOp?.kind === 'resize' || boxOp?.via === 'keyboard'),
            handles: !isFolded,
            travelX: active ? boxOp?.travelX ?? null : null,
            grip: (
              <button
                type="button"
                className="planning-quadrant__grip"
                aria-label={planningBoxGripLabel(meta.title)}
                aria-describedby={BOX_DRAG_HELP_ID}
                aria-pressed={boxOp?.via === 'keyboard' && active}
                title={t('Drag the header to move this box, its edges to resize it (keyboard: Space, arrows, Shift+arrows, Space)')}
                data-drag-handle=""
                onKeyDown={(e) => onGripKeyDown(box, e)}
                onKeyUp={onGripKeyUp}
                onClick={(e) => onGripClick(box, e)}
                onBlur={() => onGripBlur(box)}
              >
                <IcGrip size={14} />
              </button>
            ),
          }
        : undefined,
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
        collapsed={isFolded}
        onToggleCollapsed={box === 'eliminate' ? toggleEliminate : undefined}
        onClear={() => onRemoveMany(baseColumns[box])}
      />
    );
  };

  return (
    <div className="planning-matrix" ref={rootRef}>
      <p className="sr-only planning-matrix__layout-note" aria-live="polite" role="status">
        {layoutNote}
      </p>
      <p className="sr-only" id={BOX_DRAG_HELP_ID}>
        {t(
          'Drag a box by its header to move it anywhere on the board, and by its right edge, bottom edge or bottom right corner to resize it; the other boxes make room. With the keyboard, press Space or Enter on this button to pick the box up, the arrow keys to move it one cell, Shift and the arrow keys to resize it, Space or Enter to put it down, and Escape to cancel.',
        )}
      </p>
      <div className="planning-matrix__head">
        <h2 className="planning-matrix__title">{t('Eisenhower matrix')}</h2>
        <p className="planning-matrix__lead muted small">
          {tn(
            hubItems.length,
            '{n} task in Planning · drag a card to sort or move · drag a box by its header to move it, by its edge to resize it · keys 1–4 on a card · today focus up to {max}',
            '{n} tasks in Planning · drag a card to sort or move · drag a box by its header to move it, by its edge to resize it · keys 1–4 on a card · today focus up to {max}',
            { max: PLANNING_FOCUS_MAX },
          )}
        </p>
        <div className="planning-matrix__actions">
          {!onClassifyWithAi && aiNeedsSetup ? (
            <Link
              to={`${PATH_SETTINGS}#ai`}
              className="btn btn--ghost planning-matrix__action planning-matrix__ai"
              title={t('Connect an AI provider to sort tasks with AI')}
            >
              <IcSparkles size={16} /> {t('Set up AI')}
            </Link>
          ) : null}
          {/* Stacked (narrow) boxes keep only the saved layout's reading order (top to bottom, then left to
              right), not its columns or sizes, so a preset would not show the arrangement it names: the menu
              is hidden until the window is wide again. The saved layout itself is kept. */}
          {narrow ? null : (
            <PlanningLayoutMenu
              current={currentPreset}
              isDefault={isDefaultPlanningBoardLayout(layout)}
              onPreset={(preset) => {
                const title = PLANNING_LAYOUT_PRESETS.find((p) => p.id === preset)?.title ?? preset;
                commitLayout(
                  planningPresetLayout(preset),
                  t('Boxes arranged: {layout}.', { layout: title }),
                  t('The boxes are already arranged: {layout}.', { layout: title }),
                );
              }}
              onReset={() =>
                commitLayout(
                  defaultPlanningBoardLayout(),
                  t('Board layout reset to the default.'),
                  t('The board already has the default layout.'),
                )
              }
            />
          )}
          {onClassifyWithAi ? (
            <button
              type="button"
              className="btn btn--ghost planning-matrix__action planning-matrix__ai"
              onClick={onClassifyWithAi}
              disabled={byQuadrant.unsorted.length === 0}
              title={
                hubItems.length === 0
                  ? t('Add tasks to the hub first, then AI can sort them')
                  : byQuadrant.unsorted.length === 0
                    ? t('Every task is already sorted')
                    : t('Let AI suggest importance and urgency for the unsorted tasks')
              }
            >
              <IcSparkles size={16} /> {t('Classify with AI')}
            </button>
          ) : null}
          {/* Shown at every width: the guide is as useful when the boxes are stacked. */}
          <button
            type="button"
            className="btn btn--ghost planning-matrix__action planning-matrix__howto"
            onClick={() => setHowToOpen(true)}
            aria-haspopup="dialog"
            title={t('How the Eisenhower matrix and this page work')}
          >
            <IcHelpCircle size={16} /> {t('How to')}
          </button>
        </div>
      </div>
      {howToOpen ? <PlanningHowToDialog onClose={() => setHowToOpen(false)} /> : null}
      {focusPanel ? (
        <>
          {focusPanel}
          <hr className="planning-matrix__divider" aria-hidden="true" />
        </>
      ) : null}
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        autoScroll={boxOp?.via === 'pointer' ? BOX_AUTO_SCROLL : true}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        accessibility={{
          announcements: {
            onDragStart: ({ active }) => {
              const boxDrag = planningBoxDragOf(active);
              if (boxDrag) {
                return boxDrag.type === 'box'
                  ? t('Moving {box} box.', { box: boxTitle(boxDrag.box) })
                  : t('Resizing {box} box.', { box: boxTitle(boxDrag.box) });
              }
              return t('Picked up {title}.', { title: itemById.get(String(active.id))?.title ?? t('task') });
            },
            onDragOver: ({ active, over }) => {
              if (planningBoxDragOf(active)) return undefined;
              return over
                ? t('Over {box}.', { box: quadrantTitle(findQuadrant(columnsRef.current, over.id) ?? 'unsorted') })
                : t('Not over a quadrant.');
            },
            onDragEnd: ({ active, over }) => {
              // A box move or resize is announced by the board's own layout note.
              if (planningBoxDragOf(active)) return undefined;
              return over
                ? t('Dropped in {box}.', { box: quadrantTitle(findQuadrant(columnsRef.current, over.id) ?? 'unsorted') })
                : t('Drop cancelled.');
            },
            onDragCancel: ({ active }) =>
              planningBoxDragOf(active) ? t('Box change cancelled. Nothing moved.') : t('Drag cancelled. Nothing moved.'),
          },
        }}
      >
        <div className={`planning-dashboard${boxOp ? ' planning-dashboard--arranging' : ''}`} ref={gridRef}>
          {pointerMove ? (
            <div className="planning-dashboard__placeholder" style={placementStyle(shownBoxes[pointerMove.box])} aria-hidden="true" />
          ) : null}
          {domOrder.map(renderBox)}
        </div>
        <DragOverlay dropAnimation={{ duration: 160, easing: 'ease-out' }}>
          {activeItem ? (
            <PlanningTaskCard
              item={activeItem}
              groupName={groupById.get(activeItem.groupId)?.name ?? t('List')}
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
