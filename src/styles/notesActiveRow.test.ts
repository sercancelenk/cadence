import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The open note's row in the Notes list: lighter than the accent, readable, and not mistaken for a hovered row. */
const tokens = readFileSync('src/styles/tokens.css', 'utf8');
const notes = readFileSync('src/styles/notes.css', 'utf8');
const lightAt = tokens.indexOf(":root[data-theme='light'] {");
const themes = { dark: tokens.slice(0, lightAt), light: tokens.slice(lightAt) };

const channel = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (c: number[]) => 0.2126 * channel(c[0]!) + 0.7152 * channel(c[1]!) + 0.0722 * channel(c[2]!);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const hex = (block: string, name: string) => {
  const value = block.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})`))![1]!;
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16));
};
const over = (top: number[], alpha: number, under: number[]) => under.map((u, i) => top[i]! * alpha + u * (1 - alpha));

const share = Number(
  notes.match(/\.notes-page__list-item--active:hover \{[^}]*background: color-mix\(in srgb, var\(--accent\) (\d+)%, white\)/)?.[1],
);
const lightText = notes.match(/data-theme='light'\] \.notes-page__list-item--active \{\s*--note-active-text: var\((--[a-z-]+)\)/)?.[1];

/** The light theme's hairline around the row; the dark row needs none. */
const edgeShare = Number(notes.match(/inset 0 0 0 1px color-mix\(in srgb, var\(--accent\) (\d+)%, white\)/)?.[1]);

describe('selected note row', () => {
  it.each(['dark', 'light'] as const)('%s: lighter than the accent, text at 4.5:1, clear of the panel and of hover', (theme) => {
    const block = themes[theme];
    const accent = hex(block, '--accent');
    const row = over(accent, share / 100, [255, 255, 255]);
    const text = hex(block, theme === 'light' ? lightText! : '--accent-contrast');
    const panel = hex(block, '--shell-panel');
    const hover = theme === 'light' ? over([0, 0, 0], 0.06, panel) : over([255, 255, 255], 0.08, panel);
    expect(luminance(row)).toBeGreaterThan(luminance(accent));
    expect(contrast(text, row)).toBeGreaterThanOrEqual(4.5);
    const edge = theme === 'light' ? over(accent, edgeShare / 100, [255, 255, 255]) : row;
    expect(contrast(edge, panel)).toBeGreaterThanOrEqual(3);
    expect(contrast(edge, hover)).toBeGreaterThanOrEqual(2.5);
    expect(contrast(row, hover)).toBeGreaterThanOrEqual(2);
  });
});
