import { describe, expect, it } from 'vitest';
import { ownNoteTitle } from './noteTitle';

describe('ownNoteTitle', () => {
  it.each([
    ['Groceries', 'Milk, eggs\nbread'],
    ['report-2026', '# Q3 report\n\ntext'],
    ['Groceries', ''],
    ['Plan', 'Plan for June'],
    ['Untitled plans', 'x'],
  ])('%j over %j is a title of its own', (title, text) => {
    expect(ownNoteTitle(title, text)).toBe(title);
  });

  it.each([
    ['', 'Milk'],
    ['  ', 'Milk'],
    [undefined, 'Milk'],
    ['Milk, eggs', 'Milk, eggs\nbread'],
    ['Milk', '\n\n  Milk  \r\nbread'],
    ['Q3 report', '# Q3 report\n\ntext'],
    ['Buy milk', '- [ ] Buy **milk**'],
    ['See the doc', 'See [the  doc](https://docs.test/a)'],
    ['a'.repeat(120), 'a'.repeat(300)],
    ['New note', 'Milk'],
    ['Untitled 12', '{"a": 1}'],
    ['Document (from older version)', 'Milk'],
  ])('%j over %j is not', (title, text) => {
    expect(ownNoteTitle(title, text)).toBeNull();
  });
});
