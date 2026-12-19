import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_STICKIES,
  forgetPinnedLocally,
  getStickiesState,
  pinNoteToDesktop,
  refreshPinnedStickies,
  resetStickiesStoreForTests,
  stickiesAvailable,
  unpinNoteFromDesktop,
} from './stickiesStore';
import { stickyPinActionState, STICKY_LIMIT_REASON, STICKY_LOCKED_REASON } from './useStickyPinAction';

let pinned: string[];
let api: Record<string, unknown>;

beforeEach(() => {
  resetStickiesStoreForTests();
  pinned = [];
  api = {
    windowChrome: { platform: 'darwin' },
    stickiesList: vi.fn(async () => ({ supported: true, pinned: [...pinned], max: MAX_STICKIES, visible: true })),
    stickiesPin: vi.fn(async ({ noteId }: { noteId: string }) => {
      if (pinned.length >= MAX_STICKIES) return { ok: false, error: 'limit' };
      pinned.push(noteId);
      return { ok: true };
    }),
    stickiesUnpin: vi.fn(async ({ noteId }: { noteId: string }) => {
      pinned = pinned.filter((id) => id !== noteId);
      return { ok: true };
    }),
  };
  (window as unknown as { cadence: unknown }).cadence = api;
});
afterEach(() => {
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('stickiesAvailable', () => {
  it('is true only on macOS with the preload calls', () => {
    expect(stickiesAvailable()).toBe(true);
    api.windowChrome = { platform: 'win32' };
    expect(stickiesAvailable()).toBe(false);
    api.windowChrome = { platform: 'darwin' };
    delete api.stickiesPin;
    expect(stickiesAvailable()).toBe(false);
  });
});

describe('pin and unpin', () => {
  it('pins, reads the list back from main, and unpins', async () => {
    expect(await pinNoteToDesktop({ id: 'a', locked: false })).toEqual({ ok: true });
    expect(getStickiesState().pinned).toEqual(['a']);
    expect(await unpinNoteFromDesktop('a')).toEqual({ ok: true });
    expect(getStickiesState().pinned).toEqual([]);
  });

  it('never sends a locked note to main', async () => {
    expect(await pinNoteToDesktop({ id: 'secret', locked: true })).toEqual({ ok: false, error: 'locked' });
    expect(api.stickiesPin).not.toHaveBeenCalled();
  });

  it('refuses a ninth note before asking main', async () => {
    pinned = ['1', '2', '3', '4', '5', '6', '7', '8'];
    await refreshPinnedStickies();
    expect(await pinNoteToDesktop({ id: '9', locked: false })).toEqual({ ok: false, error: 'limit' });
    expect(api.stickiesPin).not.toHaveBeenCalled();
  });

  it('keeps the last known list when main cannot answer, and reports a failed pin', async () => {
    pinned = ['a'];
    await refreshPinnedStickies();
    api.stickiesList = vi.fn(async () => {
      throw new Error('gone');
    });
    api.stickiesPin = vi.fn(async () => {
      throw new Error('gone');
    });
    expect(await pinNoteToDesktop({ id: 'b', locked: false })).toEqual({ ok: false, error: 'failed' });
    expect(getStickiesState().pinned).toEqual(['a']);
  });

  it('forgetPinnedLocally drops only the named ids', async () => {
    pinned = ['a', 'b'];
    await refreshPinnedStickies();
    forgetPinnedLocally(['a']);
    expect(getStickiesState().pinned).toEqual(['b']);
  });
});

describe('stickyPinActionState', () => {
  it('offers unpin for a pinned note, even a locked one', () => {
    expect(stickyPinActionState({ id: 'a', locked: true }, ['a'], false)).toMatchObject({
      pinned: true,
      label: 'Unpin from desktop',
      disabled: false,
    });
  });

  it('disables pin for a locked note, an archived note and at the limit, with the reason as tooltip', () => {
    expect(stickyPinActionState({ id: 'a', locked: true }, [], false)).toMatchObject({ disabled: true, tooltip: STICKY_LOCKED_REASON });
    expect(stickyPinActionState({ id: 'a', locked: false }, [], true)).toMatchObject({ disabled: true });
    const full = ['1', '2', '3', '4', '5', '6', '7', '8'];
    expect(stickyPinActionState({ id: 'a', locked: false }, full, false)).toMatchObject({ disabled: true, tooltip: STICKY_LIMIT_REASON });
    expect(stickyPinActionState({ id: 'a', locked: false }, full.slice(1), false)).toMatchObject({
      disabled: false,
      label: 'Pin to desktop',
    });
  });
});
