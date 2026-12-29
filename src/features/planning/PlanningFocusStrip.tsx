import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { TodoItem, TodoStatus } from '../../model';
import { isTodoOpen, TODO_STATUS_OPTIONS } from '../../model';
import {
  PLANNING_FOCUS_MAX,
  PLANNING_QUADRANT_META,
  PLANNING_UNSORTED_META,
  planningQuadrantFromItem,
  type PlanningQuadrant,
} from '../../lib/planningMatrix';
import { IcChevronLeft, IcChevronRight } from '../../components/icons';
import { t } from '../../lib/i18n';

export type PlanningFocusStripProps = {
  items: TodoItem[];
  onToggleFocus: (id: string) => void;
  onStatusChange: (id: string, status: TodoStatus) => void;
  onPreview: (id: string) => void;
  onClearFocus?: () => void;
};

const FOCUS_HELP = t('Star tasks in the matrix to add them here · pins reset each calendar day');
/** Sub-pixel scroll positions (zoom, HiDPI) must not leave a dead arrow on screen. */
const EDGE_SLACK = 1;
/** Browsers in line mode report wheel deltas in lines; one line is about this many pixels. */
const WHEEL_LINE_PX = 16;

function quadrantTitle(q: PlanningQuadrant): string {
  if (q === 'unsorted') return PLANNING_UNSORTED_META.title;
  return PLANNING_QUADRANT_META.find((m) => m.id === q)?.title ?? PLANNING_UNSORTED_META.title;
}

type ScrollEdges = { left: boolean; right: boolean };

function readEdges(el: HTMLElement): ScrollEdges {
  const max = el.scrollWidth - el.clientWidth;
  return { left: el.scrollLeft > EDGE_SLACK, right: el.scrollLeft < max - EDGE_SLACK };
}

/** Whether the strip can still scroll left / right; follows scroll, resize and content changes. */
function useScrollEdges(ref: RefObject<HTMLUListElement>, contentKey: string): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ left: false, right: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = readEdges(el);
    setEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, [ref]);

  useLayoutEffect(update, [update, contentKey]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, [ref, update, contentKey]);

  return edges;
}

/**
 * A plain mouse wheel only scrolls vertically; over the strip it moves the cards sideways instead,
 * but only while the strip can still move that way, so the page keeps scrolling at either end.
 * Native listener because React's wheel handler is passive and cannot preventDefault.
 */
function useWheelToHorizontal(ref: RefObject<HTMLUListElement>, contentKey: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // Pinch-zoom and trackpad sideways swipes keep their native behaviour.
      if (e.ctrlKey || e.deltaY === 0 || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= EDGE_SLACK) return;
      if (e.deltaY < 0 && el.scrollLeft <= EDGE_SLACK) return;
      if (e.deltaY > 0 && el.scrollLeft >= max - EDGE_SLACK) return;
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
      el.scrollLeft = Math.min(max, Math.max(0, el.scrollLeft + delta));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, contentKey]);
}

function scrollBehavior(): ScrollBehavior {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';
}

function scrollStrip(el: HTMLElement, direction: -1 | 1) {
  const delta = direction * Math.max(160, Math.round(el.clientWidth * 0.8));
  if (typeof el.scrollBy === 'function') {
    el.scrollBy({ left: delta, behavior: scrollBehavior() });
  } else {
    el.scrollLeft += delta;
  }
}

const CARD = '.planning-focus__card';
const CARD_TITLE = '.planning-focus__card-title';

export function PlanningFocusStrip({
  items,
  onToggleFocus,
  onStatusChange,
  onPreview,
  onClearFocus,
}: PlanningFocusStripProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const contentKey = items.map((i) => i.id).join('|');
  const edges = useScrollEdges(listRef, contentKey);
  useWheelToHorizontal(listRef, contentKey);

  /** Arrow keys, Home and End jump between cards (to each card's title) and keep it in view. */
  const onListKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    // A closed native select changes its value with the arrow keys; leave those to it.
    if (e.target instanceof HTMLSelectElement) return;
    const list = listRef.current;
    if (!list) return;
    const titles = Array.from(list.querySelectorAll<HTMLButtonElement>(CARD_TITLE));
    const card = (e.target as HTMLElement).closest(CARD);
    const current = titles.findIndex((title) => title.closest(CARD) === card);
    if (current < 0) return;
    let next: number;
    switch (e.key) {
      case 'ArrowRight':
        next = Math.min(titles.length - 1, current + 1);
        break;
      case 'ArrowLeft':
        next = Math.max(0, current - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = titles.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    const target = titles[next];
    target.focus();
    target.closest(CARD)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: scrollBehavior() });
  };

  const railClass = [
    'planning-focus__rail',
    edges.left ? 'planning-focus__rail--more-left' : '',
    edges.right ? 'planning-focus__rail--more-right' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section className="planning-focus" aria-label={t('Today focus')}>
      <div className="planning-focus__head">
        <h3 className="planning-focus__title">{t('Today focus')}</h3>
        <span className="planning-focus__count muted small" title={FOCUS_HELP}>
          {t('{count}/{max} pinned', { count: items.length, max: PLANNING_FOCUS_MAX })}
        </span>
        <span className="sr-only">{FOCUS_HELP}</span>
        {items.length > 0 && onClearFocus ? (
          <button
            type="button"
            className="btn btn--ghost btn--small planning-focus__clear"
            onClick={onClearFocus}
          >
            {t('Clear focus')}
          </button>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className="planning-focus__empty muted small">
          {t('No focus tasks yet. Star up to {n} items you want to finish today.', { n: PLANNING_FOCUS_MAX })}
        </p>
      ) : (
        <div className={railClass}>
          {edges.left ? (
            <button
              type="button"
              className="planning-focus__nav planning-focus__nav--left"
              // Out of the tab order: these vanish at the ends and would drop focus to the page;
              // the cards are reachable with Tab and the arrow keys.
              tabIndex={-1}
              aria-label={t('Scroll focus tasks left')}
              title={t('Scroll left')}
              onClick={() => listRef.current && scrollStrip(listRef.current, -1)}
            >
              <IcChevronLeft size={16} />
            </button>
          ) : null}
          <ul
            ref={listRef}
            className="planning-focus__list"
            aria-label={t('Today focus tasks')}
            onKeyDown={onListKeyDown}
          >
            {items.map((item) => {
              const quadrant = planningQuadrantFromItem(item);
              const boxTitle = quadrantTitle(quadrant);
              const statusMeta = TODO_STATUS_OPTIONS.find((o) => o.value === item.status);
              const terminal = !isTodoOpen(item.status);
              return (
                <li
                  key={item.id}
                  className={`planning-focus__card planning-focus__card--${quadrant}${
                    terminal ? ' planning-focus__card--terminal' : ''
                  }`}
                >
                  <div className="planning-focus__card-head">
                    <button
                      type="button"
                      className="planning-focus__card-title"
                      title={item.title}
                      onClick={() => onPreview(item.id)}
                    >
                      <span className="planning-focus__card-title-text">{item.title}</span>
                    </button>
                    <button
                      type="button"
                      className="planning-focus__unpin"
                      aria-label={t('Remove "{title}" from today focus', { title: item.title })}
                      title={t('Remove from today focus')}
                      onClick={() => onToggleFocus(item.id)}
                    >
                      ★
                    </button>
                  </div>
                  <div className="planning-focus__card-foot">
                    <span className="planning-focus__box" title={t('Planning box: {box}', { box: boxTitle })}>
                      <span className="planning-focus__box-dot" aria-hidden />
                      <span className="planning-focus__box-name">{boxTitle}</span>
                    </span>
                    <select
                      className={`planning-focus__status planning-focus__status--${item.status}`}
                      value={item.status}
                      aria-label={t('Status for {title}', { title: item.title })}
                      title={statusMeta?.label}
                      onChange={(e) => onStatusChange(item.id, e.target.value as TodoStatus)}
                    >
                      {TODO_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                </li>
              );
            })}
          </ul>
          {edges.right ? (
            <button
              type="button"
              className="planning-focus__nav planning-focus__nav--right"
              // Out of the tab order: these vanish at the ends and would drop focus to the page;
              // the cards are reachable with Tab and the arrow keys.
              tabIndex={-1}
              aria-label={t('Scroll focus tasks right')}
              title={t('Scroll right')}
              onClick={() => listRef.current && scrollStrip(listRef.current, 1)}
            >
              <IcChevronRight size={16} />
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
