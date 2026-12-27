/**
 * Todo rows take part in HTML5 drag-and-drop (setDragImage source and drop target); note rows are dragged
 * with dnd-kit, which measures every row, and a skipped row has no real height.
 * `content-visibility: auto` turns on layout + paint containment, which in
 * Chromium/Electron silently breaks drag image generation and dragover
 * hit-testing — the grip looks live but drops do nothing.
 *
 * These tests pin that coupling so a future scroll-perf pass cannot reintroduce
 * the property on the DnD node itself. If you need off-screen skipping, put it
 * on an inner wrapper that is neither draggable nor a drop target.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function css(name: string): string {
  return readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');
}

const notesCss = css('./notes.css');
const todosCss = css('./todos-row.css');

function ruleBody(sheet: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return sheet.match(new RegExp(`${escaped} \\{[^}]*\\}`))?.[0] ?? '';
}

describe('notes sidebar rows', () => {
  it('does not paint-contain the draggable row', () => {
    const rule = ruleBody(notesCss, '.notes-page__list-row');
    expect(rule).toContain('position: relative');
    expect(rule).not.toMatch(/content-visibility\s*:/);
  });

  it('marks a held row without taking its place away, so the rows around it can be measured', () => {
    for (const selector of ['.notes-page__list-row--dragging .notes-page__list-item', '.notes-page__group-holder--dragging']) {
      const rule = ruleBody(notesCss, selector);
      expect(rule, selector).toMatch(/opacity: 0\.\d+/);
      expect(rule, selector).not.toMatch(/display|visibility|height/);
    }
  });
});

describe('todo rows', () => {
  it('does not paint-contain the drop-target row', () => {
    const rule = ruleBody(todosCss, '.todos-row');
    expect(rule.length).toBeGreaterThan(0);
    expect(rule).not.toMatch(/content-visibility\s*:/);
  });
});
