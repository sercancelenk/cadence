import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthLocalFirstNotice } from './AuthLocalFirstNotice';

function setElectron(on: boolean) {
  const w = window as unknown as { cadence?: unknown };
  if (on) w.cadence = { saveData: () => Promise.resolve({ ok: true }) };
  else delete w.cadence;
}

afterEach(() => {
  cleanup();
  setElectron(false);
});

const text = () => screen.getByLabelText('How Cadence accounts work').textContent ?? '';

describe('AuthLocalFirstNotice on the web', () => {
  it.each(['login', 'register', 'recover'] as const)('says plainly how the browser keeps the workspace (%s)', (variant) => {
    render(<AuthLocalFirstNotice variant={variant} />);
    const copy = text();
    expect(copy).toMatch(/stored in this browser/i);
    expect(copy).toMatch(/not encrypted/i);
    expect(copy).toMatch(/anyone who can use this browser profile can read it/i);
    expect(copy).toMatch(/clearing this site.s data in the browser removes your workspace/i);
    expect(copy).toMatch(/export a backup regularly/i);
    expect(copy).not.toMatch(/on this computer or browser/i);
  });

  it('says that the desktop app encrypts and this browser version does not', () => {
    render(<AuthLocalFirstNotice variant="register" />);
    expect(text()).toMatch(/desktop app encrypts your workspace/i);
    expect(text()).not.toMatch(/your password encrypts your data/i);
  });
});

describe('AuthLocalFirstNotice in the desktop app', () => {
  it('keeps the desktop copy unchanged', () => {
    setElectron(true);
    render(<AuthLocalFirstNotice variant="register" />);
    const copy = text();
    expect(copy).toMatch(/Local-first on this device/);
    expect(copy).toMatch(/stored on this computer or browser, not on our servers/);
    expect(copy).toMatch(/Your password encrypts your data on desktop/);
    expect(copy).not.toMatch(/not encrypted/i);
  });
});
