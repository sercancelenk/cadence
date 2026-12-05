/**
 * Escape for the small layers a game page can open (the how-to-play dialog, the End game confirm).
 * Layers register in the order they open; one Escape closes only the newest and hands focus to the
 * layer that is still open, or back to the control that opened the closed one.
 */

/** True when focus is inside `root`, or on no element in particular (the body). */
export function focusWithinOrNowhere(root: HTMLElement | null): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || (root !== null && root.contains(active));
}

export type DismissLayer = {
  /** The layer's element; Escape pressed while focus is inside any open layer is ours. */
  root: () => HTMLElement | null;
  /** Closes the layer. `restoreFocus` asks it to return focus to the control that opened it. */
  dismiss: (restoreFocus: boolean) => void;
  /** Moves focus to the layer's own control, used when the layer above it has just closed. */
  focusInside: () => void;
};

const stack: DismissLayer[] = [];

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  const top = stack[stack.length - 1];
  if (top === undefined) return;
  // Escape belongs to whatever holds focus elsewhere (the command palette, an input).
  const ours = stack.some((layer) => focusWithinOrNowhere(layer.root()));
  if (!ours) return;
  e.preventDefault();
  e.stopPropagation();
  const below = stack[stack.length - 2];
  top.dismiss(below === undefined);
  below?.focusInside();
}

/** Registers `layer` as the newest open layer; returns the function that removes it. */
export function pushDismissLayer(layer: DismissLayer): () => void {
  if (stack.length === 0) document.addEventListener('keydown', onKeyDown, true);
  stack.push(layer);
  return () => {
    const at = stack.indexOf(layer);
    if (at >= 0) stack.splice(at, 1);
    if (stack.length === 0) document.removeEventListener('keydown', onKeyDown, true);
  };
}
