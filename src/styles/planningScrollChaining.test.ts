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

/** A box or its card list: `.planning-dashboard…`, `.planning-quadrant`, `--modifier`, `__list`. */
const BOX_SELECTOR = /\.planning-(?:dashboard|quadrant)(?:__list)?\b/;

function boxRulesOf(text: string): Rule[] {
  return rules(text).filter((r) => BOX_SELECTOR.test(r.selector));
}

function overscrollOffenders(text: string): string[] {
  return boxRulesOf(text)
    .filter((r) => CONTAINS.test(r.body))
    .map((r) => r.selector);
}

describe('box selector filter', () => {
  it.each([
    '.planning-quadrant__list',
    '.planning-board .planning-quadrant__list',
    '.planning-quadrant--unsorted',
    '.planning-dashboard',
    '.planning-dashboard > .planning-quadrant .planning-quadrant__list',
  ])('matches %s', (selector) => {
    expect(BOX_SELECTOR.test(selector)).toBe(true);
  });

  it.each(['.planning-quadrant__head', '.planning-card__list'])('skips %s', (selector) => {
    expect(BOX_SELECTOR.test(selector)).toBe(false);
  });

  it('flags a bare list rule that contains overscroll', () => {
    const css = '.planning-quadrant__list { overscroll-behavior: contain; }';
    expect(overscrollOffenders(css)).toEqual(['.planning-quadrant__list']);
  });
});

describe('Planning box lists chain wheel scroll to the page', () => {
  const boxRules = boxRulesOf(sheet);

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
    expect(overscrollOffenders(sheet)).toEqual([]);
  });
});
