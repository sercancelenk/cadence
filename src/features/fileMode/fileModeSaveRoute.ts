/**
 * ⌘S has one owner at a time. While File mode is on screen it saves the open file; everywhere else it is
 * Layout's "save now" (flushPendingSave). Layout asks here first, so one key press never does both.
 */
let handler: (() => void) | null = null;

/** File mode registers its save while mounted; the returned function unregisters exactly that handler. */
export function claimSaveShortcut(fn: () => void): () => void {
  handler = fn;
  return () => {
    if (handler === fn) handler = null;
  };
}

/** Runs File mode's save when it owns ⌘S. Returns whether it did (then the caller does nothing else). */
export function routeSaveShortcut(): boolean {
  if (!handler) return false;
  handler();
  return true;
}
