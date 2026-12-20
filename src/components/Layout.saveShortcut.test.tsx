import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ flush: vi.fn(() => Promise.resolve()) }));

vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => ({ flushPendingSave: h.flush }),
  usePersistStatus: () => ({ lastSaveError: null, dataLossSuspicion: null, clearSaveError: () => {} }),
}));
vi.mock('./TopBar', () => ({ TopBar: () => null }));
vi.mock('./AppSidebar', () => ({ AppSidebar: () => null }));
vi.mock('./MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('./BackToTopFab', () => ({ BackToTopFab: () => null }));

import { Layout } from './Layout';
import { claimSaveShortcut } from '../features/fileMode/fileModeSaveRoute';

function mount() {
  return render(
    <MemoryRouter initialEntries={['/x']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/x" element={<textarea aria-label="t" />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  h.flush.mockClear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('⌘S routing', () => {
  it('is "save now" when File mode is not on screen', () => {
    mount();
    fireEvent.keyDown(window, { key: 's', metaKey: true });
    expect(h.flush).toHaveBeenCalledTimes(1);
  });

  it('saves the file in File mode and does not also run "save now"', () => {
    const save = vi.fn();
    const release = claimSaveShortcut(save);
    mount();
    const ev = new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(save).toHaveBeenCalledTimes(1);
    expect(h.flush).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(true);
    release();
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(h.flush).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a stale release does not take ⌘S from a newer File mode', () => {
    const first = vi.fn();
    const second = vi.fn();
    const releaseFirst = claimSaveShortcut(first);
    const releaseSecond = claimSaveShortcut(second);
    releaseFirst();
    mount();
    fireEvent.keyDown(window, { key: 's', metaKey: true });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    releaseSecond();
  });
});
