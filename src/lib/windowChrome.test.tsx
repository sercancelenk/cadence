import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WindowChrome } from '../components/WindowChrome';
import { trafficLightsInsideApp, WINDOW_CHROME_ATTR } from './windowChrome';

type Chrome = NonNullable<NonNullable<Window['cadence']>['windowChrome']>;

function installChrome(platform: string, initialFullScreen = false) {
  let push: (v: boolean) => void = () => {};
  const off = vi.fn();
  const chrome: Chrome = {
    platform,
    isFullScreen: vi.fn().mockResolvedValue(initialFullScreen),
    onFullScreenChange: vi.fn((cb: (v: boolean) => void) => {
      push = cb;
      return off;
    }),
  };
  window.cadence = { windowChrome: chrome } as unknown as NonNullable<Window['cadence']>;
  return { chrome, off, push: (v: boolean) => push(v) };
}

const attr = () => document.documentElement.getAttribute(WINDOW_CHROME_ATTR);
const flush = () => act(async () => { await Promise.resolve(); });

afterEach(() => {
  cleanup();
  delete window.cadence;
});

describe('trafficLightsInsideApp', () => {
  it('is true only on macOS outside fullscreen', () => {
    expect(trafficLightsInsideApp('darwin', false)).toBe(true);
    expect(trafficLightsInsideApp('darwin', true)).toBe(false);
    expect(trafficLightsInsideApp('win32', false)).toBe(false);
    expect(trafficLightsInsideApp('linux', false)).toBe(false);
    expect(trafficLightsInsideApp(undefined, false)).toBe(false);
  });
});

describe('<WindowChrome />', () => {
  it('does nothing in a plain browser (no Electron bridge)', () => {
    const { container } = render(<WindowChrome />);
    expect(container.querySelector('.window-drag-strip')).toBeNull();
    expect(attr()).toBeNull();
  });

  it('does nothing in an older Electron build whose preload has no windowChrome', () => {
    window.cadence = {} as unknown as NonNullable<Window['cadence']>;
    const { container } = render(<WindowChrome />);
    expect(container.querySelector('.window-drag-strip')).toBeNull();
    expect(attr()).toBeNull();
  });

  it.each(['win32', 'linux'])('does nothing on %s and never subscribes to fullscreen', (platform) => {
    const { chrome } = installChrome(platform);
    const { container } = render(<WindowChrome />);
    expect(container.querySelector('.window-drag-strip')).toBeNull();
    expect(attr()).toBeNull();
    expect(chrome.onFullScreenChange).not.toHaveBeenCalled();
  });

  it('marks <html> and renders the drag strip on macOS', async () => {
    installChrome('darwin');
    const { container } = render(<WindowChrome />);
    await flush();
    expect(container.querySelector('.window-drag-strip')).not.toBeNull();
    expect(attr()).toBe('inset');
  });

  it('follows enter, leave, enter fullscreen with no stale state', async () => {
    const h = installChrome('darwin');
    const { container } = render(<WindowChrome />);
    await flush();
    const strip = () => container.querySelector('.window-drag-strip');
    act(() => h.push(true));
    expect(attr()).toBeNull();
    expect(strip()).toBeNull();
    act(() => h.push(false));
    expect(attr()).toBe('inset');
    expect(strip()).not.toBeNull();
    act(() => h.push(true));
    expect(attr()).toBeNull();
  });

  it('starts collapsed when the window is already fullscreen', async () => {
    installChrome('darwin', true);
    render(<WindowChrome />);
    await flush();
    expect(attr()).toBeNull();
  });

  it('removes the attribute and unsubscribes on unmount', async () => {
    const h = installChrome('darwin');
    const { unmount } = render(<WindowChrome />);
    await flush();
    expect(attr()).toBe('inset');
    unmount();
    expect(attr()).toBeNull();
    expect(h.off).toHaveBeenCalledTimes(1);
  });

  it('keeps the last state when the main process cannot answer', async () => {
    const h = installChrome('darwin');
    (h.chrome.isFullScreen as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('gone'));
    render(<WindowChrome />);
    await flush();
    expect(attr()).toBe('inset');
  });
});
