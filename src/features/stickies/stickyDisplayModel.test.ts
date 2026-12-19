import { describe, expect, it } from 'vitest';
import { markdownToRichDoc } from '../../lib/richTextImport';
import type { RichTextDoc } from '../../lib/richText';
import {
  STICKY_TEXT_MAX,
  buildStickyDisplayModel,
  collectTaskItems,
  stickyBodyKind,
  stickyTitle,
} from './stickyDisplayModel';

const text = (t: string, marks?: string[]): RichTextDoc => ({
  type: 'text',
  text: t,
  ...(marks ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: RichTextDoc[]): RichTextDoc => ({ type: 'paragraph', content });
const task = (checked: boolean, label: string, ...nested: RichTextDoc[]): RichTextDoc => ({
  type: 'taskItem',
  attrs: { checked },
  content: [p(text(label)), ...nested],
});

const doc: RichTextDoc = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [text('Groceries')] },
    p(text('Buy '), text('fresh', ['bold']), text(' and '), text('cheap', ['italic', 'strike'])),
    { type: 'taskList', content: [task(false, 'Milk', { type: 'taskList', content: [task(true, 'Oat')] }), task(true, 'Bread')] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('Bullet'))] }] },
    { type: 'orderedList', attrs: { start: 1 }, content: [{ type: 'listItem', content: [p(text('First'))] }] },
    { type: 'codeBlock', content: [text('let x = 1;')] },
    { type: 'blockquote', content: [{ type: 'taskList', content: [task(false, 'Quoted task')] }] },
  ],
};

function note(body: string, extra: Partial<{ title: string; bodyFormat: 'markdown' | 'prosemirror'; locked: boolean }> = {}) {
  return { title: '', body, bodyFormat: 'prosemirror' as const, locked: false, ...extra };
}

describe('collectTaskItems', () => {
  it('numbers task items in document order, a parent before its nested items', () => {
    const labels = collectTaskItems(doc).map((t) => (t.content?.[0]?.content?.[0]?.text as string) ?? '');
    expect(labels).toEqual(['Milk', 'Oat', 'Bread', 'Quoted task']);
  });
});

describe('buildStickyDisplayModel', () => {
  it('turns a ProseMirror note into headings, paragraphs, lists and numbered tasks', () => {
    const model = buildStickyDisplayModel(note(JSON.stringify(doc), { title: 'Shopping' }))!;
    expect(model.title).toBe('Shopping');
    expect(model.truncated).toBe(false);
    expect(model.blocks).toEqual([
      { type: 'heading', level: 2, runs: [{ text: 'Groceries' }] },
      {
        type: 'paragraph',
        runs: [{ text: 'Buy ' }, { text: 'fresh', bold: true }, { text: ' and ' }, { text: 'cheap', italic: true, strike: true }],
      },
      { type: 'task', depth: 0, checked: false, taskIndex: 0, runs: [{ text: 'Milk' }] },
      { type: 'task', depth: 1, checked: true, taskIndex: 1, runs: [{ text: 'Oat' }] },
      { type: 'task', depth: 0, checked: true, taskIndex: 2, runs: [{ text: 'Bread' }] },
      { type: 'bullet', depth: 0, runs: [{ text: 'Bullet' }] },
      { type: 'ordered', depth: 0, runs: [{ text: 'First' }] },
      { type: 'paragraph', runs: [{ text: 'let x = 1;', code: true }] },
      { type: 'task', depth: 0, checked: false, taskIndex: 3, runs: [{ text: 'Quoted task' }] },
    ]);
  });

  it('uses the first line of text when the note has no title', () => {
    expect(buildStickyDisplayModel(note(JSON.stringify(doc)))!.title).toBe('Groceries');
    expect(stickyTitle({ title: '' }, '')).toBe('Untitled');
  });

  it('never builds content for a locked note', () => {
    expect(buildStickyDisplayModel(note('', { locked: true, title: 'Secret' }))).toBeNull();
  });

  it(`cuts long notes at ${STICKY_TEXT_MAX} characters and says so`, () => {
    const long: RichTextDoc = { type: 'doc', content: Array.from({ length: 50 }, () => p(text('x'.repeat(200)))) };
    const model = buildStickyDisplayModel(note(JSON.stringify(long)))!;
    const total = model.blocks.flatMap((b) => b.runs).reduce((n, r) => n + r.text.length, 0);
    expect(total).toBe(STICKY_TEXT_MAX);
    expect(model.truncated).toBe(true);
  });

  it('shows a legacy markdown note read-only: no block carries a taskIndex', () => {
    const md = note('# Plan\n\n- [ ] one\n- [x] two', { bodyFormat: 'markdown' });
    expect(stickyBodyKind(md)).toBe('markdown');
    const model = buildStickyDisplayModel(md, markdownToRichDoc)!;
    expect(model.blocks.length).toBeGreaterThan(0);
    expect(model.blocks.some((b) => 'taskIndex' in b)).toBe(false);
    // Read-only whatever the import makes of it, even when given a doc with task items.
    const withTasks = buildStickyDisplayModel(md, () => doc)!;
    expect(withTasks.blocks.filter((b) => b.type === 'task')).toHaveLength(4);
    expect(withTasks.blocks.some((b) => 'taskIndex' in b)).toBe(false);
  });

  it('shows a markdown body as its lines when the markdown import is not loaded', () => {
    const model = buildStickyDisplayModel(note('one\n\ntwo', { bodyFormat: 'markdown' }))!;
    expect(model.blocks).toEqual([
      { type: 'paragraph', runs: [{ text: 'one' }] },
      { type: 'paragraph', runs: [{ text: 'two' }] },
    ]);
  });

  it('reads a body with no format the way the editor does (JSON first, else markdown)', () => {
    expect(stickyBodyKind({ body: JSON.stringify(doc) })).toBe('prosemirror');
    expect(stickyBodyKind({ body: '- [ ] a' })).toBe('markdown');
    expect(stickyBodyKind({ body: '   ' })).toBe('empty');
    expect(stickyBodyKind({ body: '{not json', bodyFormat: 'prosemirror' })).toBe('unreadable');
  });
});
