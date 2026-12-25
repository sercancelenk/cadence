import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notes: [{}] as object[],
  saveError: null as object | null,
  dataExport: true,
  confirm: vi.fn(async (_o: { title: string }) => true),
  guard: null as ((id: string) => Promise<unknown>) | null,
}));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataSelector: (pick: (d: object) => unknown) => pick({ notes: h.notes, todoItems: [], items: [], people: [], teams: [] }),
  usePersistStatus: () => ({ lastSaveError: h.saveError, dataLossSuspicion: null }),
}));
vi.mock('../providers/AccountContext', () => ({
  registerSignOutGuard: (g: (id: string) => Promise<unknown>) => {
    h.guard = g;
    return () => {
      h.guard = null;
    };
  },
}));
vi.mock('../lib/features', () => ({ useFeatures: () => ({ features: { dataExport: h.dataExport } }) }));
vi.mock('./ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: h.confirm }) }));

import { WayBackReminder } from './WayBackReminder';

const wayBack = vi.fn();
const Where = () => <i data-testid="at">{useLocation().pathname + useLocation().hash}</i>;

async function show(at = '/notes') {
  render(
    <MemoryRouter initialEntries={[at]}>
      <WayBackReminder />
      <Where />
    </MemoryRouter>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(9_000);
  });
}
const banner = () => screen.queryByRole('status');

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(h, { notes: [{}], saveError: null, dataExport: true });
  h.confirm.mockReset().mockResolvedValue(true);
  wayBack.mockReset().mockResolvedValue({ ok: true, atRisk: true, codes: 'none', lastCopyAt: null });
  vi.stubGlobal('cadence', { accountWayBack: wayBack });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('WayBackReminder', () => {
  it('says what is at stake and leads to recovery codes', async () => {
    await show();
    expect(banner()?.textContent).toMatch(/forget your password.*cannot be opened again/i);
    fireEvent.click(screen.getByRole('button', { name: 'Create recovery codes' }));
    expect(screen.getByTestId('at').textContent).toBe('/settings#recovery-codes');
    expect(banner()).toBeNull();
  });

  it.each([
    ['there is a way back', () => wayBack.mockResolvedValue({ ok: true, atRisk: false, codes: 'saved', lastCopyAt: null })],
    ['the account is empty', () => void (h.notes = [])],
    ['a save just failed (that banner is more urgent)', () => void (h.saveError = {})],
    ['it cannot be told', () => wayBack.mockRejectedValue(new Error('x'))],
    ['this is the web app', () => vi.stubGlobal('cadence', undefined)],
  ])('stays away when %s', async (_why, arrange) => {
    arrange();
    await show();
    expect(banner()).toBeNull();
  });

  it('Later hides it for two weeks, for this account', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(banner()).toBeNull();
    cleanup();
    vi.setSystemTime(Date.now() + 13 * 86_400_000);
    await show();
    expect(banner()).toBeNull();
    cleanup();
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    await show();
    expect(banner()).not.toBeNull();
  });

  it('goes away by itself once codes or a backup exist', async () => {
    await show();
    wayBack.mockResolvedValue({ ok: true, atRisk: false, codes: 'saved', lastCopyAt: null });
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(banner()).toBeNull();
  });

  it('does not offer a backup where the policy forbids exports', async () => {
    h.dataExport = false;
    await show();
    expect(screen.queryByRole('button', { name: 'Back up' })).toBeNull();
    expect(banner()?.textContent).not.toMatch(/export a backup/i);
  });

  it('asks before a sign-out only when the password would be the last key, and never blocks on an error', async () => {
    await show();
    h.confirm.mockResolvedValue(false);
    expect(await h.guard!('u1')).toBe(false);
    expect(h.confirm).toHaveBeenCalledTimes(1);
    wayBack.mockResolvedValue({ ok: true, atRisk: false, codes: 'saved', lastCopyAt: null });
    expect(await h.guard!('u1')).toBe(true);
    wayBack.mockRejectedValue(new Error('x'));
    expect(await h.guard!('u1')).toBe(true);
    expect(h.confirm).toHaveBeenCalledTimes(1);
  });
});
