import { readFileSync } from 'node:fs';
import postcss, { type Container, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

/**
 * Where things stand in a To-dos list, measured from the left edge of a row's fill, which is the left edge of the list
 * icon. One centre line for the icon, every top-level circle and the line down to the sub-tasks; one left line for the
 * list's name and the titles.
 */
const sheet = (name: string) => postcss.parse(readFileSync(`src/styles/${name}.css`, 'utf8'));
const todos = sheet('todos');
const rows = sheet('todos-row');
const notes = sheet('notes');

function value(root: Container, selector: string, prop: string, media?: string): string {
  let found = '';
  root.walkRules((rule: Rule) => {
    const parent = rule.parent as { type: string; params?: string };
    if ((parent.type === 'atrule' ? parent.params : undefined) !== media || !rule.selectors.includes(selector)) return;
    rule.each((d) => {
      if (d.type === 'decl' && d.prop === prop) found = d.value;
    });
  });
  return found;
}
const px = (v: string) => Number(/^(-?[\d.]+)px$/.exec(v.trim())?.[1] ?? NaN);
const side = (shorthand: string, i: number) => {
  const p = shorthand.trim().split(/\s+/);
  const four = [p[0], p[1] ?? p[0], p[2] ?? p[0], p[3] ?? p[1] ?? p[0]];
  return px(four[i]!);
};
const side4 = (shorthand: string) => `${/ (-?[\d.]+)px$/.exec(shorthand)?.[1]}px`;

/** Distance from the left edge of a row's fill to the centre and to the end of its circle's box, and to its title. */
function columns(check: string, padding: string, gap: string) {
  const start = px(padding) + side(value(rows, check, 'margin') || value(rows, '.todos-row__check', 'margin'), 3);
  const width = px(value(rows, check, 'width'));
  const end = start + width + side(value(rows, '.todos-row__check', 'margin'), 1);
  return { centre: start + width / 2, title: end + px(gap) };
}

describe('columns of a To-dos list', () => {
  const top = columns('.todos-row__check', side4(value(rows, '.todos-row', 'padding')), value(rows, '.todos-row', 'gap'));
  const subIn = px(value(rows, '.todos-row--sub', 'margin-left'));
  const sub = columns('.todos-row--sub > .todos-row__check', value(rows, '.todos-row--sub', 'padding-left'), value(rows, '.todos-row--sub', 'gap'));

  it('the list icon and every top-level circle share one centre line', () => {
    expect(top.centre).toBe(px(value(notes, '.notes-list-tile', 'width')) / 2);
  });

  it('titles start where the name of the list starts', () => {
    const title = value(todos, '.todos-section__title', 'margin');
    const name = px(value(notes, '.notes-list-tile', 'width')) + side(title, 3) + side(value(todos, '.todos-section__title', 'padding'), 3);
    expect(top.title).toBe(name);
  });

  it('nothing of a parent takes room in front of the circle', () => {
    for (const s of ['.todos-row__arrow-btn', '.todos-row__handle']) expect(value(rows, s, 'position'), s).toBe('absolute');
    // The mark of a priority stands in the gutter, clear of the circle.
    expect(px(value(rows, '.todos-row::before', 'left')) + px(value(rows, '.todos-row::before', 'width'))).toBeLessThan(0);
  });

  it('the line goes down from the centre of the parent circle and reaches every sub-task from there', () => {
    const half = 1.5 / 2;
    expect(px(value(rows, '.todos-row--open > .todos-row__check::after', 'left')) + half).toBe(top.centre);
    for (const s of ['.todos-row--sub > .todos-row__check::before', '.todos-row--sub:not(:last-child) > .todos-row__check::after']) {
      expect(subIn + px(value(rows, s, 'left')) + 1, s).toBeCloseTo(top.centre, 0);
    }
    // It is drawn against the row, so the button it hangs on must not be positioned.
    expect(value(rows, '.todos-row__check', 'position')).toBe('');
    expect(value(rows, '.todos-row__check', 'transform')).toBe('');
  });

  it('a sub-task stands one level in: its circle right of the parent’s, its title right of the parent’s title', () => {
    expect(subIn + sub.centre - px(value(rows, '.todos-row--sub .todos-row__ring', 'width')) / 2).toBeGreaterThan(top.centre + 10);
    expect(subIn + sub.title).toBeGreaterThan(top.title);
    expect(px(value(rows, '.todos-row--sub .todos-row__ring', 'width'))).toBeLessThan(px(value(rows, '.todos-row__ring', 'width')));
  });

  it('the fields for a new task stand in the columns of the rows they become', () => {
    const ring = (s: string) => px(value(rows, s, 'width'));
    const at = (padding: string) => side(padding, 3);
    expect(at(value(rows, '.todos-add', 'padding')) + ring('.todos-add__ring') / 2).toBe(top.centre);
    expect(at(value(rows, '.todos-add--sub', 'padding')) + ring('.todos-add--sub .todos-add__ring') / 2).toBe(subIn + sub.centre);
  });

  it('narrow and touch widths change none of these measures', () => {
    for (const media of ['(max-width: 540px)', '(hover: none)', '(max-width: 640px)', 'todos (max-width: 799px)']) {
      for (const [sel, prop] of [
        ['.todos-row', 'padding'],
        ['.todos-row', 'gap'],
        ['.todos-row', 'margin-left'],
        ['.todos-row--sub', 'margin-left'],
        ['.todos-row--sub', 'padding-left'],
      ] as const) {
        expect(value(rows, sel, prop, media)).toBe('');
      }
    }
    // A finger's target grows around the circle without moving it.
    const touch = '(hover: none)';
    expect(px(value(rows, '.todos-row__check', 'width', touch)) + 2 * px(value(rows, '.todos-row__check', 'margin', touch))).toBe(20);
  });

  it('no action stands on a line of its own: hovering cannot change the height of a row', () => {
    expect(value(rows, '.todos-row__toolbar', 'position')).toBe('absolute');
    for (const media of ['(max-width: 540px)', '(hover: none)', 'todos (max-width: 799px)']) {
      expect(value(rows, '.todos-row__toolbar', 'position', media)).toBe('');
    }
  });
});

describe('menus over the list', () => {
  const tokens = readFileSync('src/styles/tokens.css', 'utf8');
  const light = tokens.slice(tokens.indexOf(":root[data-theme='light'] {"));
  const theme = { dark: tokens.slice(0, tokens.indexOf(":root[data-theme='light'] {")), light };
  type Rgba = [number, number, number, number];
  const token = (css: string, name: string): Rgba => {
    const v = new RegExp(`--${name}: ([^;]+);`).exec(css)![1]!.trim();
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v)?.[1];
    if (hex) {
      const h = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
      return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1) as Rgba;
    }
    return /rgba?\(([^)]+)\)/.exec(v)![1]!.split(',').map(Number) as Rgba;
  };
  const over = (top: Rgba, below: Rgba): Rgba => [0, 1, 2].map((i) => top[i]! * top[3] + below[i]! * (1 - top[3])).concat(1) as Rgba;
  const lum = (c: Rgba) => {
    const [r, g, b] = c.slice(0, 3).map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: Rgba, b: Rgba) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x! + 0.05) / (y! + 0.05);
  };

  it.each(['dark', 'light'] as const)('%s: a surface of their own, on which every text can be read, also under the pointer', (name) => {
    const css = theme[name];
    const surface = token(css, 'menu-surface');
    expect(surface.join()).not.toBe(token(css, 'panel').join());
    expect(contrast(surface, token(css, 'panel'))).toBeGreaterThan(1.1);
    expect(contrast(over(token(css, 'menu-border'), surface), token(css, 'panel'))).toBeGreaterThan(1.5);
    const lines = [surface, over(token(css, 'menu-hover'), surface)];
    expect(contrast(lines[0]!, lines[1]!)).toBeGreaterThan(1.1);
    for (const text of ['text', 'menu-muted', 'menu-normal', 'menu-danger', 'menu-accent', 'task-high', 'task-low']) {
      for (const line of lines) expect(contrast(token(css, text), line), `${text} in ${name}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the menus of a row, of a list and the calendar all use it', () => {
    for (const s of ['.todos-row__menu', '.todos-section__menu-panel', '.todos-route .sched-pop']) {
      expect(value(rows, s, 'background'), s).toBe('var(--menu-surface)');
    }
  });
});

describe('what a width takes from the row stands in ⋯', () => {
  /** Selectors that get this `display` inside the at-rule with these params, `:is()` lists spelled out. */
  const shown = (params: string, display: string) => {
    const out = new Set<string>();
    rows.walkAtRules((at) => {
      if (at.params !== params) return;
      at.walkRules((rule) => {
        if (rule.nodes.some((d) => d.type === 'decl' && d.prop === 'display' && d.value === display)) {
          for (const c of rule.selector.match(/\.todos-(?:only|row__action)-[a-z]+/g) ?? []) out.add(c);
        }
      });
    });
    return out;
  };

  it.each([
    ['todos (max-width: 799px)', ['.todos-row__action-wide'], ['.todos-only-medium']],
    ['(max-width: 540px)', ['.todos-row__action-wide', '.todos-row__action-medium'], ['.todos-only-medium', '.todos-only-narrow']],
    // Everything but ⋯ goes.
    ['(hover: none)', ['.todos-row__action-more'], ['.todos-only-medium', '.todos-only-narrow', '.todos-only-touch']],
  ])('%s', (params, hidden, lines) => {
    expect([...shown(params, 'none')].sort()).toEqual([...hidden].sort());
    expect([...shown(params, 'flex')].sort()).toEqual([...lines].sort());
  });
});

