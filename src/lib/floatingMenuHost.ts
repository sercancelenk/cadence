/**
 * Where a React-rendered floating menu (the selection bubble) is mounted.
 *
 * React delivers events through listeners on its root container (and on each
 * portal container). A menu that tippy moves straight into `document.body`
 * sits outside every one of those, so its buttons render but their `onClick`
 * handlers never run.
 *
 * The host is the editor's top-level ancestor below `<body>`: the app's
 * `#root`, or the container of a body-level portal (a modal backdrop). Events
 * reach React from there, and that node carries no CSS `zoom`, so Popper's
 * fixed positioning stays correct (`.main` is the zoomed column, not `#root`).
 */
export function floatingMenuHost(from: Element | null | undefined): HTMLElement {
  const body = from?.ownerDocument?.body ?? document.body;
  let node: Element | null | undefined = from;
  while (node && node.parentElement && node.parentElement !== body) {
    node = node.parentElement;
  }
  if (node && node.parentElement === body && node instanceof HTMLElement) return node;
  return body;
}

/** Layer the selection bubble uses on an ordinary page (below the app's dialogs). */
export const FLOATING_MENU_BASE_Z_INDEX = 40;

/**
 * Stacking layer for a floating menu shown for `from` (the editor). On a page that is the base
 * layer; inside a dialog (quick add, a modal backdrop) the menu must sit above that dialog's
 * layer, or the dialog's backdrop paints over it and the menu can be neither seen nor clicked.
 * The menu is mounted under the top-level host, so one more than the highest `z-index` among the
 * editor's ancestors puts it above them all.
 */
export function floatingMenuZIndex(from: Element | null | undefined): number {
  let highest = FLOATING_MENU_BASE_Z_INDEX - 1;
  const view = from?.ownerDocument?.defaultView;
  let node: Element | null | undefined = from;
  while (node && view && node !== node.ownerDocument.body) {
    const z = Number.parseInt(view.getComputedStyle(node).zIndex, 10);
    if (Number.isFinite(z) && z > highest) highest = z;
    node = node.parentElement;
  }
  return highest + 1;
}

/**
 * Popper positioning strategy for a menu mounted under `host`.
 *
 * On the page the host is `#root`, and `fixed` keeps the menu on the selection whatever scrolls.
 * A body-level overlay (a modal backdrop) is itself `position: fixed`, scrolls its own content and
 * blurs what is behind it with `backdrop-filter`. That filter makes the overlay the containing
 * block of a fixed menu, which Popper does not detect, so a `fixed` menu inside a scrolled overlay
 * lands off the selection by the overlay's scroll. `absolute` measures against the overlay,
 * scroll included, which is what Popper does correctly.
 */
export function floatingMenuStrategy(host: Element | null | undefined): 'fixed' | 'absolute' {
  const view = host?.ownerDocument?.defaultView;
  if (!host || !view || host === host.ownerDocument.body) return 'fixed';
  return view.getComputedStyle(host).position === 'fixed' ? 'absolute' : 'fixed';
}
