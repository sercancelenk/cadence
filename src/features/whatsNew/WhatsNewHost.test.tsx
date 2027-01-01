import { act, cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDITING_QUIET_MS, isCalmMoment, QUIET_MS, type CalmInput } from './calm';
import type { ReleaseNote } from './releaseNotes';

const persist = { lastSaveError: null as unknown, dataLossSuspicion: null as unknown };
vi.mock('../../providers/AppDataContext', () => ({ usePersistStatus: () => persist }));

const NOTES: ReleaseNote[] = [
  { version: '2027.1.110', beta: false, released: null, body: 'New things.' },
  { version: '2026.12.106', beta: false, released: '2026-12-31', body: 'Older things.' },
];
vi.mock('./notesSource', () => ({ loadCandidates: vi.fn(async () => NOTES) }));

const { WhatsNewHost, START_DELAY_MS } = await import('./WhatsNewHost');

const calm: CalmInput = { visible: true, focused: true, dialogOpen: false, dataProblem: false, msSinceInput: QUIET_MS, editing: false };

describe('a calm moment', () => {
  it('needs a shown, focused window with no dialog, no data problem and no recent input', () => {
    expect(isCalmMoment(calm)).toBe(true);
    expect(isCalmMoment({ ...calm, visible: false })).toBe(false);
    expect(isCalmMoment({ ...calm, focused: false })).toBe(false);
    expect(isCalmMoment({ ...calm, dialogOpen: true })).toBe(false);
    expect(isCalmMoment({ ...calm, dataProblem: true })).toBe(false);
    expect(isCalmMoment({ ...calm, msSinceInput: QUIET_MS - 1 })).toBe(false);
    expect(isCalmMoment({ ...calm, editing: true })).toBe(false);
    expect(isCalmMoment({ ...calm, editing: true, msSinceInput: EDITING_QUIET_MS })).toBe(true);
  });

  it('is only looked for inside the unlocked, loaded workspace (after the PIN lock, sign-in and data load)', () => {
    const app = readFileSync(join(__dirname, '../../App.tsx'), 'utf8');
    const routes = app.slice(app.indexOf('function AppRoutes()'));
    expect(routes).toContain('<WhatsNewHost />');
    // AppRoutes renders only under <AuthGate> (the PIN lock) and <Boot> (data ready) in the signed-in shell.
    expect(app).toMatch(/<AuthGate>[\s\S]*<Boot \/>[\s\S]*<\/AuthGate>/);
    expect(app.indexOf('<WhatsNewHost />')).toBe(app.lastIndexOf('<WhatsNewHost />'));
  });
});

describe("What's new opening by itself", () => {
  let getWhatsNew: ReturnType<typeof vi.fn>;
  let markWhatsNewSeen: ReturnType<typeof vi.fn>;
  let visibility: DocumentVisibilityState;
  let focused: boolean;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    persist.lastSaveError = null;
    persist.dataLossSuspicion = null;
    visibility = 'visible';
    focused = true;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    getWhatsNew = vi.fn(async () => ({ ok: true, version: '2027.1.110', seen: '2026.12.96' }));
    markWhatsNewSeen = vi.fn(async () => ({ ok: true, seen: '2027.1.110' }));
    window.cadence = { getWhatsNew, markWhatsNewSeen } as unknown as typeof window.cadence;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (window as { cadence?: unknown }).cadence;
  });

  const waitFor = (ms: number) => act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  const settle = async () => {
    // The lazy modules load outside the fake clock.
    for (let i = 0; i < 20; i += 1) await waitFor(250);
  };

  it('opens once the workspace is calm, marks the version first, newest notes open', async () => {
    render(<WhatsNewHost />);
    expect(getWhatsNew).not.toHaveBeenCalled();
    await waitFor(START_DELAY_MS);
    await settle();
    await vi.waitFor(() => expect(screen.getByRole('dialog', { name: "What's new in Cadence" })).toBeTruthy());
    expect(markWhatsNewSeen).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 3, name: '2027.1.110' })).toBeTruthy();
  });

  it('waits while the window is hidden (menu bar, opened by an assistant) or not focused', async () => {
    visibility = 'hidden';
    focused = false;
    render(<WhatsNewHost />);
    await waitFor(START_DELAY_MS);
    await settle();
    await waitFor(30_000);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(markWhatsNewSeen).not.toHaveBeenCalled();
    visibility = 'visible';
    await waitFor(30_000);
    expect(screen.queryByRole('dialog')).toBeNull();
    focused = true;
    await settle();
    await vi.waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
  });

  it('does not open over another dialog (the welcome tour) or a data problem banner', async () => {
    const tour = document.createElement('div');
    tour.setAttribute('role', 'dialog');
    document.body.appendChild(tour);
    persist.dataLossSuspicion = { current: {}, previous: {} };
    const { rerender } = render(<WhatsNewHost />);
    await waitFor(START_DELAY_MS);
    await settle();
    await waitFor(30_000);
    expect(markWhatsNewSeen).not.toHaveBeenCalled();
    tour.remove();
    await waitFor(30_000);
    expect(markWhatsNewSeen).not.toHaveBeenCalled();
    persist.dataLossSuspicion = null;
    rerender(<WhatsNewHost />); // as the persist status store does when the banner goes
    await settle();
    await vi.waitFor(() => expect(markWhatsNewSeen).toHaveBeenCalledTimes(1));
  });

  it('waits for a pause in typing', async () => {
    const field = document.createElement('textarea');
    document.body.appendChild(field);
    field.focus();
    render(<WhatsNewHost />);
    await waitFor(START_DELAY_MS);
    await settle();
    for (let i = 0; i < 10; i += 1) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
      await waitFor(5_000);
    }
    expect(markWhatsNewSeen).not.toHaveBeenCalled();
    await waitFor(EDITING_QUIET_MS + 2_000);
    await vi.waitFor(() => expect(markWhatsNewSeen).toHaveBeenCalledTimes(1));
    field.remove();
  });

  it('opens nothing when the mark cannot be stored, cannot be read, or nothing is new', async () => {
    markWhatsNewSeen.mockResolvedValue({ ok: false });
    const first = render(<WhatsNewHost />);
    await waitFor(START_DELAY_MS);
    await settle();
    await waitFor(10_000);
    expect(markWhatsNewSeen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    first.unmount();

    getWhatsNew.mockResolvedValue({ ok: false, version: '2027.1.110' });
    const second = render(<WhatsNewHost />);
    await waitFor(START_DELAY_MS);
    await settle();
    expect(markWhatsNewSeen).toHaveBeenCalledTimes(1);
    second.unmount();

    getWhatsNew.mockResolvedValue({ ok: true, version: '2027.1.110', seen: '2027.1.110' });
    render(<WhatsNewHost />);
    await waitFor(START_DELAY_MS);
    await settle();
    expect(markWhatsNewSeen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does nothing in the web edition (no desktop bridge)', async () => {
    delete (window as { cadence?: unknown }).cadence;
    render(<WhatsNewHost />);
    await waitFor(START_DELAY_MS);
    await settle();
    expect(getWhatsNew).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stops when the workspace locks before it opened (the host is unmounted), and opens nothing then', async () => {
    const { unmount } = render(<WhatsNewHost />);
    await waitFor(START_DELAY_MS / 2);
    unmount();
    await waitFor(START_DELAY_MS);
    await settle();
    expect(getWhatsNew).not.toHaveBeenCalled();
    expect(markWhatsNewSeen).not.toHaveBeenCalled();
  });
});
