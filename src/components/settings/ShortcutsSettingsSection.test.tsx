import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShortcutPatch, ShortcutsState } from '../../vite-env';

const confirmMock = vi.hoisted(() => ({ answer: true, calls: 0 }));
vi.mock('../ui/ConfirmProvider', () => ({
  useConfirm: () => ({
    confirm: async () => {
      confirmMock.calls += 1;
      return confirmMock.answer;
    },
    prompt: async () => null,
  }),
}));

import { ShortcutsSettingsSection } from './ShortcutsSettingsSection';
import { isShortcutRecording } from '../../features/shortcuts/shortcutsState';

const DEFAULT_STATE: ShortcutsState = {
  platform: 'darwin',
  entries: [
    { id: 'quickNote', accelerator: 'Control+Alt+Command+N', enabled: true, status: 'registered' },
    { id: 'newTask', accelerator: 'Control+Alt+Command+T', enabled: true, status: 'unavailable' },
    { id: 'toggleCadence', accelerator: 'Control+Alt+Command+C', enabled: true, status: 'registered' },
    { id: 'todayFocus', accelerator: 'Control+Alt+Command+F', enabled: false, status: 'off' },
    { id: 'goTodos', accelerator: 'CommandOrControl+1', enabled: true },
  ],
};

let state: ShortcutsState;
let setShortcut: ReturnType<typeof vi.fn>;
let resetShortcuts: ReturnType<typeof vi.fn>;

function apply(patch: ShortcutPatch): ShortcutsState {
  return {
    ...state,
    entries: state.entries.map((e) => {
      if (e.id !== patch.id) return e;
      const def = DEFAULT_STATE.entries.find((d) => d.id === e.id)!;
      return {
        ...e,
        ...(patch.accelerator === null ? { accelerator: def.accelerator } : {}),
        ...(typeof patch.accelerator === 'string' ? { accelerator: patch.accelerator } : {}),
        ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      };
    }),
  };
}

beforeEach(() => {
  state = structuredClone(DEFAULT_STATE);
  confirmMock.answer = true;
  confirmMock.calls = 0;
  setShortcut = vi.fn(async (patch: ShortcutPatch) => {
    state = apply(patch);
    return state;
  });
  resetShortcuts = vi.fn(async () => {
    state = structuredClone(DEFAULT_STATE);
    return state;
  });
  (window as unknown as { cadence: unknown }).cadence = {
    windowChrome: { platform: 'darwin' },
    getShortcuts: vi.fn(async () => state),
    setShortcut,
    resetShortcuts,
    onAppCommand: () => () => {},
  };
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

async function renderLoaded() {
  render(<ShortcutsSettingsSection />);
  await screen.findByText('Anywhere (background)');
}

function recorder(label: string) {
  return screen.getByRole('button', { name: new RegExp(`shortcut for ${label}`) });
}

describe('ShortcutsSettingsSection (macOS desktop)', () => {
  it('lists every group and shows the background status', async () => {
    await renderLoaded();
    for (const h of ['Anywhere (background)', 'App', 'Editor', 'Planning']) expect(screen.getByText(h)).toBeTruthy();
    expect(screen.getByText('In use by another app')).toBeTruthy();
    expect(recorder('Quick note').textContent).toBe('⌃⌥⌘N');
    // Built-in rows are shown but cannot be changed.
    expect(screen.getByText('Command palette')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /shortcut for Command palette/ })).toBeNull();
  });

  it('records a new combination and saves it', async () => {
    await renderLoaded();
    const btn = recorder('Quick note');
    fireEvent.click(btn);
    expect(btn.textContent).toBe('Press keys…');
    expect(isShortcutRecording()).toBe(true);
    fireEvent.keyDown(btn, { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    expect(btn.textContent).toBe('⌃…');
    await act(async () => {
      fireEvent.keyDown(btn, { key: 'j', code: 'KeyJ', ctrlKey: true, altKey: true, metaKey: true });
    });
    expect(setShortcut).toHaveBeenCalledWith({ id: 'quickNote', accelerator: 'Control+Alt+Command+J' });
    await waitFor(() => expect(recorder('Quick note').textContent).toBe('⌃⌥⌘J'));
    expect(isShortcutRecording()).toBe(false);
  });

  it('Esc cancels without saving', async () => {
    await renderLoaded();
    const btn = recorder('Go to To-dos');
    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: 'Escape', code: 'Escape' });
    expect(setShortcut).not.toHaveBeenCalled();
    expect(btn.textContent).toBe('⌘1');
    expect(isShortcutRecording()).toBe(false);
  });

  it('Backspace resets the shortcut to its default', async () => {
    state = apply({ id: 'goTodos', accelerator: 'Command+Shift+1' });
    await renderLoaded();
    const btn = recorder('Go to To-dos');
    expect(btn.textContent).toBe('⇧⌘1');
    fireEvent.click(btn);
    await act(async () => {
      fireEvent.keyDown(btn, { key: 'Backspace', code: 'Backspace' });
    });
    expect(setShortcut).toHaveBeenCalledWith({ id: 'goTodos', accelerator: null });
    await waitFor(() => expect(recorder('Go to To-dos').textContent).toBe('⌘1'));
  });

  it('refuses a duplicate or reserved combination before asking main', async () => {
    await renderLoaded();
    const btn = recorder('Go to To-dos');
    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: 'k', code: 'KeyK', metaKey: true });
    expect(setShortcut).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Command palette');

    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: 'q', code: 'KeyQ', metaKey: true });
    expect(setShortcut).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('reserved');

    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: 'n', code: 'KeyN', altKey: true });
    expect(setShortcut).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('⌘ or ⌃');
  });

  it('shows main’s refusal and the saved value it reads back', async () => {
    setShortcut.mockImplementationOnce(async () => ({ ok: false, error: 'reserved', ...state }));
    await renderLoaded();
    const btn = recorder('Quick note');
    fireEvent.click(btn);
    await act(async () => {
      fireEvent.keyDown(btn, { key: 'x', code: 'KeyX', ctrlKey: true, altKey: true, metaKey: true });
    });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('This shortcut is reserved by the system or a Cadence menu.'));
    expect(recorder('Quick note').textContent).toBe('⌃⌥⌘N');
  });

  it('switches a background shortcut on and off', async () => {
    await renderLoaded();
    const toggles = screen.getAllByRole('checkbox');
    // One switch per background shortcut: Quick note, New task, Show/hide Cadence, Today focus, sticky notes.
    expect(toggles).toHaveLength(5);
    const todayFocus = toggles[3] as HTMLInputElement;
    expect(todayFocus.checked).toBe(false);
    await act(async () => {
      fireEvent.click(todayFocus);
    });
    expect(setShortcut).toHaveBeenCalledWith({ id: 'todayFocus', enabled: true });
    await waitFor(() => expect((screen.getAllByRole('checkbox')[3] as HTMLInputElement).checked).toBe(true));
  });

  it('Reset all asks first, then puts the defaults back', async () => {
    state = apply({ id: 'goTodos', accelerator: 'Command+Shift+1' });
    await renderLoaded();
    confirmMock.answer = false;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset all' }));
    });
    expect(confirmMock.calls).toBe(1);
    expect(resetShortcuts).not.toHaveBeenCalled();
    confirmMock.answer = true;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset all' }));
    });
    expect(resetShortcuts).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(recorder('Go to To-dos').textContent).toBe('⌘1'));
  });

  it('clears the recording flag when it unmounts mid-recording', async () => {
    render(<ShortcutsSettingsSection />);
    await screen.findByText('Anywhere (background)');
    fireEvent.click(recorder('Quick note'));
    expect(isShortcutRecording()).toBe(true);
    cleanup();
    expect(isShortcutRecording()).toBe(false);
  });
});

describe('ShortcutsSettingsSection without the bridge (web)', () => {
  it('lists the built-in shortcuts read-only', () => {
    delete (window as unknown as { cadence?: unknown }).cadence;
    render(<ShortcutsSettingsSection />);
    expect(screen.queryByText('Anywhere (background)')).toBeNull();
    expect(screen.getByText('Command palette')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /shortcut for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset all' })).toBeNull();
    expect(screen.getByText(/change them in the desktop app/)).toBeTruthy();
  });
});
