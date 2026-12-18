import { afterEach, describe, expect, it } from 'vitest';
import { FLOATING_MENU_BASE_Z_INDEX, floatingMenuHost, floatingMenuStrategy, floatingMenuZIndex } from './floatingMenuHost';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('floatingMenuHost', () => {
  it('returns the top-level ancestor below body (the React root)', () => {
    document.body.innerHTML = '<div id="root"><main class="main"><div class="ProseMirror" id="pm"></div></main></div>';
    expect(floatingMenuHost(document.getElementById('pm'))).toBe(document.getElementById('root'));
  });

  it('returns a body-level portal container when the editor lives in one', () => {
    document.body.innerHTML =
      '<div id="root"></div><div class="app-modal-backdrop" id="portal"><div class="app-modal"><div id="pm"></div></div></div>';
    expect(floatingMenuHost(document.getElementById('pm'))).toBe(document.getElementById('portal'));
  });

  it('never returns a zoomed column inside the root', () => {
    document.body.innerHTML = '<div id="root"><main class="main"><div id="pm"></div></main></div>';
    const host = floatingMenuHost(document.getElementById('pm'));
    expect(host.classList.contains('main')).toBe(false);
  });

  it('falls back to body for a missing or detached element', () => {
    expect(floatingMenuHost(null)).toBe(document.body);
    expect(floatingMenuHost(document.createElement('div'))).toBe(document.body);
  });

  it('returns an element that is itself a direct child of body', () => {
    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById('root');
    expect(floatingMenuHost(root)).toBe(root);
  });
});

describe('floatingMenuZIndex', () => {
  it('uses the base layer on an ordinary page', () => {
    document.body.innerHTML = '<div id="root"><main class="main"><div id="pm"></div></main></div>';
    expect(floatingMenuZIndex(document.getElementById('pm'))).toBe(FLOATING_MENU_BASE_Z_INDEX);
  });

  it('sits above the dialog backdrop that holds the editor (quick add)', () => {
    document.body.innerHTML =
      '<div id="root"><header class="topbar"><div class="quick-add-backdrop" style="position:fixed;z-index:90"><form><div id="pm"></div></form></div></header></div>';
    expect(floatingMenuZIndex(document.getElementById('pm'))).toBe(91);
  });

  it('takes the highest layer among nested ancestors', () => {
    document.body.innerHTML =
      '<div id="root"><div style="position:relative;z-index:220"><div style="position:relative;z-index:5"><div id="pm"></div></div></div></div>';
    expect(floatingMenuZIndex(document.getElementById('pm'))).toBe(221);
  });

  it('falls back to the base layer for a missing element', () => {
    expect(floatingMenuZIndex(null)).toBe(FLOATING_MENU_BASE_Z_INDEX);
  });
});

describe('floatingMenuStrategy', () => {
  it('keeps the menu fixed to the viewport under the React root', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    expect(floatingMenuStrategy(root)).toBe('fixed');
    root.remove();
  });

  it('positions against a fixed overlay (a modal backdrop), which scrolls its own content', () => {
    const backdrop = document.createElement('div');
    backdrop.style.position = 'fixed';
    document.body.appendChild(backdrop);
    expect(floatingMenuStrategy(backdrop)).toBe('absolute');
    backdrop.remove();
  });

  it('stays fixed for body or a missing host', () => {
    expect(floatingMenuStrategy(document.body)).toBe('fixed');
    expect(floatingMenuStrategy(null)).toBe('fixed');
  });
});
