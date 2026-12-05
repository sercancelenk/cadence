import { useWindowChromeAttribute } from '../lib/windowChrome';

/**
 * Mounted once, first in the root. On macOS (not fullscreen) it marks <html> and renders a thin,
 * invisible drag strip at the top of the window, so every screen without the top bar (sign-in,
 * lock, loading, crash) can still move the window. It renders nothing elsewhere.
 * It must come first in the DOM: a later `no-drag` element cuts its hole out of the strip.
 */
export function WindowChrome() {
  const inside = useWindowChromeAttribute();
  if (!inside) return null;
  return <div className="window-drag-strip" aria-hidden="true" />;
}
