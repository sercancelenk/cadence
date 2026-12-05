import { useEffect, useRef, type RefObject } from 'react';

const ARROWS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

/** Anything a key press already means something to: it keeps its arrows (a select, a slider, a text caret). */
const INTERACTIVE =
  'button, a[href], input, select, textarea, summary, [contenteditable], [tabindex], ' +
  '[role="button"], [role="link"], [role="menuitem"], [role="option"], [role="slider"], [role="textbox"], [role="tab"]';

/** A layer that owns the keyboard while it is open: a modal or dialog, a menu (the AI menu, the command palette). */
const OPEN_LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"]';

/**
 * Keeps the arrow keys working on a game page after a click drops focus onto the page itself. A game
 * handles keys on its board, so a press on a bare part of the card (or on `body`) would otherwise go
 * nowhere until the board was clicked again. When an arrow lands on `body` or on a non-interactive part
 * of `area`, focus goes to the board (`getTarget`) and the key is replayed there, so each game's own
 * handler decides what it means; the page is kept from scrolling only when that handler took the key.
 *
 * Left alone: keys with a modifier, keys already handled, focus in a button / link / input / other
 * control, an open dialog or menu anywhere in the document, and the End game confirm.
 */
export function useBoardKeyFallback(areaRef: RefObject<HTMLElement | null>, getTarget: (() => HTMLElement | null) | undefined): void {
  const targetRef = useRef(getTarget);
  targetRef.current = getTarget;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (!ARROWS.has(e.key)) return;
      const area = areaRef.current;
      const from = e.target;
      if (!area || !(from instanceof Element)) return;
      const onPage = from === document.body || from === document.documentElement;
      if (!onPage && (!area.contains(from) || from.closest(INTERACTIVE))) return;
      if (document.querySelector(OPEN_LAYER) || area.querySelector('.games-end')) return;
      const board = targetRef.current?.();
      if (!board) return;
      board.focus({ preventScroll: true });
      const replay = new KeyboardEvent('keydown', { key: e.key, code: e.code, shiftKey: e.shiftKey, repeat: e.repeat, bubbles: true, cancelable: true });
      board.dispatchEvent(replay);
      if (replay.defaultPrevented) e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [areaRef]);
}
