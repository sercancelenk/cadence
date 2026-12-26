import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ showSuccess: vi.fn(), showError: vi.fn() }));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('./ui/Toast', () => ({ useToast: () => toast }));

import { countWords, EarlierPasswordBanner, EarlierPasswordCard } from './EarlierPassword';

const NOTHING = { images: 0, files: 0, versions: 0 };
const CLOSED = { images: 3, files: 1, versions: 5 };
const look = vi.fn();
const open = vi.fn();
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const banner = () => screen.queryByText(/Your earlier password is needed for/);
async function showDialog() {
  render(<EarlierPasswordBanner />);
  await settle(16_000);
  fireEvent.click(button('Open them'));
}
const submit = () => fireEvent.submit(document.querySelector('form')!);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  toast.showSuccess.mockReset();
  look.mockReset().mockResolvedValue({ closed: { ...CLOSED, codes: true } });
  open.mockReset().mockResolvedValue({ ok: true, opened: CLOSED, left: NOTHING, failed: 0 });
  vi.stubGlobal('cadence', { accountEarlierPassword: look, accountOpenWithEarlierPassword: open });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('names what is closed in words', () => {
  expect(countWords(CLOSED)).toBe('3 images, 1 attached file and 5 earlier note versions');
  expect(countWords({ ...NOTHING, images: 1 })).toBe('1 image');
});

describe('the banner', () => {
  it.each([
    ['nothing is closed', () => look.mockResolvedValue({ closed: null })],
    ['it cannot be told', () => look.mockRejectedValue(new Error('x'))],
    ['this is the web app', () => vi.stubGlobal('cadence', undefined)],
  ])('and the card stay away when %s', async (_why, arrange) => {
    arrange();
    const { container } = render(
      <>
        <EarlierPasswordBanner />
        <EarlierPasswordCard />
      </>,
    );
    await settle(16_000);
    expect(container.textContent).toBe('');
  });

  it('waits two weeks after Later, then stays away; the card in Settings stays', async () => {
    render(<EarlierPasswordBanner />);
    await settle(16_000);
    expect(banner()?.textContent).toMatch('3 images, 1 attached file and 5 earlier note versions');
    fireEvent.click(button('Later'));
    expect(banner()).toBeNull();
    cleanup();
    vi.setSystemTime(Date.now() + 15 * 24 * 60 * 60 * 1000);
    render(<EarlierPasswordBanner />);
    await settle(16_000);
    fireEvent.click(button('Later'));
    cleanup();
    vi.setSystemTime(Date.now() + 400 * 24 * 60 * 60 * 1000);
    render(
      <>
        <EarlierPasswordBanner />
        <EarlierPasswordCard />
      </>,
    );
    await settle(16_000);
    expect(banner()).toBeNull();
    // The banner does not even look any more; that may mean reading every image.
    expect(look).toHaveBeenCalledTimes(3);
    expect(screen.getByText(/Closed under an earlier password/)).toBeTruthy();
  });
});

describe('the dialog', () => {
  it('sends the earlier password, says what opened and goes away', async () => {
    await showDialog();
    fireEvent.change(screen.getByLabelText('Earlier password'), { target: { value: 'before' } });
    look.mockResolvedValue({ closed: null });
    submit();
    await settle();
    expect(open).toHaveBeenCalledWith({ password: 'before' });
    expect(toast.showSuccess).toHaveBeenCalledWith('Opened: 3 images, 1 attached file and 5 earlier note versions', expect.any(String));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(banner()).toBeNull();
  });

  it('stays with the reason when the password is wrong or the call fails', async () => {
    await showDialog();
    open.mockResolvedValueOnce({ ok: false, error: 'This password does not open them. Nothing was changed.' }).mockRejectedValueOnce(new Error('x'));
    fireEvent.change(screen.getByLabelText('Earlier password'), { target: { value: 'wrong' } });
    submit();
    await settle();
    expect(screen.getByRole('alert').textContent).toBe('This password does not open them. Nothing was changed.');
    submit();
    await settle();
    expect(screen.getByRole('alert').textContent).toMatch(/Nothing was lost/);
    expect(toast.showSuccess).not.toHaveBeenCalled();
  });

  it('takes the recovery codes from then, all of them', async () => {
    await showDialog();
    fireEvent.click(button(/recovery codes from then/));
    submit();
    expect(screen.getByRole('alert').textContent).toMatch(/must be filled in/);
    const codes = Array.from({ length: 8 }, (_, i) => `ABCD-EFGH-JKMN-PQR${i + 2}`);
    fireEvent.paste(screen.getByLabelText('Recovery code 1'), { clipboardData: { getData: () => codes.join('\n') } });
    submit();
    await settle();
    expect(open).toHaveBeenCalledWith({ codes });
  });

  it('offers codes only when there are any, and stays open for a second password', async () => {
    look.mockResolvedValue({ closed: { ...CLOSED, codes: false } });
    await showDialog();
    expect(screen.queryByRole('button', { name: /recovery codes from then/ })).toBeNull();
    open.mockResolvedValue({ ok: true, opened: { ...NOTHING, images: 2 }, left: { ...NOTHING, images: 1 }, failed: 0, more: true });
    fireEvent.change(screen.getByLabelText('Earlier password'), { target: { value: 'one' } });
    submit();
    await settle();
    expect(screen.getByRole('alert').textContent).toMatch('under yet another password: 1 image.');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('says so when the password was right but something does not open, and asks no more', async () => {
    await showDialog();
    open.mockResolvedValue({ ok: true, opened: NOTHING, left: { ...NOTHING, images: 1 }, failed: 0, more: false });
    fireEvent.change(screen.getByLabelText('Earlier password'), { target: { value: 'one' } });
    submit();
    await settle();
    expect(toast.showSuccess).not.toHaveBeenCalled();
    expect(toast.showError).toHaveBeenCalledWith('Could not be opened: 1 image', expect.any(String));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cannot be closed while it works', async () => {
    await showDialog();
    let done!: (v: object) => void;
    open.mockReturnValue(new Promise((r) => (done = r)));
    fireEvent.change(screen.getByLabelText('Earlier password'), { target: { value: 'before' } });
    submit();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect((button('Opening…') as HTMLButtonElement).disabled).toBe(true);
    done({ ok: true, opened: CLOSED, left: NOTHING, failed: 0 });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
