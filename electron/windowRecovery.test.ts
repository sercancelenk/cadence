import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createWindowRecovery, MAX_RELOADS, WITHIN_MS } = require('./windowRecovery.cjs');

/** A window whose page is gone until it is loaded again. */
class Win extends EventEmitter {
  crashed = true;
  visible = true;
  destroyed = false;
  webContents = { isCrashed: () => this.crashed };
  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
}

describe('the main window after a crash', () => {
  let win: Win;
  let busy: boolean;
  let answer: () => Promise<{ response: number }>;
  const load = vi.fn((w: Win) => void (w.crashed = false));
  const ask = vi.fn(() => answer());
  const quit = vi.fn();
  const onReloaded = vi.fn();
  let recovery: { crashed: (w: Win, reason?: string) => void };
  const crash = async (reason = 'crashed') => {
    win.crashed = true;
    recovery.crashed(win, reason);
    await vi.advanceTimersByTimeAsync(0);
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    win = new Win();
    busy = false;
    answer = async () => ({ response: 0 });
    recovery = createWindowRecovery({ getWindow: () => win, load, isBusy: () => busy, ask, quit, onReloaded });
  });
  afterEach(() => vi.useRealTimers());

  it('is loaded again, but never from inside the event', async () => {
    recovery.crashed(win, 'crashed');
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(onReloaded).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it('is left alone after a clean exit, a page that cannot start, a closed window or one that is back already', async () => {
    await crash('clean-exit');
    await crash('launch-failed');
    win.destroyed = true;
    await crash();
    win.destroyed = false;
    recovery.crashed(win, 'oom');
    win.crashed = false;
    await vi.advanceTimersByTimeAsync(0);
    expect(load).not.toHaveBeenCalled();
    await crash('oom');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('waits for a quit or an import, and goes on when the quit was called off', async () => {
    busy = true;
    await crash();
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).not.toHaveBeenCalled();
    busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('asks instead of trying forever, and starts to count again after a while', async () => {
    for (let i = 0; i < MAX_RELOADS; i += 1) await crash();
    await crash();
    expect(load).toHaveBeenCalledTimes(MAX_RELOADS + 1);
    expect(ask).toHaveBeenCalledTimes(1);
    answer = async () => ({ response: 1 });
    await crash();
    await crash();
    expect(quit).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(WITHIN_MS);
    await crash();
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('a question that cannot be shown ends it: no endless round', async () => {
    answer = () => Promise.reject(new Error('no window'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < MAX_RELOADS; i += 1) await crash();
    await crash();
    await vi.advanceTimersByTimeAsync(WITHIN_MS);
    expect(load).toHaveBeenCalledTimes(MAX_RELOADS);
  });

  it('a hidden window is brought back unseen, and asks only once the user opens it', async () => {
    win.visible = false;
    for (let i = 0; i < MAX_RELOADS; i += 1) await crash();
    await crash();
    expect(ask).not.toHaveBeenCalled();
    win.visible = true;
    win.emit('show');
    await vi.advanceTimersByTimeAsync(0);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(MAX_RELOADS + 1);
  });

  it('a window that ends while its question waits does not stop the next one from coming back', async () => {
    win.visible = false;
    for (let i = 0; i <= MAX_RELOADS; i += 1) await crash();
    win.destroyed = true;
    win.emit('closed');
    win = new Win();
    await vi.advanceTimersByTimeAsync(WITHIN_MS);
    load.mockClear();
    await crash();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
