import { useEffect, useRef } from 'react';
import { t, tn } from '../../lib/i18n';

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (overflowY === 'auto' || overflowY === 'scroll') return p;
  }
  return null;
}

/**
 * End-of-list control for progressively mounted rows. It is a real button, so
 * keyboard and screen-reader users can load more without scrolling, and it is
 * also the scroll sentinel: it loads the next slice shortly before it would
 * come into view. It never traps focus; it only ever adds rows.
 */
export function TodoRowsLoadMore({
  hidden,
  step,
  onLoadMore,
  onActivate,
}: {
  hidden: number;
  step: number;
  /**
   * Scroll-sentinel load. Must not move focus (the user may be typing
   * elsewhere) and should be identity-stable: a new identity re-creates the
   * observer, whose first callback can load again.
   */
  onLoadMore: () => void;
  /** Button click: loads and may move focus to the new rows. */
  onActivate: () => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onLoadMore();
      },
      // The app scrolls inside `.main`, not the window: observe against that
      // scroller so the margin pre-mounts rows before they are visible.
      { root: scrollParent(el), rootMargin: '1200px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
    // `hidden` re-arms the observer after each slice: if the control is still
    // near the viewport it fires again and the next slice follows.
  }, [onLoadMore, hidden]);

  const next = Math.min(step, hidden);
  return (
    <li className="todos-list__more">
      <button
        ref={ref}
        type="button"
        className="btn btn--ghost todos-list__more-btn"
        onClick={onActivate}
      >
        {tn(next, 'Show {n} more task', 'Show {n} more tasks')}
        <span className="muted"> {t('({n} not shown yet)', { n: hidden })}</span>
      </button>
    </li>
  );
}
