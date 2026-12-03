import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerBeforeFlushHook } from '../../lib/pendingSaveFlush';
import { useArchivePersonItem } from './useArchivePersonItem';

const toast = vi.hoisted(() => ({ showInfo: vi.fn(), showError: vi.fn() }));
vi.mock('../../components/ui/Toast', () => ({ useToast: () => toast }));

beforeEach(() => {
  toast.showInfo.mockClear();
  toast.showError.mockClear();
});

describe('useArchivePersonItem', () => {
  it('flushes open editors first, archives, then confirms with the title', async () => {
    const order: string[] = [];
    const off = registerBeforeFlushHook(() => void order.push('flush'), 'editor');
    const set = vi.fn(() => {
      order.push('archive');
      return true;
    });
    const { result } = renderHook(() => useArchivePersonItem(set));
    await result.current({ id: 'i1', title: 'Weekly 1:1' });
    off();
    expect(order).toEqual(['flush', 'archive']);
    expect(set).toHaveBeenCalledWith('i1', true);
    expect(toast.showInfo).toHaveBeenCalledWith('Archived', 'Weekly 1:1');
    expect(toast.showError).not.toHaveBeenCalled();
  });

  it('shows the error toast and no success when the change was not applied', async () => {
    const { result } = renderHook(() => useArchivePersonItem(() => false));
    await result.current({ id: 'i1', title: 'Weekly 1:1' });
    expect(toast.showError).toHaveBeenCalledWith('Could not archive', expect.stringMatching(/not being saved/));
    expect(toast.showInfo).not.toHaveBeenCalled();
  });
});
