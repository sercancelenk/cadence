import { useDraggable, useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { IcChevronDown, IcChevronRight, IcGrip } from '../../components/icons';
import { t } from '../../lib/i18n';
import type { TodoGroup, TodoItem, TodoStatus } from '../../model';
import { TODO_STATUS_OPTIONS } from '../../model';
import type { DelegateOption } from '../../lib/ai/delegates';
import {
  isPlanningTodoOverdue,
  PLANNING_QUADRANT_META,
  PLANNING_UNSORTED_META,
  type PlanningQuadrant,
} from '../../lib/planningMatrix';
import { PlanningTaskMeta } from './PlanningTaskMeta';
import { usePlanningTreeInfo } from './planningTree';
import { TodoProgressPill } from '../todos/TodoProgressPill';
import { registerTodoEditorBusy } from '../../lib/todoEditorBusy';
import {
  PLANNING_RESIZE_EDGES,
  clampPlanningTravel,
  planningBoxDragId,
  planningResizeDragId,
  type PlanningBoxDragData,
  type PlanningResizeEdge,
  type PlanningTravelLimits,
} from './planningBoxMove';

/** All move destinations, in display order, including back to Unsorted. */
export const PLANNING_MOVE_TARGETS: { id: PlanningQuadrant; title: string; key: string }[] = [
  ...PLANNING_QUADRANT_META.map((m, i) => ({ id: m.id, title: m.title, key: String(i + 1) })),
  { id: PLANNING_UNSORTED_META.id, title: PLANNING_UNSORTED_META.title, key: '0' },
];

/** Keyboard shortcut on a focused card: 1–4 for the quadrants, 0 for Unsorted. */
export function planningQuadrantForKey(key: string): PlanningQuadrant | null {
  return PLANNING_MOVE_TARGETS.find((target) => target.key === key)?.id ?? null;
}

export const PLANNING_CONTAINER_PREFIX = 'planning-quadrant:';
export const planningContainerId = (q: PlanningQuadrant) => `${PLANNING_CONTAINER_PREFIX}${q}`;

/** Closes a popup menu on an outside pointer press or Escape. */
function useDismiss(open: boolean, close: () => void, ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close, ref]);
}

export function CardMenu({
  label,
  title,
  ariaLabel,
  className,
  menuClassName,
  children,
}: {
  label: ReactNode;
  title: string;
  /** Accessible name when the visible label alone is too terse; must contain the visible text. */
  ariaLabel?: string;
  className: string;
  menuClassName: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [down, setDown] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const close = useRef(() => setOpen(false)).current;
  useDismiss(open, close, wrapRef);
  // Menus open upwards. Inside a box's card list (which scrolls, so it clips) the space above
  // the first cards can be too short: there the menu opens downwards, where the list can
  // scroll to it, instead of being cut off where nothing can reach it.
  useLayoutEffect(() => {
    if (!open) {
      setDown(false);
      return;
    }
    const wrap = wrapRef.current;
    const list = wrap?.closest('.planning-quadrant__list');
    const menu = wrap?.querySelector('[role="menu"]');
    if (!list || !menu) return;
    if (menu.getBoundingClientRect().top < list.getBoundingClientRect().top) setDown(true);
  }, [open]);
  return (
    <div className="planning-card__menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
      </button>
      {open ? (
        <div className={`${menuClassName}${down ? ' planning-card__menu--down' : ''}`} role="menu" aria-label={title}>
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}

export type PlanningCardHandlers = {
  onToggleFocus: (id: string) => void;
  onRemoveFromHub: (id: string) => void;
  onToggleComplete: (id: string) => void;
  onStatusChange: (id: string, status: TodoStatus) => void;
  /** Move to the end of another quadrant (menu, keyboard, bulk). */
  onMove: (id: string, quadrant: PlanningQuadrant) => void;
  onPreview: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelegate?: (id: string, personId: string) => void;
};

export type PlanningTaskCardProps = {
  item: TodoItem;
  groupName: string;
  focused: boolean;
  currentQuadrant: PlanningQuadrant;
  handlers: PlanningCardHandlers;
  delegates?: DelegateOption[];
  selectable?: boolean;
  selected?: boolean;
  onSelect?: (id: string, range: boolean) => void;
  /** Keyboard drag wiring (activator node, sortable attributes, key listener) for the grip. */
  handleRef?: (el: HTMLElement | null) => void;
  handleProps?: Record<string, unknown>;
  /** Pointer and touch drag listeners, spread on the whole card. */
  dragProps?: Record<string, unknown>;
  dragging?: boolean;
  /** Rendered in the drag overlay: no interactive parts. */
  overlay?: boolean;
};

/** Delay before a single click on the title opens the editor, so a double click can rename instead. */
const TITLE_CLICK_DELAY_MS = 220;

export function PlanningTaskCard({
  item,
  groupName,
  focused,
  currentQuadrant,
  handlers,
  delegates,
  selectable = false,
  selected = false,
  onSelect,
  handleRef,
  handleProps,
  dragProps,
  dragging = false,
  overlay = false,
}: PlanningTaskCardProps) {
  const terminal = item.status === 'done' || item.status === 'cancelled';
  const checked = item.status === 'done';
  const overdue = isPlanningTodoOverdue(item);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(item.title);
  const clickTimer = useRef<number | null>(null);
  const statusMeta = TODO_STATUS_OPTIONS.find((o) => o.value === item.status);
  const tree = usePlanningTreeInfo(item.id);
  // A renamed title is written on blur; meanwhile an outside writer must leave the task alone.
  useEffect(() => (renaming ? registerTodoEditorBusy(item.id) : undefined), [renaming, item.id]);
  // Unsorted cards carry the bulk-select box at the left of the title. A second bare square
  // for "done" next to it was easy to hit by mistake, so there "done" lives only in the
  // labelled status menu in the footer.
  const showDoneToggle = currentQuadrant !== PLANNING_UNSORTED_META.id;

  useEffect(
    () => () => {
      if (clickTimer.current) window.clearTimeout(clickTimer.current);
    },
    [],
  );

  const startRename = () => {
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    clickTimer.current = null;
    setDraft(item.title);
    setRenaming(true);
  };
  const commitRename = () => {
    const next = draft.trim();
    setRenaming(false);
    if (next && next !== item.title) handlers.onRename(item.id, next);
  };

  const onCardKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    const quadrant = planningQuadrantForKey(e.key);
    if (quadrant && quadrant !== currentQuadrant) {
      e.preventDefault();
      handlers.onMove(item.id, quadrant);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      handlers.onPreview(item.id);
    } else if (e.key === 'F2') {
      e.preventDefault();
      startRename();
    } else if (e.key === ' ' && selectable) {
      e.preventDefault();
      onSelect?.(item.id, e.shiftKey);
    }
  };

  return (
    <article
      className={`planning-card${dragging ? ' planning-card--dragging' : ''}${overlay ? ' planning-card--overlay' : ''}${
        focused ? ' planning-card--focus' : ''
      }${terminal ? ' planning-card--terminal' : ''}${item.status === 'in_progress' ? ' planning-card--wip' : ''}${
        overdue ? ' planning-card--overdue' : ''
      }${selected ? ' planning-card--selected' : ''}`}
      tabIndex={overlay ? -1 : 0}
      aria-label={item.title}
      aria-keyshortcuts="1 2 3 4 0 Enter F2"
      data-planning-card={item.id}
      data-planning-title={item.title}
      {...dragProps}
      onKeyDown={overlay ? undefined : onCardKeyDown}
    >
      <div className="planning-card__head">
        <button
          type="button"
          ref={handleRef}
          className="planning-card__handle"
          aria-label={t('Drag "{title}" to reorder or move', { title: item.title })}
          title={t('Drag to reorder or move to another quadrant')}
          tabIndex={overlay ? -1 : 0}
          data-drag-handle=""
          {...handleProps}
        >
          <IcGrip size={14} />
        </button>
        {selectable && !overlay ? (
          <input
            type="checkbox"
            className="planning-card__select"
            aria-label={t('Select "{title}"', { title: item.title })}
            checked={selected}
            onChange={() => undefined}
            onClick={(e) => onSelect?.(item.id, e.shiftKey)}
          />
        ) : null}
        {showDoneToggle ? (
          <button
            type="button"
            className={`planning-card__check${checked ? ' planning-card__check--on' : ''}`}
            aria-label={checked ? t('Reopen "{title}"', { title: item.title }) : t('Mark "{title}" done', { title: item.title })}
            title={checked ? t('Reopen "{title}"', { title: item.title }) : t('Mark "{title}" done', { title: item.title })}
            aria-checked={checked}
            role="checkbox"
            onClick={() => handlers.onToggleComplete(item.id)}
          >
            <span className="planning-card__check-box" aria-hidden />
          </button>
        ) : null}
        {renaming ? (
          <input
            className="planning-card__title-input"
            aria-label={t('Task title')}
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setRenaming(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="planning-card__title-link"
            title={t('Click to open · double-click to rename')}
            onClick={(e) => {
              if (e.detail > 1) return;
              if (clickTimer.current) window.clearTimeout(clickTimer.current);
              clickTimer.current = window.setTimeout(() => {
                clickTimer.current = null;
                handlers.onPreview(item.id);
              }, TITLE_CLICK_DELAY_MS);
            }}
            onDoubleClick={startRename}
          >
            {item.title}
          </button>
        )}
        <button
          type="button"
          className={`planning-card__star${focused ? ' planning-card__star--on' : ''}`}
          aria-label={focused ? t('Remove from today focus') : t('Add to today focus')}
          title={focused ? t('Remove from today focus') : t('Add to today focus')}
          aria-pressed={focused}
          onClick={() => handlers.onToggleFocus(item.id)}
        >
          ★
        </button>
      </div>
      <div className="planning-card__meta muted small">
        <span className="planning-card__meta-left">
          <span className="planning-card__list-name">{groupName}</span>
          {tree?.parent ? (
            <span className="planning-card__parent" title={t('Sub-task of “{title}”', { title: tree.parent.title })}>
              <span aria-hidden>↳ </span>
              <span className="sr-only">{t('Sub-task of')} </span>
              {tree.parent.title}
            </span>
          ) : null}
          {tree?.progress ? <TodoProgressPill progress={tree.progress} title={item.title} /> : null}
          <PlanningTaskMeta item={item} />
        </span>
        {overlay ? null : (
          <div className="planning-card__meta-actions">
            <CardMenu
              label={t('Move')}
              title={t('Move to a quadrant')}
              className="planning-card__move"
              menuClassName="planning-card__move-menu"
            >
              {(close) =>
                PLANNING_MOVE_TARGETS.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    role="menuitem"
                    className={`planning-card__move-item${target.id === currentQuadrant ? ' is-active' : ''}`}
                    disabled={target.id === currentQuadrant}
                    onClick={() => {
                      handlers.onMove(item.id, target.id);
                      close();
                    }}
                  >
                    <span>{target.title}</span>
                    <kbd className="planning-card__kbd">{target.key}</kbd>
                  </button>
                ))
              }
            </CardMenu>
            {currentQuadrant === 'delegate' && handlers.onDelegate && delegates && delegates.length > 0 ? (
              <CardMenu
                label={t('Assign')}
                title={t('Hand this task to a person')}
                className="planning-card__move"
                menuClassName="planning-card__move-menu planning-card__assign-menu"
              >
                {(close) =>
                  delegates.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      role="menuitem"
                      className="planning-card__move-item"
                      onClick={() => {
                        handlers.onDelegate?.(item.id, d.id);
                        close();
                      }}
                    >
                      <span>{d.name}</span>
                      {d.teamName ? <span className="muted small">{d.teamName}</span> : null}
                    </button>
                  ))
                }
              </CardMenu>
            ) : null}
            <CardMenu
              label={statusMeta?.shortLabel ?? item.status}
              title={t('Status: {status} · change it or mark the task done', { status: statusMeta?.label ?? item.status })}
              ariaLabel={t('Status: {status}', { status: statusMeta?.shortLabel ?? item.status })}
              className={`planning-card__status planning-card__status--${item.status}`}
              menuClassName="planning-card__status-menu"
            >
              {(close) =>
                TODO_STATUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="menuitem"
                    className={`planning-card__status-item${item.status === opt.value ? ' is-active' : ''}`}
                    onClick={() => {
                      handlers.onStatusChange(item.id, opt.value);
                      close();
                    }}
                  >
                    {opt.label}
                  </button>
                ))
              }
            </CardMenu>
            <button type="button" className="planning-card__remove" onClick={() => handlers.onRemoveFromHub(item.id)}>
              {t('Remove')}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

type SortableCardProps = Omit<PlanningTaskCardProps, 'handleRef' | 'handleProps' | 'dragProps' | 'dragging' | 'overlay'>;

function SortablePlanningCard(props: SortableCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: props.item.id,
    data: { quadrant: props.currentQuadrant },
  });
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
  // The whole card answers pointer and touch; the keyboard activator stays on the grip, which
  // keeps its sortable role and label and is where focus returns after a keyboard drop. One
  // key listener on the card would fight its own 1–4/0/Enter/F2/Space shortcuts.
  const { onKeyDown, ...pointerListeners } = listeners ?? {};
  return (
    <li ref={setNodeRef} style={style} className="planning-quadrant__item">
      <PlanningTaskCard
        {...props}
        handleRef={setActivatorNodeRef}
        handleProps={{ ...attributes, onKeyDown }}
        dragProps={pointerListeners}
        dragging={isDragging}
      />
    </li>
  );
}

export type PlanningQuadrantCellProps = {
  quadrant: PlanningQuadrant;
  title: string;
  hint: string;
  items: TodoItem[];
  groupById: Map<string, TodoGroup>;
  focusIds: Set<string>;
  handlers: PlanningCardHandlers;
  delegates?: DelegateOption[];
  /** True while a dragged card is over this quadrant. */
  dropActive: boolean;
  /** A card that stays mounted even past the first cards (the one being dragged). */
  keepId?: string | null;
  /** How many cards mount first and per "Show more"; the counts and every action still use all of `items`. */
  pageSize?: number;
  selectable?: boolean;
  selectedIds?: Set<string>;
  onSelect?: (id: string, range: boolean) => void;
  collapsible?: boolean;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onClear?: () => void;
  toolbar?: ReactNode;
  /**
   * Moving and resizing on the dashboard grid: the header picks the box up (pointer and touch,
   * past the board's activation distance, so header buttons still click), `grip` is the
   * keyboard control, and `handles` adds the right, bottom and corner resize handles.
   * `travelX` bounds how far sideways the lifted box is drawn.
   * Absent on narrow windows, where the boxes are stacked.
   */
  rearrange?: { grip: ReactNode; lifted: boolean; resizing: boolean; handles: boolean; travelX: PlanningTravelLimits | null };
  /** Grid placement (custom properties) from the board. */
  style?: CSSProperties;
  className?: string;
};

/** Cards mounted per box at first and per "Show more": a box with hundreds of tasks stays quick. */
export const PLANNING_PAGE_SIZE = 50;

/** DOM id of a box. */
export const planningBoxId = (q: PlanningQuadrant) => `planning-box-${q}`;

const RESIZE_TITLES: Record<PlanningResizeEdge, string> = {
  e: t('Drag to change the width'),
  s: t('Drag to change the height'),
  se: t('Drag to change the size'),
};

/**
 * One resize handle. Pointer and touch only (`data-drag-handle` keeps the immediate touch
 * drag): the keyboard resizes from the box's grip with Shift and the arrow keys. It sits
 * outside every card, so a press here can never pick a card up.
 */
function PlanningResizeHandle({ box, edge }: { box: PlanningQuadrant; edge: PlanningResizeEdge }) {
  const data: PlanningBoxDragData = { type: 'resize', box, edge };
  const { setNodeRef, listeners } = useDraggable({ id: planningResizeDragId(box, edge), data });
  const pointerListeners = Object.fromEntries(Object.entries(listeners ?? {}).filter(([event]) => event !== 'onKeyDown'));
  return (
    <div
      ref={setNodeRef}
      className={`planning-resize planning-resize--${edge}`}
      data-drag-handle=""
      data-resize-edge={edge}
      aria-hidden="true"
      title={RESIZE_TITLES[edge]}
      {...pointerListeners}
    />
  );
}

export function PlanningQuadrantCell({
  quadrant,
  title,
  hint,
  items,
  groupById,
  focusIds,
  handlers,
  delegates,
  dropActive,
  keepId = null,
  pageSize = PLANNING_PAGE_SIZE,
  selectable = false,
  selectedIds,
  onSelect,
  collapsible = false,
  collapsed = false,
  onToggleCollapsed,
  onClear,
  toolbar,
  rearrange,
  style,
  className = '',
}: PlanningQuadrantCellProps) {
  const { setNodeRef: setDropRef } = useDroppable({ id: planningContainerId(quadrant), data: { quadrant } });
  const boxData: PlanningBoxDragData = { type: 'box', box: quadrant };
  const { setNodeRef: setDragRef, listeners, transform, isDragging } = useDraggable({
    id: planningBoxDragId(quadrant),
    data: boxData,
    disabled: !rearrange,
  });
  // The whole box is the dragged node (it follows the pointer); only the header starts it.
  const setNodeRef = useCallback(
    (el: HTMLElement | null) => {
      setDropRef(el);
      setDragRef(el);
    },
    [setDropRef, setDragRef],
  );
  // Pointer and touch only: the keyboard move is the grip's own, one grid cell at a time.
  const headerListeners = rearrange
    ? Object.fromEntries(Object.entries(listeners ?? {}).filter(([event]) => event !== 'onKeyDown'))
    : undefined;
  const listId = `planning-quadrant-list-${quadrant}`;
  const [limit, setLimit] = useState(pageSize);
  const keepAt = keepId ? items.findIndex((i) => i.id === keepId) : -1;
  const mounted = keepAt >= limit ? [...items.slice(0, limit), items[keepAt]!] : items.slice(0, limit);
  const hidden = items.length - mounted.length;
  return (
    <section
      ref={setNodeRef}
      id={planningBoxId(quadrant)}
      className={`planning-quadrant planning-quadrant--${quadrant}${dropActive ? ' planning-quadrant--drop-target' : ''}${
        collapsed ? ' planning-quadrant--collapsed' : ''
      }${rearrange?.lifted ? ' planning-quadrant--lifted' : ''}${rearrange?.resizing ? ' planning-quadrant--resizing' : ''} ${className}`.trim()}
      aria-label={t('{title} quadrant', { title })}
      data-quadrant={quadrant}
      // A box picked up by its header follows the pointer from where it started, but not past the
      // grid's sides: that would make the page scroll sideways. Down stays free (the board grows).
      style={
        isDragging && transform
          ? { ...style, transform: `translate3d(${clampPlanningTravel(transform.x, rearrange?.travelX)}px, ${transform.y}px, 0)` }
          : style
      }
    >
      <header className={`planning-quadrant__head${rearrange ? ' planning-quadrant__head--draggable' : ''}`} {...headerListeners}>
        {rearrange?.grip}
        {collapsible ? (
          <button
            type="button"
            className="planning-quadrant__collapse"
            aria-expanded={!collapsed}
            aria-controls={collapsed ? undefined : listId}
            aria-label={collapsed ? t('Expand {title}', { title }) : t('Collapse {title}', { title })}
            onClick={onToggleCollapsed}
          >
            {collapsed ? <IcChevronRight size={14} /> : <IcChevronDown size={14} />}
          </button>
        ) : null}
        <h3 className="planning-quadrant__title">{title}</h3>
        <p className="planning-quadrant__hint small">{hint}</p>
        <span className="planning-quadrant__count">{items.length}</span>
        {onClear && items.length > 0 ? (
          <button
            type="button"
            className="planning-quadrant__clear"
            title={t('Take every task in {title} out of Planning (the tasks stay in To-dos)', { title })}
            onClick={onClear}
          >
            {t('Clear')}
          </button>
        ) : null}
      </header>
      {toolbar}
      {collapsed ? null : (
        <SortableContext id={planningContainerId(quadrant)} items={mounted.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          <ul className="planning-quadrant__list" id={listId}>
            {items.length === 0 ? (
              <li className="planning-quadrant__empty muted small">{t('Drop tasks here')}</li>
            ) : (
              mounted.map((item) => (
                <SortablePlanningCard
                  key={item.id}
                  item={item}
                  groupName={groupById.get(item.groupId)?.name ?? t('List')}
                  focused={focusIds.has(item.id)}
                  currentQuadrant={quadrant}
                  handlers={handlers}
                  delegates={delegates}
                  selectable={selectable}
                  selected={selectedIds?.has(item.id) ?? false}
                  onSelect={onSelect}
                />
              ))
            )}
            {hidden > 0 ? (
              <li className="planning-quadrant__more">
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => setLimit((l) => l + pageSize)}
                  aria-label={t('Show {n} more tasks in {title}, {hidden} not shown', {
                    n: Math.min(pageSize, hidden),
                    title,
                    hidden,
                  })}
                >
                  {t('Show {n} more', { n: Math.min(pageSize, hidden) })}
                </button>
              </li>
            ) : null}
          </ul>
        </SortableContext>
      )}
      {rearrange?.handles ? PLANNING_RESIZE_EDGES.map((edge) => <PlanningResizeHandle key={edge} box={quadrant} edge={edge} />) : null}
    </section>
  );
}
