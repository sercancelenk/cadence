import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { computeTooltipPosition, createTooltipController, type TooltipState } from './tooltipController';

function TooltipBubble({ state }: { state: TooltipState }) {
  const ref = useRef<HTMLDivElement | null>(null);

  // Measured once per shown tooltip (we hide on scroll/resize, so it never goes stale).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const a = state.anchor.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const pos = computeTooltipPosition(
      a,
      b,
      { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
      state.placement,
    );
    el.style.left = `${pos.left}px`;
    el.style.top = `${pos.top}px`;
    el.dataset.placement = pos.placement;
  }, [state]);

  return (
    <div ref={ref} className="ui-tooltip-layer" role="tooltip">
      {state.text}
    </div>
  );
}

/**
 * Mount once at the app root. Shows a fast, styled tooltip for any element carrying a `title` attribute
 * (see `tooltipController.ts` for the rules). Renders nothing while no tooltip is visible.
 */
export function TooltipLayer() {
  const [state, setState] = useState<TooltipState | null>(null);

  useEffect(() => {
    const controller = createTooltipController(document, setState);
    return () => controller.destroy();
  }, []);

  return state ? createPortal(<TooltipBubble state={state} />, document.body) : null;
}
