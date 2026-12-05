import { Profiler } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let userId = 'u1';
let gamesOn = true;
vi.mock('../../providers/AccountContext', () => ({ useAccount: () => ({ user: userId ? { id: userId } : null }) }));
vi.mock('../../lib/features', () => ({ useFeatures: () => ({ features: { games: gamesOn }, loading: false }) }));

import { BreakReminderCard } from './BreakReminderCard';
import { readBreakReminderPrefs, recordReminderShown, setBreakReminderEnabled, localDay } from './breakReminderPrefs';

const TIMING = { tickMs: 1_000, intervalMs: 5_000, quietMs: 3_000 };
const MIN = 60_000;

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function mount(path = '/notes', ui?: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      {ui}
      <BreakReminderCard timing={TIMING} />
    </MemoryRouter>,
  );
}

/** Types every second for `ms`, then stops. */
function typeFor(ms: number) {
  for (let t = 0; t < ms; t += 1_000) {
    fireEvent.keyDown(document.body, { key: 'a' });
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
  }
}
function idle(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const card = () => screen.queryByRole('status');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 5, 10, 0, 0));
  localStorage.clear();
  userId = 'u1';
  gamesOn = true;
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('BreakReminderCard', () => {
  it('renders nothing and starts no timer or listener when the reminder is off', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const setIv = vi.spyOn(window, 'setInterval');
    mount();
    typeFor(10_000);
    expect(card()).toBeNull();
    expect(setIv).not.toHaveBeenCalled();
    expect(add.mock.calls.filter(([t]) => t === 'keydown' || t === 'pointerdown')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('renders nothing and starts nothing when games are off, even if enabled earlier', () => {
    setBreakReminderEnabled('u1', true);
    gamesOn = false;
    const setIv = vi.spyOn(window, 'setInterval');
    mount();
    typeFor(10_000);
    idle(10_000);
    expect(card()).toBeNull();
    expect(setIv).not.toHaveBeenCalled();
  });

  it('shows the card after the interval of active work and a quiet pause', () => {
    setBreakReminderEnabled('u1', true);
    mount();
    typeFor(5_000);
    // typing continues through the interval: nothing appears while input is recent
    expect(card()).toBeNull();
    idle(3_000); // quiet window not yet satisfied at the first tick after the last key
    idle(1_000);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('You have been at it for a while. Time for a short break?');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(screen.getByRole('button', { name: 'Play a game' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off reminders' })).toBeTruthy();
  });

  it('typing through the interval shows nothing until a pause, and focus and caret stay put', () => {
    setBreakReminderEnabled('u1', true);
    const editor = document.createElement('textarea');
    editor.value = 'hello world';
    document.body.appendChild(editor);
    editor.focus();
    editor.setSelectionRange(3, 7);
    mount();
    typeFor(20_000); // far past the 5 s interval, still typing
    expect(card()).toBeNull();
    idle(4_000); // pause longer than the quiet window
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(editor);
    expect(editor.selectionStart).toBe(3);
    expect(editor.selectionEnd).toBe(7);
    expect(editor.value).toBe('hello world');
  });

  it('does not appear while a modal dialog is open, then appears once it closes', () => {
    setBreakReminderEnabled('u1', true);
    const dlg = document.createElement('div');
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    document.body.appendChild(dlg);
    mount();
    typeFor(5_000);
    idle(10_000);
    expect(card()).toBeNull();
    dlg.remove();
    idle(1_000);
    expect(card()).not.toBeNull();
  });

  it('does not appear on the games pages', () => {
    setBreakReminderEnabled('u1', true);
    mount('/games/sudoku');
    typeFor(5_000);
    idle(10_000);
    expect(card()).toBeNull();
  });

  it('shows at most one card per window at a time', () => {
    setBreakReminderEnabled('u1', true);
    mount();
    typeFor(5_000);
    idle(5_000);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(readBreakReminderPrefs('u1').shownToday).toBe(1);
    typeFor(10_000);
    idle(5_000);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(readBreakReminderPrefs('u1').shownToday).toBe(1);
  });

  it('counts the reminder and stops at the daily cap, also after a reload', () => {
    setBreakReminderEnabled('u1', true);
    const today = localDay(new Date());
    recordReminderShown('u1', today);
    recordReminderShown('u1', today);
    // "reload": a fresh mount reads the stored count
    const first = mount();
    typeFor(5_000);
    idle(5_000);
    expect(card()).not.toBeNull();
    expect(readBreakReminderPrefs('u1').shownToday).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    first.unmount();
    mount();
    typeFor(10_000);
    idle(10_000);
    expect(card()).toBeNull();
    expect(readBreakReminderPrefs('u1').shownToday).toBe(3);
  });

  it('starts a fresh count on a new day', () => {
    setBreakReminderEnabled('u1', true);
    localStorage.setItem(
      'cadence.breakReminder.v1:u1',
      JSON.stringify({ enabled: true, intervalMin: 60, day: '2026-12-04', shownToday: 3 }),
    );
    mount();
    typeFor(5_000);
    idle(5_000);
    expect(card()).not.toBeNull();
    expect(readBreakReminderPrefs('u1')).toMatchObject({ day: '2026-12-05', shownToday: 1 });
  });

  it('keeps the preference and the count per account', () => {
    setBreakReminderEnabled('u1', true);
    userId = 'u2';
    mount();
    typeFor(5_000);
    idle(10_000);
    expect(card()).toBeNull();
    expect(readBreakReminderPrefs('u2').shownToday).toBe(0);
  });

  it('a long hidden gap resets the counter instead of firing on wake', () => {
    setBreakReminderEnabled('u1', true);
    mount();
    typeFor(3_000); // 3 s of the 5 s interval
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    idle(MIN * 60); // lid closed for an hour
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    typeFor(1_000);
    idle(2_000); // 3 s since waking; with the 3 s from before the gap this would be 6 s and fire
    expect(card()).toBeNull();
  });

  it('Not now dismisses without turning anything off', () => {
    setBreakReminderEnabled('u1', true);
    mount();
    typeFor(5_000);
    idle(5_000);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(card()).toBeNull();
    expect(readBreakReminderPrefs('u1').enabled).toBe(true);
  });

  it('Turn off reminders dismisses and switches the preference off', () => {
    setBreakReminderEnabled('u1', true);
    mount();
    typeFor(5_000);
    idle(5_000);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off reminders' }));
    expect(card()).toBeNull();
    expect(readBreakReminderPrefs('u1').enabled).toBe(false);
    idle(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Play a game navigates to /games and dismisses', () => {
    setBreakReminderEnabled('u1', true);
    mount();
    typeFor(5_000);
    idle(5_000);
    fireEvent.click(screen.getByRole('button', { name: 'Play a game' }));
    expect(screen.getByTestId('where').textContent).toBe('/games');
    expect(card()).toBeNull();
  });

  it('dismisses by itself after 30 seconds', () => {
    setBreakReminderEnabled('u1', true);
    mount();
    typeFor(5_000);
    idle(5_000);
    expect(card()).not.toBeNull();
    idle(29_000);
    expect(card()).not.toBeNull();
    idle(1_500);
    expect(card()).toBeNull();
  });

  it('Escape closes it only when focus is inside the card', () => {
    setBreakReminderEnabled('u1', true);
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    mount();
    typeFor(5_000);
    idle(5_000);
    outside.focus();
    fireEvent.keyDown(outside, { key: 'Escape' });
    expect(card()).not.toBeNull();
    const notNow = screen.getByRole('button', { name: 'Not now' });
    notNow.focus();
    fireEvent.keyDown(notNow, { key: 'Escape' });
    expect(card()).toBeNull();
  });

  it('never takes focus when it appears', () => {
    setBreakReminderEnabled('u1', true);
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    mount();
    typeFor(5_000);
    idle(5_000);
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('runs one interval, passive input listeners, and removes everything on unmount', () => {
    setBreakReminderEnabled('u1', true);
    const setIv = vi.spyOn(window, 'setInterval');
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const view = mount();
    typeFor(5_000);
    idle(5_000);
    expect(setIv).toHaveBeenCalledTimes(1);
    const inputAdds = add.mock.calls.filter(([t]) => t === 'keydown' || t === 'pointerdown');
    expect(inputAdds).toHaveLength(2);
    for (const call of inputAdds) expect(call[2]).toMatchObject({ passive: true });
    view.unmount();
    const inputRemoves = remove.mock.calls.filter(([t]) => t === 'keydown' || t === 'pointerdown');
    expect(inputRemoves).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not re-render on keystrokes or quiet ticks', () => {
    setBreakReminderEnabled('u1', true);
    const onRender = vi.fn();
    render(
      <MemoryRouter initialEntries={['/games']}>
        <Profiler id="reminder" onRender={onRender}>
          <BreakReminderCard timing={TIMING} />
        </Profiler>
      </MemoryRouter>,
    );
    const before = onRender.mock.calls.length;
    typeFor(10_000); // many keystrokes and ticks; on the games route nothing may show
    expect(onRender.mock.calls.length).toBe(before);
  });

  it('stops when the preference is switched off while running', () => {
    setBreakReminderEnabled('u1', true);
    mount();
    typeFor(2_000);
    act(() => setBreakReminderEnabled('u1', false));
    idle(0);
    expect(vi.getTimerCount()).toBe(0);
    typeFor(10_000);
    idle(10_000);
    expect(card()).toBeNull();
  });
});
