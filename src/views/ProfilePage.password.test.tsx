import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentWritesHeld } from '../lib/agentAccess/hold';

const app = {
  data: { profile: { displayName: 'Me', favoriteTeamIds: [] }, teams: [], people: [], notesLock: { recovery: {} } },
  updateUserProfile: vi.fn(),
  flushPendingSave: vi.fn(),
  lastSaveError: null,
  setNotesLock: vi.fn(() => true),
  refreshWriteGeneration: vi.fn(async () => {}),
};
const changePassword = vi.fn();
vi.mock('../AppDataContext', () => ({ useAppData: () => app }));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u', email: 'me@example.com' }, changePassword, hasElectronAccounts: true }) }));
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: async () => true }) }));
vi.mock('../lib/notesRecovery', () => ({ rewrapNotesRecovery: async () => ({ rewrapped: true, lock: { recovery: { moved: true } } }) }));

import { ProfilePage } from './ProfilePage';

async function change() {
  const { container } = render(<ProfilePage />, { wrapper: MemoryRouter });
  fireEvent.click(screen.getAllByRole('button', { name: /Change password/ })[0]!);
  const [old, next, again] = [...container.querySelectorAll('input[type="password"]')];
  fireEvent.change(old!, { target: { value: 'old-password' } });
  fireEvent.change(next!, { target: { value: 'new-password' } });
  fireEvent.change(again!, { target: { value: 'new-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  app.setNotesLock.mockReturnValue(true);
  changePassword.mockResolvedValue({ ok: true, recoveryInvalidated: true });
});
afterEach(cleanup);

describe('changing the password', () => {
  it('holds agent writes until the window knows the new write generation', async () => {
    const held: boolean[] = [];
    changePassword.mockImplementation(async () => (held.push(agentWritesHeld()), { ok: true }));
    app.refreshWriteGeneration.mockImplementation(async () => void held.push(agentWritesHeld()));
    await change();
    await screen.findByText('Password updated.');
    expect(held).toEqual([true, true]);
    expect(agentWritesHeld()).toBe(false);
    expect(app.setNotesLock).toHaveBeenCalledWith({ recovery: { moved: true } });
    expect(screen.queryByText(/still needs your previous account password/)).toBeNull();
  });

  it('lets agents go on after a refused change', async () => {
    changePassword.mockResolvedValue({ ok: false, error: 'Current password is incorrect.' });
    await change();
    await screen.findByText('Current password is incorrect.');
    expect(app.refreshWriteGeneration).not.toHaveBeenCalled();
    expect(agentWritesHeld()).toBe(false);
  });

  it('says that Notes recovery needs renewing when moving it was refused', async () => {
    app.setNotesLock.mockReturnValue(false);
    await change();
    await screen.findByText(/still needs your previous account password/);
  });
});
