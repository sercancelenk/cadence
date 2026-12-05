import { useEffect, useState } from 'react';

/**
 * Hidden macOS title bar. The traffic lights sit inside the app's own top bar, so on macOS the
 * layout reserves room for them, except in native fullscreen where they are gone. Everywhere else
 * (browser, PWA, Windows, Linux) there is nothing to reserve and this module changes nothing.
 */

/** Set on <html> while the lights are on screen; every window-chrome CSS rule hangs off it. */
export const WINDOW_CHROME_ATTR = 'data-window-chrome';
export const WINDOW_CHROME_INSET = 'inset';

/** True when the traffic lights are drawn over the app: Electron on macOS, not in fullscreen. */
export function trafficLightsInsideApp(platform: string | undefined, isFullScreen: boolean): boolean {
  return platform === 'darwin' && !isFullScreen;
}

/** Tracks native fullscreen for the lifetime of the caller. `false` until the main process answers. */
function useNativeFullScreen(): boolean {
  const [isFullScreen, setIsFullScreen] = useState(false);
  useEffect(() => {
    const chrome = typeof window === 'undefined' ? undefined : window.cadence?.windowChrome;
    if (!chrome || chrome.platform !== 'darwin') return;
    let live = true;
    // Subscribe first, then read: a change between the two is never lost.
    const off = chrome.onFullScreenChange((v) => {
      if (live) setIsFullScreen(v);
    });
    chrome
      .isFullScreen()
      .then((v) => {
        if (live) setIsFullScreen(v === true);
      })
      .catch(() => {
        /* keep the last known state */
      });
    return () => {
      live = false;
      off();
    };
  }, []);
  return isFullScreen;
}

/** Whether the app must leave room for the traffic lights right now. */
export function useTrafficLightsInsideApp(): boolean {
  const isFullScreen = useNativeFullScreen();
  const platform = typeof window === 'undefined' ? undefined : window.cadence?.windowChrome?.platform;
  return trafficLightsInsideApp(platform, isFullScreen);
}

/** Mirrors the state onto <html> so plain CSS can react; removes it again on unmount. */
export function useWindowChromeAttribute(): boolean {
  const inside = useTrafficLightsInsideApp();
  useEffect(() => {
    if (!inside) return;
    const root = document.documentElement;
    root.setAttribute(WINDOW_CHROME_ATTR, WINDOW_CHROME_INSET);
    return () => root.removeAttribute(WINDOW_CHROME_ATTR);
  }, [inside]);
  return inside;
}
