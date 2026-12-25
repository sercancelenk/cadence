import { describe, expect, it } from 'vitest';
import { exportNoteContent } from './noteExport';
import { EMPTY_RICH_DOC, parseRichDoc, type RichTextDoc } from './richText';
import { markdownToRichDoc, resolveRichTextContent } from './richTextImport';

describe('richTextImport', () => {
  it('imports legacy markdown into a doc node', () => {
    const doc = markdownToRichDoc('## Hello\n\n**bold** text');
    expect(doc.type).toBe('doc');
    expect(doc.content?.length).toBeGreaterThan(0);
  });

  it('resolveRichTextContent treats unknown format as markdown (legacy default)', () => {
    const doc = resolveRichTextContent('## Legacy\n\n- item');
    expect(doc.type).toBe('doc');
  });

  it('resolveRichTextContent reads prosemirror JSON strings', () => {
    const raw = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }],
    });
    const doc = resolveRichTextContent(raw, 'prosemirror');
    expect(parseRichDoc(raw)).toEqual(doc);
  });

  it('imports GFM task list checkboxes', () => {
    const doc = markdownToRichDoc('- [ ] open\n- [x] done');
    const json = JSON.stringify(doc);
    expect(json).toContain('taskList');
    expect(json).toContain('done');
  });

  describe('task lists', () => {
    /** `[x] text` / `- text` / `1. text` per item, two spaces per nesting level. */
    const outline = (markdown: string): string[] => {
      const lines: string[] = [];
      const text = (n: RichTextDoc): string => n.text ?? (n.content ?? []).map(text).join('');
      const walk = (n: RichTextDoc, depth: number) => {
        for (const item of n.content ?? []) {
          const [first, ...rest] = item.content ?? [];
          const mark =
            n.type === 'taskList' ? (item.attrs?.checked ? '[x]' : '[ ]') : n.type === 'orderedList' ? '1.' : '-';
          lines.push(`${'  '.repeat(depth)}${mark} ${first ? text(first) : ''}`);
          rest.forEach((child) => walk(child, depth + 1));
        }
      };
      (markdownToRichDoc(markdown).content ?? []).forEach((list) => walk(list, 0));
      return lines;
    };

    it('keeps every item, its text and its mark', () => {
      expect(outline('- [ ] open\n- [x] done\n- [X] also done')).toEqual(['[ ] open', '[x] done', '[x] also done']);
    });

    it('keeps nested and loose items', () => {
      expect(outline('- [ ] a\n  - [x] b\n  - [ ] c\n- [x] d')).toEqual(['[ ] a', '  [x] b', '  [ ] c', '[x] d']);
      expect(outline('- [ ] a\n\n- [x] b')).toEqual(['[ ] a', '[x] b']);
      expect(outline('- plain\n  - [x] b\n- plain 2')).toEqual(['- plain', '  [x] b', '- plain 2']);
    });

    it('splits a list that mixes boxes and bullets, in order', () => {
      expect(outline('- plain\n- [x] boxed\n- [ ] boxed 2\n- plain 2')).toEqual([
        '- plain',
        '[x] boxed',
        '[ ] boxed 2',
        '- plain 2',
      ]);
    });

    it('keeps the mark of a numbered item as text', () => {
      expect(outline('1. [x] first\n2. [ ] second\n3. third')).toEqual(['1. [x] first', '1. [ ] second', '1. third']);
    });

    it('keeps formatting right after the box, and an empty box', () => {
      const doc = markdownToRichDoc('- [x] **bold** and [link](https://example.com)');
      const paragraph = doc.content![0]!.content![0]!.content![0]!;
      expect(paragraph.content![0]).toMatchObject({ text: 'bold', marks: [{ type: 'bold' }] });
      expect(outline('- [ ]\n- [x] b')).toEqual(['[ ] ', '[x] b']);
    });

    it('takes one box and keeps a second one as text', () => {
      expect(outline('- [x] [ ]\n- [ ] [x]\n- [x] [x] a')).toEqual(['[x] [ ]', '[ ] [x]', '[x] [x] a']);
    });

    it('leaves text that only looks like a box alone', () => {
      expect(outline('- [y] no\n- a [x] b')).toEqual(['- [y] no', '- a [x] b']);
    });

    it('comes back the same after export to markdown and import', () => {
      const markdown = '- [ ] a\n  - [x] b\n- [x] c\n- [ ]';
      const doc = markdownToRichDoc(markdown);
      const again = markdownToRichDoc(exportNoteContent(doc, 'T', 'md').replace('# T\n\n', ''));
      expect(again).toEqual(doc);
    });
  });

  it('keeps headings 4 to 6 as headings, also through an export', () => {
    const doc = markdownToRichDoc('#### Four\n\n##### Five\n\n###### Six');
    expect(doc.content!.map((n) => [n.type, n.attrs?.level])).toEqual([
      ['heading', 4],
      ['heading', 5],
      ['heading', 6],
    ]);
    expect(exportNoteContent(doc, 'T', 'md')).toBe('# T\n\n#### Four\n\n##### Five\n\n###### Six\n');
    expect(exportNoteContent(doc, 'T', 'html')).toContain('<h5>Five</h5>');
  });

  it('keeps a list whole when an item starts with a small heading', () => {
    const doc = markdownToRichDoc('- one\n- #### two\n- three');
    expect(doc.content).toHaveLength(1);
    expect(exportNoteContent(doc, 'T', 'md')).toBe('# T\n\n- one\n- two\n- three\n');
  });

  it('keeps the first number of a numbered list in markdown and text exports', () => {
    const doc = markdownToRichDoc('3. three\n4. four');
    expect(exportNoteContent(doc, 'T', 'md')).toBe('# T\n\n3. three\n4. four\n');
    expect(exportNoteContent(doc, 'T', 'txt')).toBe('T\n\n3. three\n4. four\n');
  });

  it('returns EMPTY_RICH_DOC for blank markdown', () => {
    expect(markdownToRichDoc('   ')).toEqual(EMPTY_RICH_DOC);
  });

  it('resolveRichTextContent handles in-memory docs and invalid objects', () => {
    const doc = { type: 'doc' as const, content: [] };
    expect(resolveRichTextContent(doc)).toBe(doc);
    expect(resolveRichTextContent({ type: 'paragraph' } as never)).toEqual(EMPTY_RICH_DOC);
    expect(resolveRichTextContent(null)).toEqual(EMPTY_RICH_DOC);
    expect(resolveRichTextContent('', 'markdown')).toEqual(EMPTY_RICH_DOC);
  });

  it('resolveRichTextContent uses explicit markdown format', () => {
    const doc = resolveRichTextContent('# Title', 'markdown');
    expect(doc.type).toBe('doc');
    expect(doc.content?.length).toBeGreaterThan(0);
  });

  it('preserves cadence-attachment image references through markdown import', () => {
    const doc = markdownToRichDoc('![diagram](cadence-attachment://att-123)');
    const json = JSON.stringify(doc);
    expect(json).toContain('"type":"image"');
    expect(json).toContain('cadence-attachment://att-123');
  });

  it('preserves inline HTML formatting instead of dropping it', () => {
    // Legacy bodies could contain raw HTML; html:true keeps it, and the Tiptap
    // schema maps <u>/<strong> to underline/bold marks rather than discarding.
    const doc = markdownToRichDoc('Plain <u>under</u> and <strong>strong</strong> text');
    const json = JSON.stringify(doc);
    expect(json).toContain('under');
    expect(json).toContain('strong');
    expect(json).toMatch(/underline|bold/);
  });

  it('drops unsafe HTML tags while keeping their text content', () => {
    const doc = markdownToRichDoc('Before <script>alert(1)</script> after');
    const json = JSON.stringify(doc);
    expect(json).not.toContain('<script');
    expect(json).not.toContain('alert(1)');
    expect(json).toContain('Before');
    expect(json).toContain('after');
  });
});
