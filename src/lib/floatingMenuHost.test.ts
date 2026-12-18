import { afterEach, describe, expect, it } from 'vitest';
import { floatingMenuHost } from './floatingMenuHost';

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
