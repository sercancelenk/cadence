import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppCommandEvent } from '../../vite-env';
import { QUICK_ADD_OPEN_EVENT, type QuickAddOpenDetail } from '../../lib/quickAddEvents';

const session = vi.hoisted(() => ({ phase: 'open' as 'open' | 'locked' | 'loading' }));
vi.mock('../../providers/AuthContext', () => ({ useSession: () => ({ phase: session.phase }) }));

import { runAppCommand, useAppCommands } from './useAppCommands';
import { SHORTCUTS_SHEET_OPEN_EVENT, setShortcutRecording } from './shortcutsState';

let listener: ((event: AppCommandEvent) => void) | null;
let unsubscribe: ReturnType<typeof vi.fn>;

beforeEach(() => {
  session.phase = 'open';
  listener = null;
  unsubscribe = vi.fn();
  (window as unknown as { cadence: unknown }).cadence = {
    onAppCommand: (cb: (event: AppCommandEvent) => void) => {
      listener = cb;
      return unsubscribe;
    },
  };
});
afterEach(() => {
  cleanup();
  setShortcutRecording(false);
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('runAppCommand', () => {
  const deps = () => ({ navigate: vi.fn(), openQuickAdd: vi.fn(), openShortcutsSheet: vi.fn() });

  it('maps every app menu id to its action', () => {
    const cases: Array<[string, (d: ReturnType<typeof deps>) => void]> = [
      ['newNote', (d) => expect(d.openQuickAdd).toHaveBeenCalledWith('note')],
      ['newTaskInApp', (d) => expect(d.openQuickAdd).toHaveBeenCalledWith('task')],
      ['newTask', (d) => expect(d.openQuickAdd).toHaveBeenCalledWith('task')],
      ['goTodos', (d) => expect(d.navigate).toHaveBeenCalledWith('/todos')],
      ['goAgenda', (d) => expect(d.navigate).toHaveBeenCalledWith('/agenda')],
      ['goPlanning', (d) => expect(d.navigate).toHaveBeenCalledWith('/planning')],
      ['goNotes', (d) => expect(d.navigate).toHaveBeenCalledWith('/notes')],
      ['openSettings', (d) => expect(d.navigate).toHaveBeenCalledWith('/settings')],
      ['showShortcuts', (d) => expect(d.openShortcutsSheet).toHaveBeenCalledTimes(1)],
    ];
    for (const [id, check] of cases) {
      const d = deps();
      expect(runAppCommand(id, d), id).toBe(true);
      check(d);
    }
  });

  it('ignores unknown or malformed ids', () => {
    for (const id of ['quickNote', 'toggleCadence', '', undefined, 42, { id: 'goNotes' }]) {
      const d = deps();
      expect(runAppCommand(id, d)).toBe(false);
      expect(d.navigate).not.toHaveBeenCalled();
      expect(d.openQuickAdd).not.toHaveBeenCalled();
      expect(d.openShortcutsSheet).not.toHaveBeenCalled();
    }
  });
});

describe('useAppCommands', () => {
  function setup(initial = '/') {
    const seen: string[] = [];
    const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[initial]}>{children}</MemoryRouter>;
    const { unmount, rerender } = renderHook(
      () => {
        useAppCommands();
        seen.push(useLocation().pathname);
      },
      { wrapper },
    );
    return { seen, unmount, rerender };
  }

  it('navigates, opens quick add and the cheat sheet from menu commands', () => {
    const { seen } = setup();
    const quickAdd = vi.fn();
    const sheet = vi.fn();
    window.addEventListener(QUICK_ADD_OPEN_EVENT, quickAdd);
    window.addEventListener(SHORTCUTS_SHEET_OPEN_EVENT, sheet);

    act(() => listener!({ id: 'goPlanning' }));
    expect(seen.at(-1)).toBe('/planning');
    act(() => listener!({ id: 'newNote' }));
    expect((quickAdd.mock.calls[0]![0] as CustomEvent<QuickAddOpenDetail>).detail).toEqual({ mode: 'note' });
    act(() => listener!({ id: 'showShortcuts' }));
    expect(sheet).toHaveBeenCalledTimes(1);

    window.removeEventListener(QUICK_ADD_OPEN_EVENT, quickAdd);
    window.removeEventListener(SHORTCUTS_SHEET_OPEN_EVENT, sheet);
  });

  it('does nothing while the session is not open', () => {
    session.phase = 'locked';
    const { seen } = setup('/notes');
    const quickAdd = vi.fn();
    window.addEventListener(QUICK_ADD_OPEN_EVENT, quickAdd);
    act(() => listener!({ id: 'goPlanning' }));
    act(() => listener!({ id: 'newTask' }));
    expect(seen.at(-1)).toBe('/notes');
    expect(quickAdd).not.toHaveBeenCalled();
    window.removeEventListener(QUICK_ADD_OPEN_EVENT, quickAdd);
  });

  it('does nothing while Settings records a shortcut', () => {
    const { seen } = setup('/settings');
    setShortcutRecording(true);
    act(() => listener!({ id: 'goTodos' }));
    expect(seen.at(-1)).toBe('/settings');
    setShortcutRecording(false);
    act(() => listener!({ id: 'goTodos' }));
    expect(seen.at(-1)).toBe('/todos');
  });

  it('unsubscribes on unmount, and is a no-op without the bridge', () => {
    const { unmount } = setup();
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    delete (window as unknown as { cadence?: unknown }).cadence;
    expect(() => setup().unmount()).not.toThrow();
  });
});
