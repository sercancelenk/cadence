import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const showError = vi.fn();
vi.mock('../ui/Toast', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError, showWarning: vi.fn(), showInfo: vi.fn() }),
}));

import { UpdateChannelChoice } from './UpdateChannelChoice';

type State = { ok: boolean; wantsBetas: boolean; stagedBeta: string | null; error?: string; reason?: string };
function setBridge(bridge: Record<string, unknown>) {
  (window as unknown as { cadence: unknown }).cadence = bridge;
}
afterEach(() => {
  cleanup();
  showError.mockReset();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

const radios = () => screen.getAllByRole('radio') as HTMLInputElement[];

describe('UpdateChannelChoice', () => {
  it('shows nothing without the desktop bridge', () => {
    setBridge({});
    const { container } = render(<UpdateChannelChoice />);
    expect(container.innerHTML).toBe('');
  });

  it('is a named group of two real radios with the stored choice ticked, and the backup line', async () => {
    setBridge({ getBetaChoice: async (): Promise<State> => ({ ok: true, wantsBetas: false, stagedBeta: null }) });
    render(<UpdateChannelChoice />);
    const group = await screen.findByRole('group', { name: 'Which updates to get' });
    expect(group.tagName).toBe('FIELDSET');
    const [stable, beta] = radios();
    expect(stable.checked).toBe(true);
    expect(beta.checked).toBe(false);
    expect(stable.name).toBe('update-channel');
    expect(beta.name).toBe('update-channel');
    expect(screen.getByLabelText('Stable versions only')).toBe(stable);
    expect(screen.getByLabelText('Stable and beta versions')).toBe(beta);
    expect(screen.getByText('A beta can have faults. Back up your data before you install one.')).toBeTruthy();
  });

  it('saves a change and shows what the main process kept', async () => {
    const set = vi.fn(async (wantsBetas: boolean): Promise<State> => ({ ok: true, wantsBetas, stagedBeta: null }));
    setBridge({ getBetaChoice: async () => ({ ok: true, wantsBetas: false, stagedBeta: null }), setBetaChoice: set });
    render(<UpdateChannelChoice />);
    await screen.findByRole('group');
    await act(async () => {
      fireEvent.click(radios()[1]);
    });
    expect(set).toHaveBeenCalledWith(true);
    expect(radios()[1].checked).toBe(true);
    await act(async () => {
      fireEvent.click(radios()[0]);
    });
    expect(set).toHaveBeenLastCalledWith(false);
    expect(radios()[0].checked).toBe(true);
  });

  it('a refused save leaves the old choice ticked and says so', async () => {
    const set = vi.fn(async (): Promise<State> => ({ ok: false, error: 'unreadable', wantsBetas: false, stagedBeta: null }));
    setBridge({ getBetaChoice: async () => ({ ok: true, wantsBetas: false, stagedBeta: null }), setBetaChoice: set });
    render(<UpdateChannelChoice />);
    await screen.findByRole('group');
    await act(async () => {
      fireEvent.click(radios()[1]);
    });
    expect(radios()[0].checked).toBe(true);
    expect(showError).toHaveBeenCalledWith('Could not update this setting.', undefined);
  });

  it('says plainly when a beta macOS already holds will still be installed', async () => {
    const set = vi.fn(async (): Promise<State> => ({ ok: true, wantsBetas: false, stagedBeta: '2026.12.110-beta.1' }));
    setBridge({ getBetaChoice: async () => ({ ok: true, wantsBetas: true, stagedBeta: null }), setBetaChoice: set });
    render(<UpdateChannelChoice />);
    await screen.findByRole('group');
    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => {
      fireEvent.click(radios()[0]);
    });
    expect(screen.getByRole('status').textContent).toBe(
      'December 2026 (beta) is already downloaded and will be installed when Cadence quits. This cannot be undone here; after it, only stable versions newer than it are offered.',
    );
  });

  it('reads the state again when a download reaches macOS later', async () => {
    let listener: ((e: { status: string }) => void) | null = null;
    let staged: string | null = null;
    setBridge({
      getBetaChoice: async () => ({ ok: true, wantsBetas: false, stagedBeta: staged }),
      onUpdaterEvent: (cb: (e: { status: string }) => void) => {
        listener = cb;
        return () => (listener = null);
      },
    });
    render(<UpdateChannelChoice />);
    await screen.findByRole('group');
    staged = '2026.12.110-beta.1';
    await act(async () => {
      listener?.({ status: 'downloaded' });
    });
    expect(screen.getByRole('status')).toBeTruthy();
  });
});
