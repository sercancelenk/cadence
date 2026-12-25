import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  confirm: vi.fn(async (_o: { title: string }) => true),
  sync: vi.fn(async () => undefined),
  toast: { showSuccess: vi.fn(), showError: vi.fn(), showWarning: vi.fn() },
}));
vi.mock('../AppDataContext', () => ({ useAppDataActions: () => ({ syncFromDisk: h.sync }) }));
vi.mock('./ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: h.confirm }) }));
vi.mock('./ui/Toast', () => ({ useToast: () => h.toast }));

import { UnfinishedImportBanner } from './UnfinishedImportBanner';

const zip = { id: 'a', kind: 'zip', name: 'january.zip', startedAt: '2026-12-20T09:00:00.000Z' };
const finish = vi.fn();
const forget = vi.fn();
const show = async (...imports: object[]) => {
  vi.stubGlobal('cadence', { backupImportUnfinished: async () => ({ imports }), backupImportFinish: finish, backupImportForget: forget });
  render(<UnfinishedImportBanner />);
  await act(async () => {});
};
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const banner = () => screen.queryByRole('status');

beforeEach(() => {
  vi.clearAllMocks();
  h.confirm.mockResolvedValue(true);
  finish.mockReset().mockResolvedValue({ ok: true, attachmentsRestored: 40, attachmentsFailed: 0 });
  forget.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('UnfinishedImportBanner', () => {
  it('shows nothing when there is nothing to finish, or in a browser', async () => {
    await show();
    expect(banner()).toBeNull();
    cleanup();
    vi.stubGlobal('cadence', undefined);
    render(<UnfinishedImportBanner />);
    expect(banner()).toBeNull();
  });

  it('finishes the import, looks again for what was missing, and goes away', async () => {
    await show(zip);
    expect(banner()!.textContent).toContain('Importing january.zip was cut off.');
    await press('Finish the import');
    expect(finish).toHaveBeenCalledWith({ id: 'a' });
    expect(h.toast.showSuccess).toHaveBeenCalledWith('Import finished', expect.stringContaining('40'));
    expect(h.sync).toHaveBeenCalledTimes(1);
    expect(banner()).toBeNull();
  });

  it('asks for the backup when it is not where it was; cancelling keeps the offer', async () => {
    finish.mockImplementation(async (p: { choose?: boolean }) => (p.choose ? { ok: false, canceled: true } : { ok: false, reason: 'file', error: 'Moved.' }));
    await show(zip);
    await press('Finish the import');
    expect(h.confirm.mock.calls[0][0].title).toBe('Where is january.zip?');
    expect(finish).toHaveBeenLastCalledWith({ id: 'a', choose: true });
    expect(h.toast.showError).not.toHaveBeenCalled();
    expect(banner()).not.toBeNull();
  });

  it('says what did not work and keeps the offer', async () => {
    finish.mockResolvedValue({ ok: false, reason: 'gone', error: 'The snapshot is no longer there.' });
    await show({ ...zip, kind: 'snapshot', name: 'x.json' });
    await press('Finish the restore');
    expect(h.toast.showError).toHaveBeenCalledWith('The restore was not finished', 'The snapshot is no longer there.');
    expect(banner()).not.toBeNull();
  });

  it('"Later" only hides it; "Leave it" asks first and then stops offering', async () => {
    await show(zip, { ...zip, id: 'b', name: 'february.zip' });
    h.confirm.mockResolvedValue(false);
    await press('Leave it');
    expect(forget).not.toHaveBeenCalled();
    h.confirm.mockResolvedValue(true);
    await press('Leave it');
    expect(forget).toHaveBeenCalledWith({ id: 'a' });
    expect(banner()!.textContent).toContain('february.zip');
    await press('Later');
    expect(banner()).toBeNull();
    expect(forget).toHaveBeenCalledTimes(1);
  });
});
