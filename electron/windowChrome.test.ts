import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { windowChromeOptions, TRAFFIC_LIGHT_POSITION } = require('./windowChrome.cjs') as {
  windowChromeOptions: (platform: string) => Record<string, unknown>;
  TRAFFIC_LIGHT_POSITION: { x: number; y: number };
};

describe('windowChromeOptions', () => {
  it('hides the title bar on macOS and places the traffic lights', () => {
    expect(windowChromeOptions('darwin')).toEqual({
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 16, y: 21 },
    });
  });

  it('adds nothing on Windows, Linux or any other platform, so their native frame is unchanged', () => {
    for (const platform of ['win32', 'linux', 'freebsd', 'aix', 'sunos', 'openbsd', 'android', '']) {
      expect(windowChromeOptions(platform), platform).toEqual({});
    }
  });

  it('centres the 14px lights on the 56px top bar', () => {
    expect(TRAFFIC_LIGHT_POSITION.y + 14 / 2).toBe(56 / 2);
  });

  it('returns a fresh object, so a caller cannot mutate the shared position', () => {
    const a = windowChromeOptions('darwin') as { trafficLightPosition: { x: number } };
    a.trafficLightPosition.x = 999;
    expect(TRAFFIC_LIGHT_POSITION.x).toBe(16);
  });
});
