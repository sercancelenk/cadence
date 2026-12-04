import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipLayer } from './TooltipLayer';
import { TOOLTIP_ANCHOR_CHECK_MS } from './tooltipGeometry';
import {
  TOOLTIP_GRACE_MS,
  TOOLTIP_HIDE_EXPANDED_ATTR,
  TOOLTIP_SHOW_DELAY_MS,
  TOOLTIP_STASH_ATTR,
} from './tooltipController';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren(); // hand-built hosts too, even when a test failed before removing its own
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const bubble = () => document.querySelector('[role="tooltip"]');
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const flushObservers = () => act(async () => void (await Promise.resolve()));
const over = (el: Element, init: PointerEventInit = {}) => fireEvent.pointerOver(el, { pointerType: 'mouse', ...init });
const key = (k: string, target: Element = document.body) => fireEvent.keyDown(target, { key: k });
const focusVisible = (el: Element) =>
  vi.spyOn(el, 'matches').mockImplementation((sel: string) => sel === ':focus-visible');
const showFor = (el: Element) => {
  over(el);
  advance(TOOLTIP_SHOW_DELAY_MS);
};
const stashed = () => document.querySelectorAll(`[${TOOLTIP_STASH_ATTR}]`).length;

describe('no tooltips while a pointer button is held', () => {
  it('ignores pointerover with a button down, and resumes after the release', () => {
    render(
      <>
        <TooltipLayer />
        <button title="A">a</button>
      </>,
    );
    const btn = screen.getByRole('button');
    over(btn, { buttons: 1 });
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('A');
    fireEvent.pointerUp(btn);
    over(btn, { buttons: 0 });
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('A');
  });

  it('a press cancels the pending show and nothing shows while dragging over titled elements', () => {
    render(
      <>
        <TooltipLayer />
        <button title="A">a</button>
        <button title="B">b</button>
      </>,
    );
    const [a, b] = screen.getAllByRole('button');
    over(a);
    fireEvent.pointerDown(a, { buttons: 1 });
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    expect(bubble()).toBeNull();
    over(b, { buttons: 1 });
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    expect(bubble()).toBeNull();
    expect(stashed()).toBe(0);
    expect(a.getAttribute('title')).toBe('A');
    expect(b.getAttribute('title')).toBe('B');
  });

  it('hides a shown tooltip on press and recovers from a lost pointerup', () => {
    render(
      <>
        <TooltipLayer />
        <button title="A">a</button>
        <button title="B">b</button>
      </>,
    );
    const [a, b] = screen.getAllByRole('button');
    showFor(a);
    fireEvent.pointerDown(a, { buttons: 1 });
    expect(bubble()).toBeNull();
    advance(TOOLTIP_GRACE_MS + 10);
    // the button was released outside the window: no pointerup, but the next hover reports buttons: 0
    over(b, { buttons: 0 });
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('B');
  });

  const twoButtons = () => {
    render(
      <>
        <TooltipLayer />
        <button title="A">a</button>
        <button title="B">b</button>
      </>,
    );
    return screen.getAllByRole('button');
  };

  it('a lost pointerup never blocks a keyboard focus tooltip (Tab right after)', () => {
    const [a, b] = twoButtons();
    fireEvent.pointerDown(a, { buttons: 1 }); // released outside the window / eaten by a native menu: no pointerup
    key('Tab');
    focusVisible(b);
    fireEvent.focusIn(b);
    expect(bubble()?.textContent).toBe('B');
  });

  it('native drag (dragstart, no pointerup, dragend): nothing while dragging, then hover works normally', () => {
    const [a, b] = twoButtons();
    fireEvent.pointerDown(a, { buttons: 1 });
    fireEvent.dragStart(a);
    over(b, { buttons: 1 });
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    expect(bubble()).toBeNull();
    fireEvent.dragEnd(a);
    advance(TOOLTIP_GRACE_MS);
    over(document.body);
    over(b);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('B');
    expect(stashed()).toBe(1);
  });

  it('window blur after a press leaves both hover and keyboard tooltips working', () => {
    const [a, b] = twoButtons();
    fireEvent.pointerDown(a, { buttons: 1 });
    fireEvent.blur(window);
    advance(TOOLTIP_GRACE_MS);
    over(b);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('B');
    key('Tab');
    focusVisible(a);
    fireEvent.focusIn(a);
    expect(bubble()?.textContent).toBe('A');
  });

  it('a held pointer dragged over the page closes a keyboard tooltip and drops a pending show', () => {
    const [a, b] = twoButtons();
    key('Tab');
    focusVisible(a);
    fireEvent.focusIn(a);
    expect(bubble()?.textContent).toBe('A');
    over(b, { buttons: 1 });
    expect(bubble()).toBeNull();
    expect(a.getAttribute('title')).toBe('A');
    advance(TOOLTIP_GRACE_MS);
    over(document.body);
    over(a); // pending
    over(b, { buttons: 1 });
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    expect(bubble()).toBeNull();
  });
});

describe('opt-in suppression for non-menu popup triggers', () => {
  it('hides while expanded only for triggers carrying the opt-in attribute', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Account" aria-expanded="true" {...{ [TOOLTIP_HIDE_EXPANDED_ATTR]: '' }}>
          a
        </button>
        <button title="Inline" aria-expanded="true">
          i
        </button>
        <button title="Closed" aria-expanded="false" {...{ [TOOLTIP_HIDE_EXPANDED_ATTR]: '' }}>
          c
        </button>
      </>,
    );
    const [account, inline, closed] = screen.getAllByRole('button');
    showFor(account);
    expect(bubble()).toBeNull();
    expect(account.getAttribute('title')).toBe('Account');
    showFor(inline);
    expect(bubble()?.textContent).toBe('Inline');
    showFor(closed);
    expect(bubble()?.textContent).toBe('Closed');
  });

  it('closes a shown tooltip when the opt-in trigger expands (keyboard), restoring the title', async () => {
    function Trigger() {
      const [open, setOpen] = useState(false);
      return (
        <button title="Account" aria-expanded={open} {...{ [TOOLTIP_HIDE_EXPANDED_ATTR]: '' }} onClick={() => setOpen((o) => !o)}>
          a
        </button>
      );
    }
    render(
      <>
        <TooltipLayer />
        <Trigger />
      </>,
    );
    const btn = screen.getByRole('button');
    showFor(btn);
    expect(bubble()?.textContent).toBe('Account');
    act(() => btn.click());
    await flushObservers();
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('Account');
    expect(stashed()).toBe(0);
  });
});

describe('title changes made by React while the title is stashed', () => {
  function Host({ title }: { title: string | undefined }) {
    return <button title={title}>icon</button>;
  }
  const mount = (title: string | undefined) => {
    const utils = render(
      <>
        <TooltipLayer />
        <Host title={title} />
      </>,
    );
    const rerender = (next: string | undefined) =>
      utils.rerender(
        <>
          <TooltipLayer />
          <Host title={next} />
        </>,
      );
    return { btn: screen.getByRole('button'), rerender };
  };

  it('stashes as an empty title, so the native tip (and an ancestor tip) is suppressed', () => {
    const { btn } = mount('Save');
    showFor(btn);
    expect(btn.getAttribute('title')).toBe('');
    expect(btn.getAttribute(TOOLTIP_STASH_ATTR)).toBe('Save');
  });

  it('same title on re-render: no write, the tooltip stays', async () => {
    const { btn, rerender } = mount('Save');
    showFor(btn);
    const records: MutationRecord[] = [];
    const mo = new MutationObserver((r) => records.push(...r));
    mo.observe(btn, { attributes: true });
    rerender('Save');
    await flushObservers();
    records.push(...mo.takeRecords());
    mo.disconnect();
    expect(records).toHaveLength(0);
    expect(bubble()?.textContent).toBe('Save');
    expect(btn.getAttribute('title')).toBe('');
  });

  it('new title: the bubble updates, the title is re-stashed, and hide restores the new value', async () => {
    const { btn, rerender } = mount('Save');
    showFor(btn);
    rerender('Saved');
    await flushObservers();
    expect(bubble()?.textContent).toBe('Saved');
    expect(btn.getAttribute('title')).toBe('');
    expect(btn.getAttribute(TOOLTIP_STASH_ATTR)).toBe('Saved');
    rerender('Saved again');
    await flushObservers();
    expect(bubble()?.textContent).toBe('Saved again');
    over(document.body);
    expect(btn.getAttribute('title')).toBe('Saved again');
    expect(stashed()).toBe(0);
  });

  it('title prop removed: hides, the attribute stays absent, nothing is stashed or restored', async () => {
    const { btn, rerender } = mount('Save');
    showFor(btn);
    rerender(undefined);
    await flushObservers();
    expect(bubble()).toBeNull();
    expect(btn.hasAttribute('title')).toBe(false);
    expect(stashed()).toBe(0);
    expect(btn.hasAttribute('aria-label')).toBe(false);
    expect(btn.hasAttribute('aria-description')).toBe(false);
  });

  it('title removed and the pointer leaves before the observer delivers: still not restored', () => {
    const { btn, rerender } = mount('Save');
    showFor(btn);
    rerender(undefined);
    over(document.body); // hide runs first
    expect(btn.hasAttribute('title')).toBe(false);
    expect(stashed()).toBe(0);
  });

  it('title set to an empty string by React: hides, and the attribute is what React wrote', async () => {
    const { btn, rerender } = mount('Save');
    showFor(btn);
    rerender('');
    await flushObservers();
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('');
    expect(stashed()).toBe(0);
    advance(TOOLTIP_GRACE_MS);
    over(document.body);
    over(btn);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()).toBeNull(); // an empty title is not an anchor
  });

  it('an empty title written by React before the observer delivers is not overwritten on hide', () => {
    const { btn, rerender } = mount('Save');
    showFor(btn);
    rerender('');
    over(document.body);
    expect(btn.getAttribute('title')).toBe('');
    expect(stashed()).toBe(0);
  });

  it('anchor unmounted: hides and leaves nothing behind', async () => {
    const { btn } = mount('Save');
    showFor(btn);
    cleanup();
    await flushObservers();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(stashed()).toBe(0);
  });

  it('anchor detached while shown and re-inserted later comes back with its own title and nothing of ours', async () => {
    render(<TooltipLayer />);
    const host = document.createElement('div');
    host.innerHTML = '<button title="Delete"><svg aria-hidden="true"></svg></button>';
    document.body.appendChild(host);
    const btn = host.querySelector('button') as HTMLButtonElement;
    showFor(btn);
    expect(btn.getAttribute('aria-label')).toBe('Delete');
    host.remove();
    await flushObservers();
    expect(bubble()).toBeNull();
    document.body.appendChild(host);
    expect(btn.getAttribute('title')).toBe('Delete');
    expect(btn.hasAttribute(TOOLTIP_STASH_ATTR)).toBe(false);
    expect(btn.hasAttribute('aria-label')).toBe(false);
  });

  it('pointer moves between children of the shown anchor keep the tooltip (title is empty, stash marks it)', () => {
    render(
      <>
        <TooltipLayer />
        <div title="Row">
          <button title="Inner">
            <span data-testid="i">i</span>
            <span data-testid="t">t</span>
          </button>
        </div>
      </>,
    );
    over(screen.getByTestId('i'));
    advance(TOOLTIP_SHOW_DELAY_MS);
    over(screen.getByTestId('t'));
    expect(bubble()?.textContent).toBe('Inner');
    expect(screen.getByRole('button').getAttribute('title')).toBe('');
    expect(screen.getByTitle('Row')).toBeTruthy(); // the ancestor keeps its own title untouched
    over(screen.getByTitle('Row')); // pointer on the ancestor itself: its own tooltip, ours leaves the inner one
    expect(bubble()?.textContent).toBe('Row');
    expect(screen.getByRole('button').getAttribute('title')).toBe('Inner');
  });

  it('keeps the accessible name and description exactly as before', async () => {
    const { btn, rerender } = mount('Delete');
    expect(screen.getByRole('button', { name: 'icon' })).toBe(btn);
    showFor(btn);
    expect(btn.getAttribute('aria-description')).toBe('Delete');
    rerender('Remove');
    await flushObservers();
    expect(btn.getAttribute('aria-description')).toBe('Remove');
    over(document.body);
    expect(btn.hasAttribute('aria-description')).toBe(false);
    expect(btn.getAttribute('title')).toBe('Remove');
  });
});

describe('anchor hidden, moved or disabled while shown', () => {
  const rect = (left: number, top: number, width = 40, height = 20) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

  const setup = (extra: Record<string, unknown> = {}) => {
    render(
      <>
        <TooltipLayer />
        <button title="Anchor" {...extra}>
          a
        </button>
      </>,
    );
    const btn = screen.getByRole('button');
    let current = rect(100, 100);
    vi.spyOn(btn, 'getBoundingClientRect').mockImplementation(() => current);
    return { btn, move: (r: DOMRect) => (current = r) };
  };

  it('hides when the anchor moved or resized by more than 1px, but not for sub-pixel jitter', () => {
    const { btn, move } = setup();
    showFor(btn);
    move(rect(101, 100.5));
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()).not.toBeNull();
    move(rect(100, 103));
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('Anchor');
  });

  it('hides on resize beyond 1px', () => {
    const { btn, move } = setup();
    showFor(btn);
    move(rect(100, 100, 44, 20));
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()).toBeNull();
  });

  it('hides when the anchor loses its box (display:none above it)', () => {
    const { btn, move } = setup();
    showFor(btn);
    move(rect(0, 0, 0, 0));
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()).toBeNull();
  });

  it('hides when the anchor becomes visibility:hidden', () => {
    const { btn } = setup();
    showFor(btn);
    btn.style.visibility = 'hidden';
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()).toBeNull();
  });

  it('hides when the anchor becomes disabled while shown; one disabled from the start keeps its tooltip', () => {
    const { btn } = setup();
    showFor(btn);
    (btn as HTMLButtonElement).disabled = true;
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('Anchor');
    advance(TOOLTIP_GRACE_MS);
    over(document.body);
    showFor(btn); // disabled at show time: explains itself, stays
    expect(bubble()?.textContent).toBe('Anchor');
    advance(TOOLTIP_ANCHOR_CHECK_MS * 3);
    expect(bubble()?.textContent).toBe('Anchor');
  });

  // jsdom has no Web Animations API: stand in for `Element.getAnimations()` on the anchor.
  const stubAnimations = (el: Element, current: () => Array<Record<string, string>>) =>
    Object.defineProperty(el, 'getAnimations', { configurable: true, value: () => current() as unknown as Animation[] });

  it("shown during the anchor's own hover transition (instant show): the baseline is taken once it settles", () => {
    const { btn, move } = setup();
    let running = true;
    stubAnimations(btn, () => (running ? [{ playState: 'running', transitionProperty: 'transform' }] : []));
    showFor(btn);
    move(rect(99, 99, 42, 22)); // :hover scale(1.05) still animating
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()?.textContent).toBe('Anchor');
    running = false; // settled at the scaled size
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()?.textContent).toBe('Anchor');
    advance(TOOLTIP_ANCHOR_CHECK_MS * 3);
    expect(bubble()?.textContent).toBe('Anchor');
    move(rect(99, 105, 42, 22)); // a real move after it settled still closes it
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('Anchor');
  });

  it('a running CSS animation (not a transition) does not defer the drift check', () => {
    const { btn, move } = setup();
    stubAnimations(btn, () => [{ playState: 'running', animationName: 'pulse' }]);
    showFor(btn);
    move(rect(100, 104));
    advance(TOOLTIP_ANCHOR_CHECK_MS);
    expect(bubble()).toBeNull();
  });

  it('runs no timer unless a tooltip is visible', () => {
    const { btn } = setup();
    expect(vi.getTimerCount()).toBe(0);
    showFor(btn);
    expect(vi.getTimerCount()).toBe(1);
    over(document.body);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not read layout on pointer moves within the shown anchor', () => {
    const { btn } = setup();
    showFor(btn);
    const read = vi.mocked(btn.getBoundingClientRect);
    read.mockClear();
    over(btn);
    over(btn);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('editor exclusion is re-checked when a delayed show fires', () => {
  it.each([
    ['becomes contenteditable', (host: HTMLElement) => host.setAttribute('contenteditable', 'true')],
    ['becomes a ProseMirror root', (host: HTMLElement) => host.classList.add('ProseMirror')],
    ['opts out of the layer', (host: HTMLElement) => host.setAttribute('data-native-title', '')],
  ])('an anchor whose ancestor %s during the delay is never touched', (_name, change) => {
    render(<TooltipLayer />);
    const host = document.createElement('div');
    host.innerHTML = '<a data-testid="t" title="Link title">l</a>';
    document.body.appendChild(host);
    const target = host.querySelector('[data-testid="t"]') as Element;
    over(target); // approved by findAnchor, show pending
    change(host);
    const before = host.innerHTML;
    const records: MutationRecord[] = [];
    const mo = new MutationObserver((r) => records.push(...r));
    mo.observe(host, { attributes: true, childList: true, subtree: true, characterData: true });
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    records.push(...mo.takeRecords());
    mo.disconnect();
    expect(bubble()).toBeNull();
    expect(target.getAttribute('title')).toBe('Link title');
    expect(host.innerHTML).toBe(before);
    expect(records).toHaveLength(0);
    host.remove();
  });
});

describe('any real keypress hides', () => {
  const setup = () => {
    render(
      <>
        <TooltipLayer />
        <button title="A">a</button>
        <input aria-label="field" />
      </>,
    );
    return { btn: screen.getByRole('button'), input: screen.getByLabelText('field') };
  };

  it('hides a visible tooltip on a character, Enter or Tab key, restoring the title', () => {
    const { btn } = setup();
    for (const k of ['a', 'Enter', 'Tab', 'ArrowDown', 'F5']) {
      showFor(btn);
      expect(bubble()).not.toBeNull();
      key(k);
      expect(bubble()).toBeNull();
      expect(btn.getAttribute('title')).toBe('A');
      advance(TOOLTIP_GRACE_MS + 10);
      over(document.body);
    }
    expect(stashed()).toBe(0);
  });

  it('cancels a pending show', () => {
    const { btn } = setup();
    over(btn);
    key('x');
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    expect(bubble()).toBeNull();
  });

  it('typing in an input hides a toolbar tooltip', () => {
    const { btn, input } = setup();
    showFor(btn);
    key('h', input);
    expect(bubble()).toBeNull();
  });

  it('a modifier alone does not hide', () => {
    const { btn } = setup();
    showFor(btn);
    for (const k of ['Shift', 'Control', 'Alt', 'Meta']) key(k);
    expect(bubble()?.textContent).toBe('A');
    key('s');
    expect(bubble()).toBeNull();
  });

  it('never prevents or stops the key', () => {
    const { btn } = setup();
    const seen = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    document.addEventListener('keydown', seen);
    showFor(btn);
    const notCancelled = fireEvent.keyDown(btn, { key: 'Enter' });
    document.removeEventListener('keydown', seen);
    expect(notCancelled).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.results[0]?.value).toBe(false);
  });
});

describe('focus tooltips are keyboard-modality only', () => {
  const setup = () => {
    render(
      <>
        <TooltipLayer />
        <button title="Ro">r</button>
        <input readOnly title="Read only field" aria-label="ro" />
      </>,
    );
    return { btn: screen.getByRole('button'), input: screen.getByLabelText('ro') };
  };

  it('does not show on focus before any input, nor after a mouse press (text inputs match :focus-visible)', () => {
    const { input } = setup();
    const matches = focusVisible(input);
    fireEvent.focusIn(input);
    expect(bubble()).toBeNull();
    fireEvent.pointerDown(input, { buttons: 1 });
    fireEvent.pointerUp(input);
    fireEvent.focusIn(input);
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    expect(bubble()).toBeNull();
    expect(matches).not.toHaveBeenCalledWith(':focus-visible');
    expect(input.getAttribute('title')).toBe('Read only field');
  });

  it('does not pop on programmatic focus after a mouse click (menu returning focus to its trigger)', () => {
    const { btn } = setup();
    focusVisible(btn);
    fireEvent.pointerDown(btn, { buttons: 1 });
    fireEvent.pointerUp(btn);
    fireEvent.click(btn);
    fireEvent.focusIn(btn); // programmatic focus() later
    expect(bubble()).toBeNull();
  });

  it('shows after keyboard navigation when :focus-visible matches, and not when it does not', () => {
    const { btn, input } = setup();
    key('Tab');
    const m = focusVisible(btn);
    fireEvent.focusIn(btn);
    expect(bubble()?.textContent).toBe('Ro');
    m.mockImplementation(() => false);
    key('Tab');
    fireEvent.focusIn(input);
    expect(bubble()).toBeNull();
  });

  it('shows again after Escape pressed on the keyboard returns focus to the trigger', () => {
    const { btn } = setup();
    fireEvent.pointerDown(btn, { buttons: 1 });
    fireEvent.pointerUp(btn);
    key('Escape'); // menu closed with the keyboard
    focusVisible(btn);
    fireEvent.focusIn(btn);
    expect(bubble()?.textContent).toBe('Ro');
  });

  it('a modifier key alone does not switch the modality back to keyboard', () => {
    const { btn } = setup();
    fireEvent.pointerDown(btn, { buttons: 1 });
    fireEvent.pointerUp(btn);
    key('Shift');
    focusVisible(btn);
    fireEvent.focusIn(btn);
    expect(bubble()).toBeNull();
  });
});

describe('accessible-name heuristic', () => {
  const stashedAria = (el: Element) => ({
    label: el.getAttribute('aria-label'),
    description: el.getAttribute('aria-description'),
  });
  const open = (el: Element) => {
    showFor(el);
    return stashedAria(el);
  };

  it('ignores text inside aria-hidden descendants: the title becomes the name', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Close">
          <span aria-hidden="true">x</span>
        </button>
      </>,
    );
    expect(open(screen.getByRole('button'))).toEqual({ label: 'Close', description: null });
  });

  it('ignores an aria-hidden svg title but counts a visible one', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Hidden svg" data-testid="a">
          <svg aria-hidden="true">
            <title>Icon</title>
          </svg>
        </button>
        <button title="Visible svg" data-testid="b">
          <svg>
            <title>Icon</title>
          </svg>
        </button>
      </>,
    );
    expect(open(screen.getByTestId('a'))).toEqual({ label: 'Hidden svg', description: null });
    advance(TOOLTIP_GRACE_MS);
    over(document.body);
    expect(open(screen.getByTestId('b'))).toEqual({ label: null, description: 'Visible svg' });
  });

  it('still treats real text as the name and the title as its description', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Saves the note">
          <span>Save</span>
        </button>
      </>,
    );
    expect(open(screen.getByRole('button'))).toEqual({ label: null, description: 'Saves the note' });
  });

  it('a <select> is not named by its option text', () => {
    render(
      <>
        <TooltipLayer />
        <select title="Language" aria-hidden={false}>
          <option>English</option>
          <option>German</option>
        </select>
      </>,
    );
    expect(open(screen.getByRole('combobox'))).toEqual({ label: 'Language', description: null });
  });

  it('a labelled select/input/textarea gets the title as a description', () => {
    render(
      <>
        <TooltipLayer />
        <label htmlFor="s">Sort</label>
        <select id="s" title="Sort order">
          <option>A</option>
        </select>
        <label htmlFor="i">Name</label>
        <input id="i" title="Your name" defaultValue="Ada" />
        <label htmlFor="t">Bio</label>
        <textarea id="t" title="Short bio" defaultValue="hello" />
      </>,
    );
    for (const el of [screen.getByRole('combobox'), screen.getByRole('textbox', { name: 'Name' }), screen.getByRole('textbox', { name: 'Bio' })]) {
      advance(TOOLTIP_GRACE_MS);
      over(document.body);
      expect(open(el).label).toBeNull();
      expect(stashedAria(el).description).toBe(el.getAttribute(TOOLTIP_STASH_ATTR));
    }
  });

  it('an unlabelled input or textarea gets the title as its name; its value is never a name', () => {
    render(
      <>
        <TooltipLayer />
        <input title="Search notes" defaultValue="typed text" data-testid="i" />
        <textarea title="Scratch" defaultValue="content" data-testid="t" />
      </>,
    );
    expect(open(screen.getByTestId('i'))).toEqual({ label: 'Search notes', description: null });
    advance(TOOLTIP_GRACE_MS);
    over(document.body);
    expect(open(screen.getByTestId('t'))).toEqual({ label: 'Scratch', description: null });
  });

  it('a value-named input button keeps its value as the name', () => {
    render(
      <>
        <TooltipLayer />
        <input type="button" value="Go" title="Run it" />
      </>,
    );
    expect(open(screen.getByRole('button'))).toEqual({ label: null, description: 'Run it' });
  });
});
