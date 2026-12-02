import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  flush: vi.fn<() => Promise<void>>(),
  toast: { showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() },
}));
vi.mock('../AppDataContext', () => ({ useAppData: () => ({ flushPendingSave: h.flush }) }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => h.toast }));

import { UpdaterDialog } from './Settings';

afterEach(() => {
  cleanup();
  h.flush.mockReset();
  Object.values(h.toast).forEach((f) => f.mockReset());
  delete (window as unknown as { cadence?: unknown }).cadence;
});

async function openDownloaded(installUpdate: ReturnType<typeof vi.fn>) {
  let emit: ((e: { status: string; version?: string }) => void) | undefined;
  (window as unknown as { cadence: unknown }).cadence = {
    onUpdaterEvent: (cb: typeof emit) => {
      emit = cb;
      return () => undefined;
    },
    checkForUpdates: vi.fn(async () => ({ ok: true })),
    installUpdate,
  };
  render(<UpdaterDialog open onClose={() => undefined} />);
  await waitFor(() => expect(emit).toBeDefined());
  act(() => emit!({ status: 'downloaded', version: '9.9.9' }));
  return screen.findByRole('button', { name: /Install & restart/ });
}

describe('UpdaterDialog install', () => {
  it('does not start the install, and says why, when the latest edits could not be saved', async () => {
    h.flush.mockRejectedValue(new Error('disk full'));
    const installUpdate = vi.fn(async () => ({ ok: true }));
    fireEvent.click(await openDownloaded(installUpdate));
    await waitFor(() => expect(h.toast.showError).toHaveBeenCalledWith('Update not installed', expect.stringMatching(/could not be saved/)));
    expect(installUpdate).not.toHaveBeenCalled();
    // Can be retried.
    expect((screen.getByRole('button', { name: /Install & restart/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('installs once the edits are saved', async () => {
    h.flush.mockResolvedValue(undefined);
    const installUpdate = vi.fn(async () => ({ ok: true }));
    fireEvent.click(await openDownloaded(installUpdate));
    await waitFor(() => expect(installUpdate).toHaveBeenCalledTimes(1));
  });
});
