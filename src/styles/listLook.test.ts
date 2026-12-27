import { readFileSync } from 'node:fs';
import postcss, { type Container, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

/** List rows of Notes and To-dos: where a row's fill starts, and whether the small coloured text can be read. */
const sheet = (name: string) => postcss.parse(readFileSync(`src/styles/${name}.css`, 'utf8'));
const notes = sheet('notes');
const todos = sheet('todos');
const todosRow = sheet('todos-row');
const todosDnd = sheet('todos-dnd');

/** Last value of a declaration for an exact selector, outside media queries or inside the one named. */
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
const px = (v: string) => Number(/^(-?[\d.]+)px$/.exec(v)?.[1] ?? NaN);
const leftOf = (shorthand: string) => {
  const parts = shorthand.split(/\s+/);
  return parseFloat(parts[3] ?? parts[1] ?? parts[0]!);
};

describe('the fill of a note starts at the left edge of its own list icon', () => {
  const afterPadding = px(value(notes, '.notes-page__group-chev', 'width')) + px(value(notes, '.notes-page__group-toggle', 'gap'));
  const touch = '(hover: none)';
  const nested = '.notes-page__group-children';

  it('in a list, in a sub-list, and in a list on touch', () => {
    const top = leftOf(value(notes, '.notes-page__group-toggle', 'padding')) + afterPadding;
    expect(px(value(notes, '.notes-page__group-holder', '--notes-tree-icon'))).toBe(top);

    const sub = px(value(notes, `${nested} .notes-page__group-toggle`, 'padding-left')) + afterPadding;
    expect(px(value(notes, `${nested} > .notes-page__group-holder`, '--notes-tree-icon'))).toBe(sub);

    const finger = px(value(notes, '.notes-page__group-toggle', 'padding-left', touch)) + afterPadding;
    expect(px(value(notes, '.notes-page__group-holder', '--notes-tree-icon', touch))).toBe(finger);
  });

  it('because everything in a list is indented by exactly that much and adds nothing of its own', () => {
    expect(value(notes, nested, 'padding')).toBe('0 0 6px var(--notes-tree-icon)');
    expect(value(notes, '.notes-page__list-row.notes-page__list-row--nested', 'margin-left')).toBe('0');
    expect(value(notes, `${nested} > .notes-page__group-holder`, 'margin-left')).toBe('');
  });

  it('with the grip outside the fill and inside the gutter, also where a finger needs it wider', () => {
    expect(value(notes, '.notes-page__drag-handle', 'right')).toBe('100%');
    const gutter = px(value(notes, `${nested} > .notes-page__group-holder`, '--notes-tree-icon'));
    for (const media of [undefined, touch]) {
      const grip = px(value(notes, '.notes-page__drag-handle', 'width', media));
      expect(grip).toBeLessThanOrEqual(gutter);
      expect(px(value(notes, '.notes-page__list-row', 'margin-left', media))).toBeGreaterThanOrEqual(grip);
    }
  });
});

it('the fill of a task starts at the left edge of its list icon', () => {
  const icon =
    px(value(todosDnd, '.todos-section__grip', 'width')) +
    px(value(todos, '.todos-section__toggle', 'width')) +
    px(value(todos, '.todos-section__head > .notes-list-tile', 'margin-left'));
  expect(px(value(todos, '.todos-section', '--todos-icon'))).toBe(icon);
  expect(value(todos, '.todos-section', '--todos-gutter')).toBe('var(--todos-icon)');
  expect(value(todosRow, '.todos-row', 'margin-left')).toBe('var(--todos-gutter)');
  // Dropping a task that is dragged by its grip: the gutter has to count as the row.
  expect(value(todosRow, '.todos-row::after', 'width')).toBe('var(--todos-gutter)');
});

describe('small coloured text', () => {
  const tokens = readFileSync('src/styles/tokens.css', 'utf8');
  const lightAt = tokens.indexOf(":root[data-theme='light'] {");
  const themes = { dark: tokens.slice(0, lightAt), light: tokens.slice(lightAt) };
  const channel = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const luminance = (c: number[]) => 0.2126 * channel(c[0]!) + 0.7152 * channel(c[1]!) + 0.0722 * channel(c[2]!);
  const contrast = (a: number[], b: number[]) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  const hex = (block: string, name: string) => {
    const v = block.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})`))![1]!;
    return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
  };
  const tint = (top: number[], share: number, under: number[]) => under.map((u, i) => top[i]! * share + u * (1 - share));

  it.each(['dark', 'light'] as const)('%s: priority, status and warning colours reach 4.5:1, also on their own tint', (theme) => {
    const block = themes[theme];
    const panel = hex(block, '--panel');
    for (const name of ['--task-urgent', '--task-high', '--task-normal', '--task-low', '--warn', '--ok', '--danger']) {
      const colour = hex(block, name);
      expect(contrast(colour, panel), name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colour, tint(colour, 0.16, panel)), `${name} on its tint`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('white on a red button', () => {
    expect(contrast([255, 255, 255], hex(tokens, '--danger-fill'))).toBeGreaterThanOrEqual(4.5);
  });

  it('nothing in the app is set smaller than 11px', () => {
    for (const name of ['analytics', 'dialogs', 'erd', 'home', 'misc-teams-people', 'notes', 'planning', 'richtext', 'todos', 'todos-row']) {
      sheet(name).walkDecls('font-size', (d) => {
        const size = px(d.value);
        if (!Number.isNaN(size)) expect(size, `${name}: ${(d.parent as Rule).selector}`).toBeGreaterThanOrEqual(11);
      });
    }
  });
});
