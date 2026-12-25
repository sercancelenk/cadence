import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateRecoveryCodes } from '../lib/accountRecovery';

const account = vi.hoisted(() => ({ user: null as { id: string; email: string } | null }));
const recover = vi.hoisted(() => vi.fn(async (_opts: { email: string }) => ({ ok: true })));
const recoverKept = vi.hoisted(() => vi.fn(async (_opts: { email: string; newPassword: string }) => ({ ok: true })));
vi.mock('../providers/AccountContext', () => ({
  useAccount: () => ({ user: account.user, loading: false, recoverWithCodes: recover, recoverWithKeptCodes: recoverKept }),
}));

import { RecoverAccountPage } from './RecoverAccountPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  account.user = null;
});

function paste(el: HTMLElement, text: string) {
  fireEvent.paste(el, { clipboardData: { getData: () => text } });
}

describe('RecoverAccountPage', () => {
  it.each([
    ['/recover', false],
    ['/recover?from=lock', true],
  ])('for a signed-in user, %s shows the form: %s', (url, shown) => {
    account.user = { id: 'u1', email: 'me@example.com' };
    render(
      <MemoryRouter initialEntries={[url]}>
        <RecoverAccountPage />
      </MemoryRouter>,
    );
    expect(!!screen.queryByPlaceholderText('Code 3')).toBe(shown);
    expect(!!screen.queryByRole('link', { name: /back to the lock screen/i })).toBe(shown);
  });

  it('from the lock screen recovers only the open account: another one needs a sign-out, which asks about unsaved text', async () => {
    account.user = { id: 'u1', email: 'me@example.com' };
    render(
      <MemoryRouter initialEntries={['/recover?from=lock']}>
        <RecoverAccountPage />
      </MemoryRouter>,
    );
    const email = screen.getByLabelText('Email') as HTMLInputElement;
    expect(email.readOnly).toBe(true);
    fireEvent.change(email, { target: { value: 'someone-else@example.com' } });
    paste(screen.getByPlaceholderText('Code 1'), generateRecoveryCodes().join('\n'));
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'new-password-1' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'new-password-1' } });
    fireEvent.click(screen.getByRole('button', { name: /reset password/i }));
    await waitFor(() => expect(recover).toHaveBeenCalled());
    expect(recover.mock.calls[0]![0].email).toBe('me@example.com');
  });

  it('fills all eight fields when the codes are pasted into any one of them', () => {
    const codes = generateRecoveryCodes();
    render(
      <MemoryRouter>
        <RecoverAccountPage />
      </MemoryRouter>,
    );
    paste(screen.getByPlaceholderText('Code 3'), codes.join('\n'));
    const values = Array.from({ length: 8 }, (_, i) => (screen.getByPlaceholderText(`Code ${i + 1}`) as HTMLInputElement).value);
    expect(values).toEqual(codes);
  });

  it('leaves a paste of a single code to the field itself', () => {
    const codes = generateRecoveryCodes();
    render(
      <MemoryRouter>
        <RecoverAccountPage />
      </MemoryRouter>,
    );
    const notPrevented = fireEvent.paste(screen.getByPlaceholderText('Code 1'), { clipboardData: { getData: () => codes[0] } });
    expect(notPrevented).toBe(true);
    expect((screen.getByPlaceholderText('Code 2') as HTMLInputElement).value).toBe('');
  });

  it('says that the fields were filled, for people who cannot see the screen', () => {
    const codes = generateRecoveryCodes();
    render(
      <MemoryRouter>
        <RecoverAccountPage />
      </MemoryRouter>,
    );
    paste(screen.getByPlaceholderText('Code 1'), codes.join('\n'));
    expect(screen.getByRole('status').textContent).toMatch(/filled in all 8/i);
  });
});

describe('RecoverAccountPage with codes kept on this Mac', () => {
  it('uses them without typing, and typing them is one click away', async () => {
    vi.stubGlobal('cadence', { accountHasKeptCodes: async () => ({ kept: true }) });
    render(
      <MemoryRouter>
        <RecoverAccountPage />
      </MemoryRouter>,
    );
    const typeInstead = await screen.findByRole('button', { name: 'Type the codes instead' });
    expect(screen.queryByPlaceholderText('Code 1')).toBeNull();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'me@example.com' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'new-password-1' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'new-password-1' } });
    fireEvent.click(screen.getByRole('button', { name: /reset password/i }));
    await waitFor(() => expect(recoverKept).toHaveBeenCalledWith({ email: 'me@example.com', newPassword: 'new-password-1' }));
    fireEvent.click(typeInstead);
    expect(screen.getByPlaceholderText('Code 1')).toBeTruthy();
  });
});
