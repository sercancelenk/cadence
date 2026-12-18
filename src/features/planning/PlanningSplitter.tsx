import { useEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

export type PlanningSplitterProps = {
  /**
   * `vertical`: a vertical bar between a left and a right box (moves with x, Left/Right keys).
   * `horizontal`: a horizontal bar between a top and a bottom box (moves with y, Up/Down keys).
   */
  orientation: 'vertical' | 'horizontal';
  label: string;
  /** The current size, measured where the size follows the content (`valueText` then says so). */
  valueNow: number;
  valueMin: number;
  valueMax: number;
  valueText?: string;
  controls?: string;
  className?: string;
  /**
   * Pointer drag: called once at the start, then with the distance from the start point,
   * at most once per animation frame (the latest distance wins), and once more on release.
   */
  onDragStart: () => void;
  onDrag: (deltaPx: number) => void;
  onDragEnd: () => void;
  /** Escape during a drag: put back what was there at the start. */
  onDragCancel: () => void;
  /** Arrow key: -1 towards left/top, +1 towards right/bottom; `big` with Shift. */
  onStep: (direction: -1 | 1, big: boolean) => void;
  onBoundary: (edge: 'min' | 'max') => void;
  /** Double click: back to the default for this split. */
  onReset: () => void;
};

const BODY_CLASS = 'planning-resizing';

/** One callback per frame; without `requestAnimationFrame` (no rendering), straight away. */
function requestFrame(fn: () => void): number {
  if (typeof window.requestAnimationFrame !== 'function') {
    fn();
    return 0;
  }
  return window.requestAnimationFrame(fn);
}
function cancelFrame(id: number) {
  if (id && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(id);
}

/**
 * A resize bar (WAI-ARIA window splitter). The drag listens on `window` rather than relying
 * on pointer capture, so a fast pointer that leaves the bar keeps resizing. Pointer moves are
 * batched to one `onDrag` per animation frame, so the board renders at most once a frame.
 */
export function PlanningSplitter({
  orientation,
  label,
  valueNow,
  valueMin,
  valueMax,
  valueText,
  controls,
  className = '',
  onDragStart,
  onDrag,
  onDragEnd,
  onDragCancel,
  onStep,
  onBoundary,
  onReset,
}: PlanningSplitterProps) {
  const stopRef = useRef<(() => void) | null>(null);
  // The latest callbacks, so a drag that outlives a render calls the current ones.
  const cb = useRef({ onDrag, onDragEnd, onDragCancel });
  cb.current = { onDrag, onDragEnd, onDragCancel };

  useEffect(() => () => stopRef.current?.(), []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stopRef.current?.();
    e.currentTarget.focus();
    const start = orientation === 'vertical' ? e.clientX : e.clientY;
    onDragStart();
    let pending: number | null = null;
    let frame = 0;
    const flush = () => {
      frame = 0;
      if (pending === null) return;
      const d = pending;
      pending = null;
      cb.current.onDrag(d);
    };
    const move = (ev: PointerEvent) => {
      pending = (orientation === 'vertical' ? ev.clientX : ev.clientY) - start;
      if (!frame) frame = requestFrame(flush);
    };
    const stop = () => {
      cancelFrame(frame);
      frame = 0;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      document.body.classList.remove(BODY_CLASS);
      stopRef.current = null;
    };
    const up = () => {
      // The last position may still wait for its frame: apply it before the drag ends.
      const last = pending;
      stop();
      if (last !== null) cb.current.onDrag(last);
      cb.current.onDragEnd();
    };
    const cancel = () => {
      pending = null;
      stop();
      cb.current.onDragCancel();
    };
    const key = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    document.body.classList.add(BODY_CLASS);
    stopRef.current = stop;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const back = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
    const fwd = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';
    if (e.key === back || e.key === fwd) {
      e.preventDefault();
      onStep(e.key === back ? -1 : 1, e.shiftKey);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      onBoundary(e.key === 'Home' ? 'min' : 'max');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onReset();
    }
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={valueNow}
      aria-valuemin={valueMin}
      aria-valuemax={valueMax}
      aria-valuetext={valueText}
      aria-controls={controls}
      title={`${label} · drag, or use the arrow keys · double-click or Enter to reset`}
      className={`planning-splitter planning-splitter--${orientation} ${className}`.trim()}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
    />
  );
}
