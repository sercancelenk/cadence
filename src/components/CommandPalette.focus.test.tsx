import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '../model';
import { normalizeData } from '../model';

vi.mock('../AppDataContext', () => ({
  useAppDataSelector: <T,>(selector: (d: AppData) => T): T => selector(normalizeData(null)),
}));

const { CommandPalette, CMD_PALETTE_OPEN_EVENT } = await import('./CommandPalette');

function mount() {
  return render(
    <MemoryRouter>
      <button type="button" onClick={() => window.dispatchEvent(new Event(CMD_PALETTE_OPEN_EVENT))}>
        Search
      </button>
      <CommandPalette />
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('CommandPalette focus return', () => {
  it('gives focus back to the Search button after Escape', () => {
    mount();
    const trigger = screen.getByRole('button', { name: 'Search' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeTruthy();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('gives focus back after a click on the backdrop', () => {
    mount();
    const trigger = screen.getByRole('button', { name: 'Search' });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('gives focus back to where Cmd+K was pressed', () => {
    mount();
    const trigger = screen.getByRole('button', { name: 'Search' });
    trigger.focus();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
