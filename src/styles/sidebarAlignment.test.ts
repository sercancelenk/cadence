import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const shell = readFileSync('src/styles/shell.css', 'utf8');
const rule = (selector: string) => {
  const at = shell.indexOf(`\n${selector} {`);
  return shell.slice(at, shell.indexOf('}', at));
};
const leftPadding = (block: string) => {
  const pad = block.match(/padding:\s*([^;]+);/)?.[1].trim().split(/\s+/) ?? [];
  // CSS shorthand: 1 value = all, 2 = vertical horizontal, 3 = top horizontal bottom, 4 = top right bottom left.
  const left = pad.length === 4 ? pad[3] : pad.length >= 2 ? pad[1] : pad[0];
  return left;
};

describe('sidebar alignment', () => {
  it('starts the logo row at the same left edge as the menu items', () => {
    expect(leftPadding(rule('.app-sidebar__brand'))).toBe(leftPadding(rule('.app-sidebar__link')));
  });
});

describe('AI mark on sidebar icons', () => {
  it('sits in the corner of the icon tile', () => {
    expect(rule('.app-sidebar__ai-mark')).toMatch(/position:\s*absolute/);
    expect(rule('.app-sidebar__ic')).toMatch(/position:\s*relative/);
  });
});

describe('compact sidebar density', () => {
  const decl = (block: string, prop: string) => block.match(new RegExp(`${prop}:\\s*([^;]+);`))?.[1].trim();

  it('is a 36px row: a 24px icon tile with 6px above and below', () => {
    expect(decl(rule('.app-sidebar__link'), 'padding')).toBe('6px 12px');
    expect(decl(rule('.app-sidebar__ic'), 'width')).toBe('24px');
    expect(decl(rule('.app-sidebar__ic'), 'height')).toBe('24px');
    expect(decl(rule('.app-sidebar__ic[data-tone]'), 'width')).toBe('24px');
    expect(decl(rule('.app-sidebar__ic[data-tone]'), 'height')).toBe('24px');
  });

  it('is a 40px target in the icon-only rail', () => {
    expect(decl(rule('.app-shell--nav-collapsed .app-sidebar__link'), 'padding')).toBe('8px');
  });

  it('keeps the groups close: 8px between sections, 4px under a label', () => {
    expect(decl(rule('.app-sidebar__nav'), 'gap')).toBe('8px');
    expect(decl(rule('.app-sidebar__section-label'), 'padding')).toBe('0 12px 4px');
  });

  it('has a 48px brand block and a 28px label line above the footer icon row', () => {
    expect(decl(rule('.app-sidebar__brand'), 'height')).toBe('48px');
    expect(decl(rule('.app-sidebar__foot-row'), 'min-height')).toBe('28px');
  });

  it('defines every sidebar rule once, so there is no dead duplicate in another sheet', () => {
    for (const name of ['polish.css', 'dialogs.css']) {
      const other = readFileSync(`src/styles/${name}`, 'utf8');
      // Mobile-only overrides in dialogs.css are scoped by `.app-shell--mobile`; anything else is a duplicate.
      const lines = [...other.matchAll(/(?:^|\n)(\.app-sidebar[\w-]*)(?:[^{,]*)\s*[{,]/g)].map((m) => m[1]);
      expect(lines, name).toEqual([]);
    }
  });
});
