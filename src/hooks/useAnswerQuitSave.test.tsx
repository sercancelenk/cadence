import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerFlushPendingSave, unregisterFlushPendingSave } from '../lib/pendingSaveFlush';
import { useAnswerQuitSave } from './useAnswerQuitSave';

describe('useAnswerQuitSave', () => {
  afterEach(() => {
    cleanup();
    unregisterFlushPendingSave();
    delete (window as { cadence?: unknown }).cadence;
  });

  it('answers at once without a workspace, leaves it to the workspace when there is one, and says when it is gone', () => {
    let quit!: () => void;
    const cadence = { onRequestFlush: (cb: () => void) => ((quit = cb), () => undefined), notifyFlushDone: vi.fn(), notifyFlushReady: vi.fn() };
    (window as { cadence?: unknown }).cadence = cadence;
    const view = renderHook(() => useAnswerQuitSave());
    expect(cadence.notifyFlushReady).toHaveBeenLastCalledWith(true);
    quit();
    expect(cadence.notifyFlushDone).toHaveBeenCalledWith({ saved: true });
    registerFlushPendingSave(async () => undefined);
    quit();
    expect(cadence.notifyFlushDone).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(cadence.notifyFlushReady).toHaveBeenLastCalledWith(false);
  });
});
