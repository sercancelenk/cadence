import { useEffect, type RefObject } from 'react';

/** Resting lean in degrees, used only when the stage does not define --games-rest-x. */
const FALLBACK_REST_X = 34;
/** How far the pointer may push the lean from its resting angle, in degrees, at the edge of the stage. */
const RANGE_X = 3;
const RANGE_Y = 4.2;

/**
 * Leans the game board a few degrees towards the mouse by writing CSS custom properties on the
 * stage (--games-tilt-x and --games-tilt-y). The resting angle is owned by CSS (--games-rest-x), so the board and this hook
 * never disagree about it. Purely visual: it does nothing for touch or pen input, nothing during a
 * drag, and nothing under `prefers-reduced-motion: reduce`.
 */
export function useStageTilt(areaRef: RefObject<HTMLElement | null>, stageRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const area = areaRef.current;
    const stage = stageRef.current;
    if (!area || !stage) return;
    if (typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const restProp = Number.parseFloat(getComputedStyle(stage).getPropertyValue('--games-rest-x'));
    const restX = Number.isFinite(restProp) ? restProp : FALLBACK_REST_X;
    let frame = 0;
    const reset = () => {
      cancelAnimationFrame(frame);
      stage.style.removeProperty('--games-tilt-x');
      stage.style.removeProperty('--games-tilt-y');
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      // The lean holds still during a drag (a Pathway stroke). The slow float still runs; the stroke
      // stays on the painted cells because Pathway hit-tests the point (cellFromPoint).
      if (e.buttons !== 0) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = stage.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
        const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
        stage.style.setProperty('--games-tilt-x', `${(restX - ny * RANGE_X).toFixed(2)}deg`);
        stage.style.setProperty('--games-tilt-y', `${(nx * RANGE_Y).toFixed(2)}deg`);
      });
    };
    area.addEventListener('pointermove', onMove);
    area.addEventListener('pointerleave', reset);
    return () => {
      area.removeEventListener('pointermove', onMove);
      area.removeEventListener('pointerleave', reset);
      reset();
    };
  }, [areaRef, stageRef]);
}
