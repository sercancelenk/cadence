/**
 * "Delete locked notes & reset" erases notes for good, so while the account password may still open them the dialog
 * says so and offers that first. What the reset itself does is not touched here.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '../../model';
import type { NotesUnlockApi } from '../../providers/NotesUnlockContext';
import { FORCE_RESET_PHRASE } from './noteLockTypes';

vi.mock('../../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));

import { NotesLockDialogs } from './NotesLockDialogs';
import { useNotesLock } from './useNotesLock';

const NO_WAY_BACK = /There is no recovery path for the Notes passphrase/;
const deleteLocked = vi.fn();
const unlock = { read: () => null, remember: vi.fn(), clear: vi.fn() } as unknown as NotesUnlockApi;

function Page({ data }: { data: AppData }) {
  const lock = useNotesLock({
    data,
    selected: undefined,
    decrypted: null,
    setDecrypted: vi.fn(),
    unlock,
    replaceNote: vi.fn(),
    setNotesLock: vi.fn(),
    update: vi.fn(),
    removeNote: vi.fn(),
    deleteLockedNotesAndLock: deleteLocked,
  } as unknown as Parameters<typeof useNotesLock>[0]);
  return (
    <>
      <button type="button" onClick={() => lock.setForceResetOpen(true)}>open reset</button>
      <NotesLockDialogs notes={[]} data={data} lock={lock} />
    </>
  );
}

function openReset(recovery: boolean) {
  const notesLock = { saltB64: 's', verifier: {}, ...(recovery ? { recovery: { saltB64: 'r' } } : {}) };
  render(<Page data={{ notes: [], notesLock } as unknown as AppData} />);
  fireEvent.click(screen.getByText('open reset'));
}
const confirmButton = () => screen.getByRole('button', { name: 'Delete locked notes & reset' }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  deleteLocked.mockClear();
});

describe('the forced reset of locked notes', () => {
  it('with a recovery: says the notes may still open, and leads to it without deleting', () => {
    openReset(true);
    expect(screen.queryByText(NO_WAY_BACK)).toBeNull();
    expect(screen.getByText(/You may not need to delete anything/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Recover with your account password' }));
    expect(screen.queryByPlaceholderText(FORCE_RESET_PHRASE)).toBeNull();
    expect(screen.getByRole('button', { name: 'Recover & unlock' })).toBeTruthy();
    expect(deleteLocked).not.toHaveBeenCalled();
  });

  it('without a recovery: the warning stays, and nothing else is offered', () => {
    openReset(false);
    expect(screen.getByText(NO_WAY_BACK)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Recover with your account password' })).toBeNull();
  });

  it.each([true, false])('still asks for the typed phrase (recovery: %s)', (recovery) => {
    openReset(recovery);
    expect(confirmButton().disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText(FORCE_RESET_PHRASE), { target: { value: FORCE_RESET_PHRASE } });
    expect(confirmButton().disabled).toBe(false);
  });
});
