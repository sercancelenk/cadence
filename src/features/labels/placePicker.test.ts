import { describe, expect, it } from 'vitest';
import { PICKER_MAX_HEIGHT, placePicker } from './placePicker';

const size = { width: 280, height: 300 };
const at = (top: number, left = 100) => ({ left, top, bottom: top + 24 });
/** Top and bottom edge of the panel in the window. */
const edges = (anchor: ReturnType<typeof at>, view: { width: number; height: number; bottomEdge: number }, s = size) => {
  const p = placePicker(anchor, s, view);
  const h = Math.min(s.height, p.maxHeight);
  return 'top' in p ? { left: p.left, top: p.top, bottom: p.top + h } : { left: p.left, top: view.height - p.bottom - h, bottom: view.height - p.bottom };
};

describe('placePicker', () => {
  const wide = { width: 1280, height: 800, bottomEdge: 800 };
  it('hangs under its opener, and above it near the bottom', () => {
    expect(edges(at(100), wide)).toEqual({ left: 100, top: 130, bottom: 430 });
    expect(edges(at(700), wide)).toEqual({ left: 100, top: 394, bottom: 694 });
  });
  it('keeps clear of the phone tab bar', () => {
    const phone = { width: 390, height: 640, bottomEdge: 582 };
    expect(edges(at(300, 200), phone)).toEqual({ left: 102, top: 8, bottom: 294 });
    expect(edges(at(400, 200), phone).bottom).toBe(394);
  });
  it('never leaves the window, wherever the opener is', () => {
    for (const view of [wide, { width: 390, height: 640, bottomEdge: 582 }, { width: 560, height: 300, bottomEdge: 240 }, { width: 300, height: 200, bottomEdge: 150 }]) {
      for (let top = -200; top < view.height + 200; top += 37) {
        for (const left of [-50, 0, 150, 2000]) {
          for (const height of [80, 300, 900]) {
            const e = edges(at(top, left), view, { width: 280, height });
            const where = JSON.stringify({ view, top, left, height, e });
            expect(e.left >= 8 && (e.left + 280 <= view.width - 8 || view.width < 296), where).toBe(true);
            expect(e.bottom <= view.bottomEdge && e.top >= 0, where).toBe(true);
            expect(e.bottom - e.top <= PICKER_MAX_HEIGHT, where).toBe(true);
          }
        }
      }
    }
  });
});
