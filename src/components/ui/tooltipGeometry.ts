export type TooltipPlacement = 'top' | 'bottom';

type Viewport = { width: number; height: number };
type Box = { left: number; top: number; width: number; height: number };

const TOOLTIP_GAP_PX = 8;
const TOOLTIP_VIEWPORT_MARGIN_PX = 8;
/** How often a visible tooltip re-checks its anchor (no timer runs while nothing is shown). */
export const TOOLTIP_ANCHOR_CHECK_MS = 200;
/** An anchor that moved or resized by more than this since the tooltip opened closes it. */
const TOOLTIP_ANCHOR_DRIFT_PX = 1;

/** Below the anchor by default, flipped above when it does not fit, clamped to the viewport. */
export function computeTooltipPosition(
  anchor: Box,
  bubble: { width: number; height: number },
  viewport: Viewport,
  preferred: TooltipPlacement,
): { left: number; top: number; placement: TooltipPlacement } {
  const m = TOOLTIP_VIEWPORT_MARGIN_PX;
  const below = anchor.top + anchor.height + TOOLTIP_GAP_PX;
  const above = anchor.top - TOOLTIP_GAP_PX - bubble.height;
  const fitsBelow = below + bubble.height <= viewport.height - m;
  const fitsAbove = above >= m;
  let placement = preferred;
  if (preferred === 'bottom' && !fitsBelow && fitsAbove) placement = 'top';
  else if (preferred === 'top' && !fitsAbove && fitsBelow) placement = 'bottom';
  const rawTop = placement === 'bottom' ? below : above;
  const top = Math.max(m, Math.min(rawTop, viewport.height - m - bubble.height));
  const centred = anchor.left + anchor.width / 2 - bubble.width / 2;
  const left = Math.max(m, Math.min(centred, viewport.width - m - bubble.width));
  return { left, top, placement };
}

/** `box` is null until the anchor's own CSS transition (a hover lift or scale) has settled. */
export type AnchorSnapshot = { box: Box | null; disabled: boolean };

const isDisabled = (el: Element): boolean => el.matches(':disabled');
const isEmptyBox = (b: Box): boolean => b.width <= 0 || b.height <= 0;
const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

/** A CSS transition is running on the anchor itself (CSS animations are ignored: they may never end). */
function isTransitioning(el: Element): boolean {
  if (typeof el.getAnimations !== 'function') return false;
  return el.getAnimations().some((a) => a.playState === 'running' && 'transitionProperty' in a);
}

export function snapshotAnchor(el: Element): AnchorSnapshot {
  return { box: isTransitioning(el) ? null : boxOf(el), disabled: isDisabled(el) };
}

/**
 * True when the anchor no longer justifies the visible tooltip: it moved/resized beyond the drift threshold, lost
 * its box (display:none anywhere above it) or became `visibility:hidden`, or became disabled since the tooltip
 * opened. State that already held at show time (a disabled button explaining why it is disabled, a zero-size box)
 * is not "stale". A tooltip shown while the anchor's own hover transition was still running (the instant show
 * within the grace window) takes its baseline once that transition has finished, here, and is not stale meanwhile.
 * Reads layout, so call it from a low-frequency timer, never from pointer handlers.
 */
export function isAnchorStale(el: Element, base: AnchorSnapshot): boolean {
  if (!el.isConnected) return true;
  if (!base.disabled && isDisabled(el)) return true;
  const win = el.ownerDocument.defaultView;
  if (win && win.getComputedStyle(el).visibility === 'hidden') return true;
  if (!base.box) {
    if (!isTransitioning(el)) base.box = boxOf(el);
    return false;
  }
  const now = el.getBoundingClientRect();
  if (isEmptyBox(now)) return !isEmptyBox(base.box);
  const d = TOOLTIP_ANCHOR_DRIFT_PX;
  return (
    Math.abs(now.left - base.box.left) > d ||
    Math.abs(now.top - base.box.top) > d ||
    Math.abs(now.width - base.box.width) > d ||
    Math.abs(now.height - base.box.height) > d
  );
}
