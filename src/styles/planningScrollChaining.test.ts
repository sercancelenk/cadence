/**
 * The page scrolls in `<main class="main--scroll">`. A Planning box's card list scrolls on its own,
 * and once it reaches its top or bottom the wheel must go on to scroll the page. With
 * `overscroll-behavior: contain` (or `none`) on the list, or on a box around it, the page got stuck
 * while the pointer was over a box: the bug fixed in PR #8. jsdom has no layout or wheel scrolling,
 * so this guards the CSS itself.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = readFileSync('src/styles/planning.css', 'utf8');

type Rule = { selector: string; body: string };

/** Innermost rules (an @media block's prelude never matches, its inner rules do). */
function rules(text: string): Rule[] {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
}

const CONTAINS = /overscroll-behavior(?:-y|-block)?\s*:\s*[^;]*\b(?:contain|none)\b/;

describe('Planning box lists chain wheel scroll to the page', () => {
  const all = rules(sheet);
  const boxRules = all.filter((r) => /\.planning-(?:dashboard|quadrant)\b/.test(r.selector));

  it('finds the scrolling list rules (stacked and grid layouts)', () => {
    const lists = boxRules.filter((r) => r.selector.includes('.planning-quadrant__list') && /overflow-y:\s*auto/.test(r.body));
    expect(lists.map((r) => r.selector)).toEqual(
      expect.arrayContaining([
        '.planning-dashboard > .planning-quadrant--unsorted .planning-quadrant__list',
        '.planning-dashboard > .planning-quadrant .planning-quadrant__list',
      ]),
    );
  });

  it('no box or list rule contains vertical overscroll', () => {
    const offenders = boxRules.filter((r) => CONTAINS.test(r.body)).map((r) => r.selector);
    expect(offenders).toEqual([]);
  });
});
