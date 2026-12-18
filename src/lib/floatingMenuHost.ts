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
