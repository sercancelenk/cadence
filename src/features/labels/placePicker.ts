/** Where a floating panel goes, given what it hangs on and the room there is. Pure, so narrow windows are tested. */
export type PickerPlace = { left: number; maxHeight: number } & ({ top: number } | { bottom: number });
export type PickerAnchor = { left: number; top: number; bottom: number };

export const PICKER_MAX_HEIGHT = 380;
const MARGIN = 8;
const GAP = 6;
/** Less room than this is no room: the panel then stands where it fits, over its opener. */
const MIN_HEIGHT = 180;

/**
 * Below the opener when it fits there, else on the side with more room, never past the window or `bottomEdge` (the top of
 * the phone's tab bar). Above, it is held by its bottom, so it stays at the opener when a search makes it shorter.
 */
export function placePicker(
  anchor: PickerAnchor,
  size: { width: number; height: number },
  view: { width: number; height: number; bottomEdge: number },
): PickerPlace {
  const left = Math.max(MARGIN, Math.min(anchor.left, view.width - size.width - MARGIN));
  const wanted = Math.min(size.height, PICKER_MAX_HEIGHT);
  // An opener that is scrolled out of the window counts as standing at its edge.
  const bottom = Math.max(0, Math.min(anchor.bottom, view.bottomEdge));
  const top = Math.max(0, Math.min(anchor.top, view.bottomEdge));
  const below = view.bottomEdge - MARGIN - (bottom + GAP);
  const above = top - GAP - MARGIN;
  if (wanted <= below || (below >= above && below >= MIN_HEIGHT)) return { left, top: bottom + GAP, maxHeight: Math.min(PICKER_MAX_HEIGHT, below) };
  if (wanted <= above || above >= MIN_HEIGHT) {
    return { left, bottom: view.height - (top - GAP), maxHeight: Math.min(PICKER_MAX_HEIGHT, above) };
  }
  const maxHeight = Math.max(0, Math.min(PICKER_MAX_HEIGHT, view.bottomEdge - 2 * MARGIN));
  return { left, top: Math.max(MARGIN, view.bottomEdge - MARGIN - Math.min(wanted, maxHeight)), maxHeight };
}

/** The window as it is now, without what the phone's tab bar or keyboard covers. */
export function pickerView(): { width: number; height: number; bottomEdge: number } {
  const bar = document.querySelector('.mobile-tabbar')?.getBoundingClientRect();
  const seen = window.visualViewport;
  const edge = Math.min(window.innerHeight, seen ? seen.offsetTop + seen.height : Infinity, bar && bar.height > 0 ? bar.top : Infinity);
  return { width: window.innerWidth, height: window.innerHeight, bottomEdge: edge };
}
