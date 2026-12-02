import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../providers/AccountContext', () => ({ useAccount: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../components/ui/Toast', () => ({
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() }),
}));

import { AppDataProvider } from '../providers/AppDataContext';
import { UpdaterDialog } from './Settings';

afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('UpdaterDialog install with a workspace that could not be loaded', () => {
  it.each(['unsupported-version', 'bad-key'])('installs the update (the way out of %s)', async (reason) => {
    let emit: ((e: { status: string; version?: string }) => void) | undefined;
    const installUpdate = vi.fn(async () => ({ ok: true }));
    const saveData = vi.fn();
    (window as unknown as { cadence: unknown }).cadence = {
      loadDataResult: vi.fn(async () => ({ ok: false, reason, error: 'cannot read', writeGeneration: 1 })),
      saveData,
      onUpdaterEvent: (cb: typeof emit) => {
        emit = cb;
        return () => undefined;
      },
      checkForUpdates: vi.fn(async () => ({ ok: true })),
      installUpdate,
    };
    render(
      <AppDataProvider>
        <UpdaterDialog open onClose={() => undefined} />
      </AppDataProvider>,
    );
    await waitFor(() => expect(emit).toBeDefined());
    act(() => emit!({ status: 'downloaded', version: '9.9.9' }));
    fireEvent.click(await screen.findByRole('button', { name: /Install & restart/ }));
    await waitFor(() => expect(installUpdate).toHaveBeenCalledTimes(1));
    expect(saveData).not.toHaveBeenCalled();
  });
});
