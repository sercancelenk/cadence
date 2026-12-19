import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TodoItem } from '../../model';
import { PlanningFocusStrip, type PlanningFocusStripProps } from './PlanningFocusStrip';

afterEach(cleanup);

const AT = '2026-10-24T10:00:00.000Z';
const LONG =
  'Write the quarterly migration plan for the reactive pipeline and send it to the platform team for review';

const item = (id: string, title: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({
    id,
    groupId: 'g1',
    title,
    status: 'todo',
    done: false,
    sortOrder: 1,
    createdAt: AT,
    updatedAt: AT,
    planInHub: true,
    planFocusToday: true,
    ...over,
  }) as TodoItem;

function strip(items: TodoItem[], over: Partial<PlanningFocusStripProps> = {}) {
  const props: PlanningFocusStripProps = {
    items,
    onToggleFocus: vi.fn(),
    onStatusChange: vi.fn(),
    onPreview: vi.fn(),
    onClearFocus: vi.fn(),
    ...over,
  };
  render(<PlanningFocusStrip {...props} />);
  return props;
}

/** jsdom has no layout: give the scroller the sizes a real browser would measure. */
function setScrollSizes(el: HTMLElement, { scrollWidth, clientWidth, scrollLeft }: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth });
  el.scrollLeft = scrollLeft;
  act(() => {
    fireEvent.scroll(el);
  });
}

const scroller = () => screen.getByRole('list', { name: 'Today focus tasks' });

describe('PlanningFocusStrip cards', () => {
  it('shows title, status, planning box and star only: no list name, no done checkbox', () => {
    strip([item('a', LONG, { planImportant: true, planUrgent: true })], {});
    const card = screen.getByRole('listitem');
    const c = within(card);
    expect(c.getByRole('button', { name: LONG })).toBeTruthy();
    expect((c.getByRole('combobox', { name: `Status for ${LONG}` }) as HTMLSelectElement).value).toBe('todo');
    expect(c.getByText('Do first')).toBeTruthy();
    expect(c.getByRole('button', { name: `Remove "${LONG}" from today focus` })).toBeTruthy();
    expect(c.queryByRole('checkbox')).toBeNull();
    expect(c.queryByRole('button', { name: /Mark .* done/ })).toBeNull();
    expect(c.queryByText('Work')).toBeNull();
    expect(c.getAllByRole('button')).toHaveLength(2);
  });

  it('clamps the title and keeps the full title in the tooltip', () => {
    strip([item('a', LONG)]);
    const title = screen.getByRole('button', { name: LONG });
    expect(title.className).toContain('planning-focus__card-title');
    expect(title.getAttribute('title')).toBe(LONG);
  });

  it('marks the planning box with its colour class; unclassified tasks read Unsorted', () => {
    strip([item('a', 'Alpha', { planImportant: false, planUrgent: true }), item('b', 'Beta')]);
    const [a, b] = screen.getAllByRole('listitem');
    expect(a.className).toContain('planning-focus__card--delegate');
    expect(within(a).getByText('Delegate')).toBeTruthy();
    expect(b.className).toContain('planning-focus__card--unsorted');
    expect(within(b).getByText('Unsorted')).toBeTruthy();
  });

  it('opens the preview from the title', () => {
    const props = strip([item('a', 'Alpha')]);
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(props.onPreview).toHaveBeenCalledWith('a');
  });

  it('changes status (Done included) from the status pill', () => {
    const props = strip([item('a', 'Alpha')]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Status for Alpha' }), { target: { value: 'done' } });
    expect(props.onStatusChange).toHaveBeenCalledWith('a', 'done');
    expect(props.onPreview).not.toHaveBeenCalled();
    expect(props.onToggleFocus).not.toHaveBeenCalled();
  });

  it('unpins with the star', () => {
    const props = strip([item('a', 'Alpha')]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove "Alpha" from today focus' }));
    expect(props.onToggleFocus).toHaveBeenCalledWith('a');
  });

  it('dims and strikes done and cancelled cards, not open ones', () => {
    strip([item('a', 'Alpha', { status: 'done' }), item('b', 'Beta', { status: 'cancelled' }), item('c', 'Gamma', { status: 'in_progress' })]);
    const [a, b, c] = screen.getAllByRole('listitem');
    expect(a.className).toContain('planning-focus__card--terminal');
    expect(b.className).toContain('planning-focus__card--terminal');
    expect(c.className).not.toContain('planning-focus__card--terminal');
    expect(within(c).getByRole('combobox').className).toContain('planning-focus__status--in_progress');
  });
});

describe('PlanningFocusStrip header', () => {
  it('keeps the count and Clear focus, with the helper text as a tooltip', () => {
    const props = strip([item('a', 'Alpha')]);
    const count = screen.getByText('1/10 pinned');
    expect(count.getAttribute('title')).toMatch(/Star tasks in the matrix/);
    fireEvent.click(screen.getByRole('button', { name: 'Clear focus' }));
    expect(props.onClearFocus).toHaveBeenCalledTimes(1);
  });

  it('shows the empty state unchanged when nothing is pinned', () => {
    strip([]);
    expect(screen.getByText('No focus tasks yet. Star up to 10 items you want to finish today.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear focus' })).toBeNull();
  });
});

describe('PlanningFocusStrip scrolling', () => {
  const three = () => [item('a', 'Alpha'), item('b', 'Beta'), item('c', 'Gamma')];

  it('shows no arrows when everything fits', () => {
    strip(three());
    setScrollSizes(scroller(), { scrollWidth: 600, clientWidth: 600, scrollLeft: 0 });
    expect(screen.queryByRole('button', { name: 'Scroll focus tasks left' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Scroll focus tasks right' })).toBeNull();
  });

  it('shows only the arrow for the direction that can still scroll', () => {
    strip(three());
    const el = scroller();
    setScrollSizes(el, { scrollWidth: 900, clientWidth: 400, scrollLeft: 0 });
    expect(screen.queryByRole('button', { name: 'Scroll focus tasks left' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Scroll focus tasks right' })).toBeTruthy();

    setScrollSizes(el, { scrollWidth: 900, clientWidth: 400, scrollLeft: 200 });
    expect(screen.getByRole('button', { name: 'Scroll focus tasks left' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Scroll focus tasks right' })).toBeTruthy();

    setScrollSizes(el, { scrollWidth: 900, clientWidth: 400, scrollLeft: 500 });
    expect(screen.getByRole('button', { name: 'Scroll focus tasks left' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Scroll focus tasks right' })).toBeNull();
  });

  it('the right arrow scrolls the strip forward', () => {
    strip(three());
    const el = scroller();
    setScrollSizes(el, { scrollWidth: 900, clientWidth: 400, scrollLeft: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Scroll focus tasks right' }));
    expect(el.scrollLeft).toBeGreaterThan(0);
  });

  it('turns a vertical wheel into horizontal scroll while the strip can move', () => {
    strip(three());
    const el = scroller();
    setScrollSizes(el, { scrollWidth: 900, clientWidth: 400, scrollLeft: 0 });
    const ev = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    expect(el.scrollLeft).toBe(120);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('lets the page scroll when the strip is at its end or does not overflow', () => {
    strip(three());
    const el = scroller();
    setScrollSizes(el, { scrollWidth: 900, clientWidth: 400, scrollLeft: 500 });
    const down = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    el.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    expect(el.scrollLeft).toBe(500);

    setScrollSizes(el, { scrollWidth: 900, clientWidth: 400, scrollLeft: 0 });
    const up = new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
    el.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(false);

    setScrollSizes(el, { scrollWidth: 400, clientWidth: 400, scrollLeft: 0 });
    const none = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    el.dispatchEvent(none);
    expect(none.defaultPrevented).toBe(false);
  });

  it('leaves a horizontal (trackpad) wheel to the browser', () => {
    strip(three());
    const el = scroller();
    setScrollSizes(el, { scrollWidth: 900, clientWidth: 400, scrollLeft: 0 });
    const ev = new WheelEvent('wheel', { deltaX: 80, deltaY: 10, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe('PlanningFocusStrip keyboard', () => {
  it('moves focus card to card with the arrow keys, Home and End', () => {
    strip([item('a', 'Alpha'), item('b', 'Beta'), item('c', 'Gamma')]);
    const alpha = screen.getByRole('button', { name: 'Alpha' });
    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Beta' }));
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(alpha);
    fireEvent.keyDown(alpha, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(alpha);
    fireEvent.keyDown(alpha, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Gamma' }));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    expect(document.activeElement).toBe(alpha);
  });

  it('moves from the star of one card to the title of the next', () => {
    strip([item('a', 'Alpha'), item('b', 'Beta')]);
    const star = screen.getByRole('button', { name: 'Remove "Alpha" from today focus' });
    star.focus();
    fireEvent.keyDown(star, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Beta' }));
  });

  it('leaves arrow keys on the status select to the select', () => {
    strip([item('a', 'Alpha'), item('b', 'Beta')]);
    const select = screen.getByRole('combobox', { name: 'Status for Alpha' });
    select.focus();
    fireEvent.keyDown(select, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(select);
  });
});
