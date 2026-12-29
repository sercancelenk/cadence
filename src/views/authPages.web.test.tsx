import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const account = vi.hoisted(() => ({
  user: null,
  loading: false,
  pendingReauth: null,
  accountsUnreadable: false,
  refresh: vi.fn(() => Promise.resolve()),
  hasLegacyData: false,
  login: () => Promise.resolve({ ok: true }),
  register: () => Promise.resolve({ ok: true }),
  recoverWithCodes: () => Promise.resolve({ ok: true }),
  refreshLegacyHint: () => Promise.resolve(),
}));

vi.mock('../AccountContext', () => ({ useAccount: () => account }));
vi.mock('../providers/AccountContext', () => ({ useAccount: () => account }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ showWarning: () => {} }) }));

import { LoginPage } from './LoginPage';
import { RegisterPage } from './RegisterPage';
import { RecoverAccountPage } from './RecoverAccountPage';
import { landingPageHref } from '../components/AuthBrandHeader';

function setElectron(on: boolean) {
  const w = window as unknown as { cadence?: unknown };
  if (on) w.cadence = { saveData: () => Promise.resolve({ ok: true }) };
  else delete w.cadence;
}

function mount(Page: () => JSX.Element | null) {
  return render(
    <MemoryRouter>
      <Page />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  setElectron(false);
  document.title = 'Cadence';
});
afterEach(() => {
  cleanup();
  setElectron(false);
});

const pages = [
  { name: 'Sign in', Page: LoginPage, label: 'Password', title: 'Sign in · Cadence' },
  { name: 'Create account', Page: RegisterPage, label: 'Password (8+ characters)', title: 'Create account · Cadence' },
  { name: 'Recover account', Page: RecoverAccountPage, label: 'New password', title: 'Recover account · Cadence' },
];

describe.each(pages)('$name page', ({ Page, label, title }) => {
  it('gives the password input its accessible name, and the Show button its own', () => {
    mount(Page);
    const input = screen.getByLabelText(label);
    expect(input.tagName).toBe('INPUT');
    expect(input.getAttribute('type')).toBe('password');
    const show = screen.getByRole('button', { name: 'Show' });
    expect(show.closest('label')).toBeNull();
    expect(show.getAttribute('aria-controls')).toBe(input.id);
  });

  it('shows the Cadence name and logo on the web and sets the tab title', () => {
    mount(Page);
    expect(screen.getByText('Cadence', { selector: '.auth-brand__name' })).toBeTruthy();
    expect(document.querySelector('.auth-brand__logo')).not.toBeNull();
    expect(document.title).toBe(title);
  });

  it('shows no brand header and leaves the window title alone in the desktop app', () => {
    setElectron(true);
    document.title = 'Cadence';
    mount(Page);
    expect(document.querySelector('.auth-brand')).toBeNull();
    expect(document.title).toBe('Cadence');
  });
});

describe('accounts that could not be read', () => {
  it('are not "no account": the sign-in page says so and reads them again', () => {
    account.accountsUnreadable = true;
    try {
      mount(LoginPage);
      expect(screen.getByRole('alert').textContent).toContain('could not be read just now');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(account.refresh).toHaveBeenCalledTimes(1);
    } finally {
      account.accountsUnreadable = false;
    }
  });
});

describe('landingPageHref', () => {
  it('is the folder above the app base on GitHub Pages', () => {
    expect(landingPageHref('/cadence/app/')).toBe('/cadence/');
    expect(landingPageHref('/cadence/app')).toBe('/cadence/');
  });

  it('is absent at a site root or with the desktop relative base', () => {
    expect(landingPageHref('/')).toBeNull();
    expect(landingPageHref('./')).toBeNull();
  });
});
