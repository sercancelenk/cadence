import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShortcutsState } from '../../vite-env';
import { ShortcutsCheatSheetHost } from './ShortcutsCheatSheet';
import { openShortcutsSheet } from './shortcutsState';

const STATE: ShortcutsState = {
  platform: 'darwin',
  entries: [
    { id: 'quickNote', accelerator: 'Control+Alt+Command+J', enabled: true, status: 'registered' },
    { id: 'newTask', accelerator: 'Control+Alt+Command+T', enabled: true, status: 'unavailable' },
    { id: 'toggleCadence', accelerator: 'Control+Alt+Command+C', enabled: true, status: 'registered' },
    { id: 'todayFocus', accelerator: 'Control+Alt+Command+F', enabled: false, status: 'off' },
  ],
};

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{`${loc.pathname}${loc.hash}`}</span>;
}

function renderHost() {
  return render(
    <MemoryRouter initialEntries={['/notes']}>
      <ShortcutsCheatSheetHost />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('ShortcutsCheatSheet', () => {
  it('opens on the event and shows saved bindings with their status (macOS desktop)', async () => {
    (window as unknown as { cadence: unknown }).cadence = {
      windowChrome: { platform: 'darwin' },
      getShortcuts: vi.fn(async () => STATE),
      setShortcut: vi.fn(),
      onAppCommand: () => () => {},
    };
    renderHost();
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => openShortcutsSheet());
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(await screen.findByText('⌃⌥⌘J')).toBeTruthy();
    for (const h of ['Anywhere (background)', 'App', 'Editor', 'Planning']) expect(screen.getByText(h)).toBeTruthy();
    expect(screen.getByText(/In use by another app/)).toBeTruthy();
    expect(screen.getByText('⌘N')).toBeTruthy();
    expect(screen.getByText('1–4')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Change shortcuts…' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/settings#shortcuts');
  });

  it('web build: no background or menu rows, no Change button', () => {
    renderHost();
    act(() => openShortcutsSheet());
    expect(screen.queryByText('Anywhere (background)')).toBeNull();
    expect(screen.queryByText('New note')).toBeNull();
    expect(screen.getByText('Command palette')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change shortcuts…' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
