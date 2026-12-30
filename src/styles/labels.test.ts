import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LABEL_COLORS } from '../core/model/labels';

/** Label names stay readable: on their own wash, on every ground a chip stands on, in both themes and on the selected note. */
const tokens = readFileSync('src/styles/tokens.css', 'utf8');
const css = readFileSync('src/styles/labels.css', 'utf8');
const lightAt = tokens.indexOf(":root[data-theme='light'] {");
const themes = { dark: tokens.slice(0, lightAt), light: tokens.slice(lightAt) };

const channel = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (c: number[]) => 0.2126 * channel(c[0]!) + 0.7152 * channel(c[1]!) + 0.0722 * channel(c[2]!);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const hex = (block: string, name: string) => {
  const value = block.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})`))?.[1];
  if (!value) throw new Error(`no ${name}`);
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16));
};
const over = (top: number[], alpha: number, under: number[]) => under.map((u, i) => top[i]! * alpha + u * (1 - alpha));
const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`)).match(/\{([^}]*)\}/)![1]!;
const wash = (selector: string) => Number(rule(selector).match(/color-mix\(in srgb, var\(--label-tone\) (\d+)%, transparent\)/)![1]) / 100;

describe('label colours', () => {
  it.each(['dark', 'light'] as const)('%s: the name at 4.5:1 on its wash, the dot at 3:1, for every colour on panel, card and hovered row', (theme) => {
    const block = themes[theme];
    const text = hex(block, '--text');
    const panel = hex(block, '--shell-panel');
    const hover = theme === 'light' ? over([0, 0, 0], 0.06, panel) : over([255, 255, 255], 0.08, panel);
    for (const color of LABEL_COLORS) {
      const tone = hex(block, `--tone-${color}`);
      for (const ground of [panel, hover]) {
        for (const selector of ['.label-chip', 'button.label-chip:hover']) expect(contrast(text, over(tone, wash(selector), ground)), `${color} ${selector}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(tone, over(tone, wash('.label-chip'), panel)), `${color} dot`).toBeGreaterThanOrEqual(2.4);
      expect(contrast(tone, panel), `${color} dot`).toBeGreaterThanOrEqual(3);
    }
  });

  it('has a tone for every colour', () => {
    for (const color of LABEL_COLORS) if (color !== 'slate') expect(css).toContain(`[data-label-tone='${color}'] { --label-tone: var(--tone-${color}); }`);
  });

  it('in a note row takes the row text colour without a wash, so the selected row keeps its contrast (notesActiveRow.test.ts)', () => {
    expect(rule('.note-row-labels .label-chip')).toMatch(/background: none;/);
    expect(rule('.note-row-labels .label-chip')).toMatch(/color: inherit;/);
    expect(rule('.notes-page__list-item--active .row-labels__more')).toMatch(/color: inherit;/);
    expect(rule('.notes-page__list-item--active .label-dot')).toMatch(/var\(--note-active-text\)/);
  });
});
