import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tooltip } from './Tooltip';
import { TooltipLayer } from './TooltipLayer';
import {
  computeTooltipPosition,
  TOOLTIP_GRACE_MS,
  TOOLTIP_SHOW_DELAY_MS,
  TOOLTIP_STASH_ATTR,
} from './tooltipController';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const bubble = () => document.querySelector('[role="tooltip"]');
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const flushObservers = () => act(async () => void (await Promise.resolve()));
const pressKey = (key: string) => fireEvent.keyDown(document.body, { key });
const over = (el: Element, pointerType = 'mouse') => fireEvent.pointerOver(el, { pointerType });
const stashed = () => document.querySelectorAll(`[${TOOLTIP_STASH_ATTR}]`).length;

describe('TooltipLayer behaviour', () => {
  it('waits for the delay before the first show', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Save">S</button>
      </>,
    );
    over(screen.getByRole('button'));
    advance(TOOLTIP_SHOW_DELAY_MS - 1);
    expect(bubble()).toBeNull();
    advance(1);
    expect(bubble()?.textContent).toBe('Save');
  });

  it('shows the next tooltip immediately within the grace window, with the delay again after it', () => {
    render(
      <>
        <TooltipLayer />
        <button title="One">1</button>
        <button title="Two">2</button>
      </>,
    );
    const [one, two] = screen.getAllByRole('button');
    over(one);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('One');
    over(two); // moving along a toolbar: instant swap
    expect(bubble()?.textContent).toBe('Two');
    over(document.body); // leave: hides at once
    expect(bubble()).toBeNull();
    advance(TOOLTIP_GRACE_MS - 10);
    over(one);
    expect(bubble()?.textContent).toBe('One');
    over(document.body);
    advance(TOOLTIP_GRACE_MS + 10);
    over(two);
    expect(bubble()).toBeNull();
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('Two');
  });

  it('finds the nearest titled ancestor and ignores svg <title> children', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Outer">
          <svg aria-hidden="true">
            <title>Inner svg title</title>
            <path data-testid="p" d="M0 0" />
          </svg>
        </button>
      </>,
    );
    over(screen.getByTestId('p'));
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('Outer');
  });

  it('hides on pointer leave, pointerdown, scroll, blur, resize and Escape', () => {
    render(
      <>
        <TooltipLayer />
        <button title="T">x</button>
      </>,
    );
    const btn = screen.getByRole('button');
    const showIt = () => {
      over(btn);
      advance(TOOLTIP_SHOW_DELAY_MS);
      expect(bubble()).not.toBeNull();
    };
    const hideBy = (fn: () => void) => {
      showIt();
      act(fn);
      expect(bubble()).toBeNull();
      expect(btn.getAttribute('title')).toBe('T');
      advance(TOOLTIP_GRACE_MS + 50);
    };
    hideBy(() => void fireEvent.pointerOut(btn, { relatedTarget: null }));
    hideBy(() => void fireEvent.pointerDown(btn));
    hideBy(() => void fireEvent.scroll(document.body));
    hideBy(() => void fireEvent.blur(window));
    hideBy(() => void fireEvent.resize(window));
    hideBy(() => void fireEvent.keyDown(document.body, { key: 'Escape' }));
    expect(stashed()).toBe(0);
  });

  it('does not swallow Escape', () => {
    const onKey = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    document.addEventListener('keydown', onKey);
    render(
      <>
        <TooltipLayer />
        <button title="T">x</button>
      </>,
    );
    over(screen.getByRole('button'));
    advance(TOOLTIP_SHOW_DELAY_MS);
    const notCancelled = fireEvent.keyDown(screen.getByRole('button'), { key: 'Escape' });
    document.removeEventListener('keydown', onKey);
    expect(notCancelled).toBe(true);
    expect(onKey).toHaveBeenCalledTimes(1);
    expect(bubble()).toBeNull();
  });

  it('hides when the anchor is removed from the DOM and leaves nothing stashed', async () => {
    const { rerender } = render(
      <>
        <TooltipLayer />
        <button title="Gone">x</button>
      </>,
    );
    over(screen.getByRole('button'));
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()).not.toBeNull();
    rerender(<TooltipLayer />);
    await flushObservers();
    expect(bubble()).toBeNull();
    expect(stashed()).toBe(0);
  });

  it('stashes the title while shown and restores it on hide', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Stash me">x</button>
      </>,
    );
    const btn = screen.getByRole('button');
    over(btn);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(btn.getAttribute('title')).toBe('');
    expect(btn.getAttribute(TOOLTIP_STASH_ATTR)).toBe('Stash me');
    over(document.body);
    expect(btn.getAttribute('title')).toBe('Stash me');
    expect(stashed()).toBe(0);
  });

  it('takes a title written by React while stashed and never restores a stale one', async () => {
    function Theme() {
      const [dark, setDark] = useState(false);
      return (
        <button title={dark ? 'Switch to light' : 'Switch to dark'} onClick={() => setDark((d) => !d)}>
          t
        </button>
      );
    }
    render(
      <>
        <TooltipLayer />
        <Theme />
      </>,
    );
    const btn = screen.getByRole('button');
    over(btn);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('Switch to dark');
    // React re-renders while the tooltip is up (no pointerdown involved): the new value wins.
    btn.setAttribute('title', 'Switch to light');
    await flushObservers();
    expect(bubble()?.textContent).toBe('Switch to light');
    expect(btn.getAttribute('title')).toBe('');
    over(document.body);
    expect(btn.getAttribute('title')).toBe('Switch to light');
    expect(stashed()).toBe(0);
    // A newer title already present at hide time is kept as is.
    over(btn);
    advance(TOOLTIP_SHOW_DELAY_MS);
    btn.setAttribute('title', 'Newest');
    over(document.body); // hide before the observer delivers
    expect(btn.getAttribute('title')).toBe('Newest');
    await flushObservers();
    expect(stashed()).toBe(0);
  });

  it('shows on keyboard focus-visible only, and hides on blur', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Kbd">x</button>
      </>,
    );
    const btn = screen.getByRole('button');
    const matches = vi.spyOn(btn, 'matches');
    matches.mockImplementation(() => false);
    pressKey('Tab');
    fireEvent.focusIn(btn);
    expect(bubble()).toBeNull();
    matches.mockImplementation((sel: string) => sel === ':focus-visible');
    fireEvent.focusIn(btn);
    expect(bubble()?.textContent).toBe('Kbd');
    fireEvent.focusOut(btn);
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('Kbd');
  });

  it('ignores touch pointers', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Touch">x</button>
      </>,
    );
    over(screen.getByRole('button'), 'touch');
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    expect(bubble()).toBeNull();
  });

  it('does not show for an open menu trigger, but does for a plain expanded toggle', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Menu" aria-expanded="true" aria-haspopup="menu">
          x
        </button>
        <button title="Sidebar" aria-expanded="true">
          y
        </button>
      </>,
    );
    const [menu, toggle] = screen.getAllByRole('button');
    over(menu);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()).toBeNull();
    over(toggle);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('Sidebar');
  });

  it('hides and restores when a shown menu trigger opens its menu without a pointerdown (keyboard)', async () => {
    function Trigger() {
      const [open, setOpen] = useState(false);
      return (
        <button title="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          m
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
    over(btn);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('More');
    act(() => btn.click()); // Enter/Space: a click with no pointerdown
    await flushObservers();
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('More');
    expect(stashed()).toBe(0);
  });

  it('pending show is dropped when the trigger opened its menu during the delay', () => {
    render(
      <>
        <TooltipLayer />
        <button title="More" aria-haspopup="menu" aria-expanded="false">
          m
        </button>
      </>,
    );
    const btn = screen.getByRole('button');
    over(btn);
    btn.setAttribute('aria-expanded', 'true');
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()).toBeNull();
    expect(btn.getAttribute('title')).toBe('More');
  });

  it('keeps the tooltip while the pointer moves between children of the shown anchor', () => {
    render(
      <>
        <TooltipLayer />
        <div title="Row">
          <button title="Outer">
            <span data-testid="icon">i</span>
            <span data-testid="text">t</span>
          </button>
        </div>
      </>,
    );
    over(screen.getByTestId('icon'));
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('Outer');
    over(screen.getByTestId('text')); // the anchor's own title is stashed now
    expect(bubble()?.textContent).toBe('Outer');
    expect(screen.getByRole('button').getAttribute(TOOLTIP_STASH_ATTR)).toBe('Outer');
    expect(screen.getByTitle('Row')).toBeTruthy();
  });
});

describe('TooltipLayer accessibility is preserved while the title is stashed', () => {
  const show = (el: Element) => {
    over(el);
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()).not.toBeNull();
  };

  it('(a) icon button with aria-label keeps its name and gets the title as description', () => {
    render(
      <>
        <TooltipLayer />
        <button aria-label="Copy content" title="Copied">
          <svg aria-hidden="true" />
        </button>
      </>,
    );
    const btn = screen.getByRole('button');
    show(btn);
    expect(screen.getByRole('button', { name: 'Copy content' })).toBe(btn);
    expect(btn.getAttribute('aria-description')).toBe('Copied');
    over(document.body);
    expect(btn.hasAttribute('aria-description')).toBe(false);
    expect(btn.getAttribute('aria-label')).toBe('Copy content');
  });

  it('(b) icon-only element with title only keeps the title as its name', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Delete">
          <svg aria-hidden="true" />
        </button>
      </>,
    );
    const btn = screen.getByRole('button');
    expect(screen.getByRole('button', { name: 'Delete' })).toBe(btn);
    show(btn);
    expect(btn.getAttribute('title')).toBe('');
    expect(screen.getByRole('button', { name: 'Delete' })).toBe(btn);
    over(document.body);
    expect(btn.hasAttribute('aria-label')).toBe(false);
    expect(btn.getAttribute('title')).toBe('Delete');
  });

  it('(c) text element with title keeps its name and the title stays its description', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Saves the note">Save</button>
      </>,
    );
    const btn = screen.getByRole('button');
    show(btn);
    expect(screen.getByRole('button', { name: 'Save' })).toBe(btn);
    expect(btn.getAttribute('aria-description')).toBe('Saves the note');
    over(document.body);
    expect(btn.hasAttribute('aria-description')).toBe(false);
  });

  it('does not override an existing aria-describedby', () => {
    render(
      <>
        <TooltipLayer />
        <p id="d">desc</p>
        <button aria-describedby="d" title="Tip">
          Go
        </button>
      </>,
    );
    const btn = screen.getByRole('button');
    show(btn);
    expect(btn.hasAttribute('aria-description')).toBe(false);
    over(document.body);
  });

  it('does not remove an aria-label that React changed in the meantime', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Delete">
          <svg aria-hidden="true" />
        </button>
      </>,
    );
    const btn = screen.getByRole('button');
    show(btn);
    btn.setAttribute('aria-label', 'Remove');
    over(document.body);
    expect(btn.getAttribute('aria-label')).toBe('Remove');
  });
});

describe('TooltipLayer hard exclusions', () => {
  const observeRecords = (root: Element) => {
    const records: MutationRecord[] = [];
    const mo = new MutationObserver((r) => records.push(...r));
    mo.observe(root, { attributes: true, childList: true, subtree: true, characterData: true });
    return { records, flush: () => records.push(...mo.takeRecords()), stop: () => mo.disconnect() };
  };

  it.each([
    ['contenteditable', '<div data-testid="root" contenteditable="true"><a data-testid="t" title="Link title">l</a></div>'],
    [
      'contenteditable with a non-editable node view',
      '<div data-testid="root" contenteditable="true"><span contenteditable="false"><b data-testid="t" title="Island">i</b></span></div>',
    ],
    ['ProseMirror', '<div data-testid="root" class="ProseMirror"><a data-testid="t" title="PM link">l</a></div>'],
    ['opt-out attribute', '<div data-testid="root" data-native-title><a data-testid="t" title="Native">l</a></div>'],
  ])('never mutates anything inside %s', (_name, html) => {
    render(<TooltipLayer />);
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    const root = host.querySelector('[data-testid="root"]') as Element;
    const target = host.querySelector('[data-testid="t"]') as Element;
    const before = root.outerHTML;
    const obs = observeRecords(root);
    over(target);
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    pressKey('Tab');
    fireEvent.focusIn(target);
    obs.flush();
    expect(bubble()).toBeNull();
    expect(root.outerHTML).toBe(before);
    expect(target.hasAttribute(TOOLTIP_STASH_ATTR)).toBe(false);
    expect(obs.records).toHaveLength(0);
    obs.stop();
    host.remove();
  });

  it('still tooltips a toolbar button outside the editable subtree', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Bold">B</button>
        <div contentEditable suppressContentEditableWarning>
          text
        </div>
      </>,
    );
    over(screen.getByRole('button'));
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('Bold');
  });

  // jsdom never matches `:focus-visible`, so the keyboard path is driven the same way as the focus-visible
  // test above: a per-element `matches` spy that answers true for `:focus-visible`.
  describe('keyboard focus-visible path', () => {
    const focusVisible = (el: Element) =>
      vi.spyOn(el, 'matches').mockImplementation((sel: string) => sel === ':focus-visible');

    it.each([
      ['contenteditable', '<div data-testid="root" contenteditable="true"><a data-testid="t" title="Link title" tabindex="0">l</a></div>'],
      [
        'contenteditable with a non-editable node view',
        '<div data-testid="root" contenteditable="true"><span contenteditable="false"><b data-testid="t" title="Island" tabindex="0">i</b></span></div>',
      ],
      ['ProseMirror', '<div data-testid="root" class="ProseMirror"><a data-testid="t" title="PM link" tabindex="0">l</a></div>'],
      ['opt-out attribute', '<div data-testid="root" data-native-title><a data-testid="t" title="Native" tabindex="0">l</a></div>'],
    ])('focusing a titled element inside %s mutates nothing and shows nothing', (_name, html) => {
      render(<TooltipLayer />);
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.appendChild(host);
      const root = host.querySelector('[data-testid="root"]') as Element;
      const target = host.querySelector('[data-testid="t"]') as HTMLElement;
      const title = target.getAttribute('title');
      const before = root.outerHTML;
      const records: MutationRecord[] = [];
      const mo = new MutationObserver((r) => records.push(...r));
      mo.observe(root, { attributes: true, childList: true, subtree: true, characterData: true });
      const matches = focusVisible(target);

      pressKey('Tab');
      fireEvent.focusIn(target);
      advance(TOOLTIP_SHOW_DELAY_MS * 2);
      records.push(...mo.takeRecords());
      mo.disconnect();

      expect(matches).toHaveBeenCalledWith(':focus-visible'); // the keyboard branch really ran
      expect(bubble()).toBeNull();
      expect(root.outerHTML).toBe(before);
      expect(target.getAttribute('title')).toBe(title);
      expect(stashed()).toBe(0);
      expect(target.hasAttribute('aria-label')).toBe(false);
      expect(target.hasAttribute('aria-description')).toBe(false);
      expect(records).toHaveLength(0);
      host.remove();
    });

    it('focusing a titled button outside shows the tooltip immediately', () => {
      render(
        <>
          <TooltipLayer />
          <button title="Bold">B</button>
          <div contentEditable suppressContentEditableWarning>
            text
          </div>
        </>,
      );
      const btn = screen.getByRole('button');
      focusVisible(btn);
      pressKey('Tab');
      fireEvent.focusIn(btn);
      expect(bubble()?.textContent).toBe('Bold');
      expect(btn.getAttribute(TOOLTIP_STASH_ATTR)).toBe('Bold');
      fireEvent.focusOut(btn);
      expect(bubble()).toBeNull();
      expect(btn.getAttribute('title')).toBe('Bold');
    });
  });
});

describe('computeTooltipPosition', () => {
  const vp = { width: 800, height: 600 };
  const bub = { width: 100, height: 30 };

  it('defaults to below, centred', () => {
    const p = computeTooltipPosition({ left: 300, top: 100, width: 40, height: 20 }, bub, vp, 'bottom');
    expect(p).toEqual({ left: 270, top: 128, placement: 'bottom' });
  });

  it('flips above when there is no room below', () => {
    const p = computeTooltipPosition({ left: 300, top: 570, width: 40, height: 20 }, bub, vp, 'bottom');
    expect(p.placement).toBe('top');
    expect(p.top).toBe(570 - 8 - 30);
  });

  it('honours a preferred top and flips down when it does not fit', () => {
    expect(computeTooltipPosition({ left: 300, top: 300, width: 40, height: 20 }, bub, vp, 'top').placement).toBe('top');
    expect(computeTooltipPosition({ left: 300, top: 10, width: 40, height: 20 }, bub, vp, 'top').placement).toBe('bottom');
  });

  it('clamps horizontally with an 8px margin', () => {
    expect(computeTooltipPosition({ left: 0, top: 100, width: 10, height: 20 }, bub, vp, 'bottom').left).toBe(8);
    expect(computeTooltipPosition({ left: 790, top: 100, width: 10, height: 20 }, bub, vp, 'bottom').left).toBe(800 - 8 - 100);
  });
});

describe('TooltipLayer positions the rendered bubble', () => {
  it('uses the anchor rect and the viewport to place the bubble', () => {
    render(
      <>
        <TooltipLayer />
        <button title="Placed" data-tooltip-placement="top">
          x
        </button>
      </>,
    );
    const btn = screen.getByRole('button');
    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({
      left: 300, top: 300, width: 40, height: 20, right: 340, bottom: 320, x: 300, y: 300, toJSON: () => ({}),
    });
    over(btn);
    advance(TOOLTIP_SHOW_DELAY_MS);
    const el = bubble() as HTMLElement;
    expect(el.dataset.placement).toBe('top');
    expect(el.style.left).not.toBe('');
    expect(el.style.top).not.toBe('');
  });
});

describe('Tooltip adapter', () => {
  it('gives the child a title and placement hint without a wrapper', () => {
    const { container } = render(
      <Tooltip label="Go back" placement="top">
        <button aria-label="Go back">b</button>
      </Tooltip>,
    );
    const btn = screen.getByRole('button');
    expect(container.firstElementChild).toBe(btn);
    expect(btn.getAttribute('title')).toBe('Go back');
    expect(btn.getAttribute('data-tooltip-placement')).toBe('top');
  });

  it('defaults to bottom and renders the child untouched for an empty label', () => {
    render(
      <>
        <Tooltip label="Hi">
          <button>a</button>
        </Tooltip>
        <Tooltip label="  ">
          <button>b</button>
        </Tooltip>
      </>,
    );
    const [a, b] = screen.getAllByRole('button');
    expect(a.getAttribute('data-tooltip-placement')).toBe('bottom');
    expect(b.hasAttribute('title')).toBe(false);
  });

  it('shows through the layer', () => {
    render(
      <>
        <TooltipLayer />
        <Tooltip label="Via layer">
          <button aria-label="Icon">i</button>
        </Tooltip>
      </>,
    );
    over(screen.getByRole('button'));
    advance(TOOLTIP_SHOW_DELAY_MS);
    expect(bubble()?.textContent).toBe('Via layer');
  });
});
