'use strict';

/**
 * Window-frame options for the main BrowserWindow, decided from the platform alone.
 *
 * macOS hides the native title bar: the traffic lights sit inside the app's own top bar
 * (56px, `--topbar-h`), which is the drag handle. Windows and Linux keep the native frame
 * exactly as before, so they get no extra options at all.
 *
 * The lights are 3 round buttons about 14px high; y puts their centre on the bar's
 * centre line (28px). x is the left inset. The renderer reserves the matching width in
 * `--window-lights-reserve` (src/styles/tokens.css): keep the two in step.
 */
const TRAFFIC_LIGHT_POSITION = Object.freeze({ x: 16, y: 21 });

function windowChromeOptions(platform) {
  if (platform !== 'darwin') return {};
  return {
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: TRAFFIC_LIGHT_POSITION.x, y: TRAFFIC_LIGHT_POSITION.y },
  };
}

module.exports = { windowChromeOptions, TRAFFIC_LIGHT_POSITION };
