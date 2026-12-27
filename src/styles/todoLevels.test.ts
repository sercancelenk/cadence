import { readFileSync } from 'node:fs';
import postcss, { type Container, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

/**
 * The levels of the To-dos list, measured from the left edge of a row's fill as in the approved design: parent and
 * plain task circle at 44 and title at 74, the line under the parent's circle centre at 54, a sub-task's fill (and
 * priority bar) at 69, its circle at 78 and title at 104, "+ Add sub-task" at 78.
 */
const sheet = (name: string) => postcss.parse(readFileSync(`src/styles/${name}.css`, 'utf8'));
const todos = sheet('todos');
const dialogs = sheet('dialogs');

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
const left = (shorthand: string) => side(shorthand, 3);

describe('sub-task levels', () => {
  const rowPad = left(value(todos, '.todos-row', 'padding'));
  const gap = px(value(todos, '.todos-row', 'gap'));
  const arrow = px(value(todos, '.todos-row__arrow', 'width'));
  const circle = px(value(todos, '.todos-row__check', 'width'));
  const parentCircle = rowPad + arrow + gap;
  const parentTitle = parentCircle + circle + gap;

  const body = value(todos, '.todos-subtasks__body', 'margin');
  const lineLeft = left(body);
  const lineWidth = px(value(todos, '.todos-subtasks__body', 'border-left').split(/\s+/)[0]!);
  const subFill = lineLeft + lineWidth + px(value(todos, '.todos-subtasks__body', 'padding-left'));
  const subPad = left(value(todos, '.todos-row.todos-row--sub', 'padding'));
  const subCircleWidth = px(value(todos, '.todos-row--sub .todos-row__check', 'width'));
  const subCircle = subFill + subPad;
  const subTitle = subCircle + subCircleWidth + gap;

  it('parent and plain task: circle at 44, title at 74, because every top-level row keeps the arrow slot', () => {
    expect(parentCircle).toBe(44);
    expect(parentTitle).toBe(74);
  });

  it('the line stands under the centre of the parent circle', () => {
    expect(lineLeft + lineWidth / 2).toBe(parentCircle + circle / 2);
    expect(lineLeft + lineWidth / 2).toBe(54);
  });

  it('a sub-task: fill at 69, smaller circle at 78 (right of the parent title start), title at 104', () => {
    expect(subFill).toBe(69);
    expect(subCircle).toBe(78);
    expect(subCircleWidth).toBeLessThan(circle);
    expect(subCircle).toBeGreaterThan(parentTitle);
    expect(subTitle).toBe(104);
    expect(value(todos, '.todos-row--sub .todos-row__title', 'font-size')).toBe('13.5px');
    expect(value(todos, '.todos-row--sub .todos-row__title', 'font-weight')).toBe('500');
  });

  it('both levels are measured from the same edge, and a sub-task has its priority bar at its own left edge', () => {
    expect(value(todos, '.todos-subtasks', 'margin-left')).toBe(value(todos, '.todos-row', 'margin-left'));
    expect(value(todos, '.todos-row.todos-row--sub', 'margin-left')).toBe('0');
    expect(value(dialogs, '.todos-row::before', 'left')).toBe('0');
  });

  it('"+ Add sub-task" and the "all done" line stand with the sub-task circles', () => {
    for (const s of ['.todos-subtasks__adds', '.todos-subtasks__done', '.todos-subtasks__add-form']) {
      expect(subFill + left(value(todos, s, 'padding'))).toBe(subCircle);
    }
  });

  it('compact rows keep the small circle for sub-tasks', () => {
    expect(px(value(todos, '.todos-row--compact.todos-row--sub .todos-row__check', 'width'))).toBe(subCircleWidth);
  });

  it('narrow and touch widths change none of these measures', () => {
    for (const media of ['(max-width: 640px)', '(hover: none)', '(max-width: 560px)']) {
      for (const [sel, prop] of [
        ['.todos-row', 'padding'],
        ['.todos-row', 'gap'],
        ['.todos-row__arrow', 'width'],
        ['.todos-subtasks__body', 'margin'],
        ['.todos-row.todos-row--sub', 'padding'],
      ] as const) {
        expect(value(todos, sel, prop, media)).toBe('');
      }
    }
  });
});

it('the "make sub-task" highlight beats the reorder line drawn by dialogs.css, which loads later', () => {
  let found = false;
  todos.walkRules((rule: Rule) => {
    if (rule.selector === '.todos-row.todos-row--drop-target.todos-row--drop-into') {
      found = true;
      rule.each((d) => {
        if (d.type === 'decl' && d.prop === 'box-shadow') expect(d.value).toBe('none');
      });
    }
  });
  expect(found).toBe(true);
});
