/**
 * Frozen round-trip proof for stored note content across editor/markdown dependency upgrades.
 *
 * Why: note bodies are read through markdown-it (legacy markdown, no `bodyFormat`), Tiptap/ProseMirror
 * (`bodyFormat: 'prosemirror'`) and `@tiptap/html` (HTML import/export). A dependency bump in any of them
 * can change what an existing note turns into when it is opened, and therefore what is written back on the
 * next save. The corpus in `__fixtures__/richTextRoundTrip/corpus.json` holds stored bodies and the exact
 * output the code produced when the corpus was generated, so a bump that changes any of it fails here.
 *
 * The corpus was generated with the dependency versions the support floor (2026.10.82) shipped with
 * (`generatedWith` in the corpus). The schema files (`richTextEditorExtensions.ts`, `richTextDateChip.ts`,
 * `richTextTable.ts`, `richTextCodeBlock.ts`, `richText.ts`) are unchanged since that release, so these are
 * the documents that release wrote and read.
 *
 * A failing case means the upgrade changes what users see or save. Do not edit the corpus to make it pass;
 * find out why the output changed. `CADENCE_WRITE_ROUNDTRIP_CORPUS=1 npx vitest run
 * src/lib/richTextRoundTrip.golden.test.ts` only appends cases whose name is not in the corpus yet (for example
 * a new compat fixture body); existing cases are never rewritten.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Editor } from '@tiptap/core';
import { generateJSON } from '@tiptap/html';
import { describe, expect, it } from 'vitest';
import { exportNoteContent } from './noteExport';
import { importFileToDoc } from './noteImport';
import {
  SAMPLE_LEGACY_MARKDOWN,
  SAMPLE_RICH_DOC,
  serializeRichDoc,
  type RichTextBodyFormat,
  type RichTextDoc,
} from './richText';
import { noteBodyPatchIsNoOp } from './richTextBody';
import { normalizeDocAttachmentsForStorage } from './richTextDocAttachments';
import { createRichTextExtensions } from './richTextEditorExtensions';
import { markdownToRichDoc, resolveRichTextContent } from './richTextImport';

const CORPUS_PATH = resolve(process.cwd(), 'src/lib/__fixtures__/richTextRoundTrip/corpus.json');
const COMPAT_FIXTURES_DIR = resolve(process.cwd(), 'electron/compat/fixtures');
const WRITE_CORPUS = process.env.CADENCE_WRITE_ROUNDTRIP_CORPUS === '1';

type MarkdownCase = {
  name: string;
  markdown: string;
  /** `markdownToRichDoc(markdown)` at generation time. */
  doc: RichTextDoc;
  /** Body the editor saves after opening the legacy note unchanged. */
  savedBody: string;
};

type ProseMirrorCase = {
  name: string;
  /** Stored `body` with `bodyFormat: 'prosemirror'`. */
  body: string;
  savedBody: string;
  exportHtml: string;
  exportMarkdown: string;
  exportText: string;
  /** `importFileToDoc(exportHtml, 'html')`: export then "Open file as a new note". */
  reimportedDoc: RichTextDoc;
};

type Corpus = {
  _comment: string;
  generatedWith: Record<string, string>;
  markdownCases: MarkdownCase[];
  proseMirrorCases: ProseMirrorCase[];
};

/** Opens a stored body the way RichTextEditor does and returns the body its flush would persist. */
function openAndSave(body: string, format: RichTextBodyFormat | undefined): string {
  const editor = new Editor({
    extensions: createRichTextExtensions(''),
    content: resolveRichTextContent(body, format),
  });
  try {
    return serializeRichDoc(normalizeDocAttachmentsForStorage(editor.getJSON() as RichTextDoc));
  } finally {
    editor.destroy();
  }
}

/** Legacy markdown bodies every compat fixture release wrote (notes and tasks), deduplicated. */
function compatFixtureLegacyBodies(): string[] {
  const bodies = new Set<string>();
  for (const label of readdirSync(COMPAT_FIXTURES_DIR)) {
    const file = resolve(COMPAT_FIXTURES_DIR, label, 'exports/workspace.json');
    if (!existsSync(file)) continue;
    const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    for (const key of ['notes', 'todoItems', 'items']) {
      const rows = data[key];
      if (!Array.isArray(rows)) continue;
      for (const row of rows as { body?: unknown; bodyFormat?: unknown }[]) {
        if (typeof row.body === 'string' && row.bodyFormat !== 'prosemirror') bodies.add(row.body);
      }
    }
  }
  return [...bodies].sort();
}

const MARKDOWN_SOURCES: { name: string; markdown: string }[] = [
  { name: 'sample-legacy-markdown', markdown: SAMPLE_LEGACY_MARKDOWN },
  {
    name: 'headings-and-marks',
    markdown:
      '# Title\n\n## Second *italic* **bold** ~~strike~~ `code`\n\n### Third\n\nText with _under_ and ***both*** and **bold _nested_**.',
  },
  {
    name: 'lists',
    markdown:
      '- one\n- two\n  - nested a\n  - nested b\n    1. deep\n- three\n\n3. starts at three\n4. four\n\n* star item\n+ plus item',
  },
  { name: 'task-lists', markdown: '- [ ] open\n- [x] done\n- [X] upper done\n  - [ ] nested open\n- plain item' },
  {
    name: 'table',
    markdown: '| Left | Center | Right |\n|:-----|:------:|------:|\n| a | **b** | `c` |\n| d | [e](https://e.example) | f \\| g |',
  },
  {
    name: 'links-and-linkify',
    markdown:
      '[text](https://example.com "Title") and <https://auto.example/x> and bare https://cadence.example/path?q=1&r=2 and www.example.org and mail me at a.person@example.co or mailto:x@y.example.',
  },
  {
    name: 'reference-definitions',
    markdown: 'See [the docs][docs] and [other].\n\n[docs]: https://example.com/a\n  "Multi-line\n  title"\n[other]: <https://example.com/b c>',
  },
  {
    name: 'code',
    markdown:
      '```ts\nconst a: number = 1;\n```\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n    indented code\n    line two\n\n~~~\ntilde fence\n~~~',
  },
  { name: 'blockquote-and-rule', markdown: '> quote line\n> second line\n>\n> - list in quote\n\n---\n\nafter rule\n\n***' },
  {
    name: 'inline-and-block-html',
    markdown:
      'Text <u>under</u> <mark>marked</mark> <s>gone</s> <span style="color:red">span</span><br>next line\n\n<div>block <b>html</b></div>\n\n<script>alert(1)</script>\n\n<!-- comment -->',
  },
  { name: 'breaks-and-quotes', markdown: 'line one\nline two "quoted" \'single\' -- dash ... (c) (tm)\nthird line  \nhard break' },
  { name: 'unmatched-quotes', markdown: 'a" b" c" d\' e\' f" "g' },
  { name: 'entities-and-escapes', markdown: '&amp; &copy; &#169; &nbsp;x \\*not em\\* 5 < 6 > 4 \\# not heading' },
  {
    name: 'images',
    markdown:
      '![alt text](cadence-attachment://attachment-compat-0001) and ![remote](https://example.com/p.png "t")\n\ncadence-attachment://attachment-compat-0002',
  },
  { name: 'unicode-tr', markdown: 'Çalışma notları: ğüşöçİı — İstanbul ✅ 日本語\n\n- Görev: «tırnak»' },
  { name: 'setext-headings', markdown: 'Big title\n=========\n\nSmall title\n-----------\n\nparagraph' },
  { name: 'empty-ish', markdown: '\n\n  \n\ntext after blank lines\n\n\n' },
];

const ALL_NODES_HTML = [
  '<h1>Heading one</h1><h2>Heading <em>two</em></h2><h3>Heading three</h3>',
  '<p>Plain <strong>bold</strong> <em>italic</em> <u>under</u> <s>strike</s> <code>code</code> ',
  '<mark>highlight</mark> <a href="https://example.com/x" target="_blank">link</a><br>after break</p>',
  '<ul><li><p>bullet</p><ul><li><p>nested bullet</p></li></ul></li></ul>',
  '<ol start="3"><li><p>third</p></li><li><p>fourth</p></li></ol>',
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>done task</p></li>',
  '<li data-type="taskItem" data-checked="false"><p>open task</p><ul data-type="taskList">',
  '<li data-type="taskItem" data-checked="false"><p>nested task</p></li></ul></li></ul>',
  '<pre><code class="language-typescript">const x = 1;\nconst y = 2;</code></pre>',
  '<pre><code class="language-mermaid">graph TD\n  A--&gt;B</code></pre>',
  '<blockquote><p>quoted</p></blockquote><hr>',
  '<p><img src="cadence-attachment://attachment-compat-0001" data-attachment-id="attachment-compat-0001" ',
  'width="320" height="200" alt="diagram" class="rich-editor-image"></p>',
  '<table><tbody><tr><th><p>H1</p></th><th colspan="2"><p>H2 wide</p></th></tr>',
  '<tr><td><p>a</p></td><td><p><strong>b</strong></p></td><td><p>c</p></td></tr></tbody></table>',
  '<p>Due <time data-date-chip="" data-iso="2026-12-24" data-label="Dec 24">Dec 24</time> ok</p>',
  '<p>Unicode: Çalışma ğüşöçİı ✅</p>',
].join('');

function proseMirrorSources(): { name: string; doc: RichTextDoc }[] {
  return [
    { name: 'sample-rich-doc', doc: SAMPLE_RICH_DOC },
    { name: 'all-nodes', doc: generateJSON(ALL_NODES_HTML, createRichTextExtensions('')) as RichTextDoc },
  ];
}

function buildMarkdownCase(name: string, markdown: string): MarkdownCase {
  return { name, markdown, doc: markdownToRichDoc(markdown), savedBody: openAndSave(markdown, undefined) };
}

function buildProseMirrorCase(name: string, body: string): ProseMirrorCase {
  const doc = resolveRichTextContent(body, 'prosemirror');
  const exportHtml = exportNoteContent(doc, name, 'html');
  return {
    name,
    body,
    savedBody: openAndSave(body, 'prosemirror'),
    exportHtml,
    exportMarkdown: exportNoteContent(doc, name, 'md'),
    exportText: exportNoteContent(doc, name, 'txt'),
    reimportedDoc: importFileToDoc(exportHtml, 'html'),
  };
}

function installedVersion(pkg: string): string {
  const manifest = JSON.parse(
    readFileSync(resolve(process.cwd(), 'node_modules', pkg, 'package.json'), 'utf8'),
  ) as { version: string };
  return manifest.version;
}

const VERSIONED_PACKAGES = [
  '@tiptap/core',
  '@tiptap/html',
  '@tiptap/pm',
  'prosemirror-model',
  'prosemirror-view',
  'markdown-it',
  'linkify-it',
  'zeed-dom',
];

/** Appends cases that are not in the corpus yet; a case already frozen is never regenerated. */
function writeMissingCases(): void {
  const existing: Corpus | null = existsSync(CORPUS_PATH)
    ? (JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus)
    : null;
  const versions = Object.fromEntries(VERSIONED_PACKAGES.map((p) => [p, installedVersion(p)]));
  const markdownCases = [...(existing?.markdownCases ?? [])];
  const frozenMarkdown = new Set(markdownCases.map((c) => c.markdown));
  let fixtureIndex = markdownCases.filter((c) => c.name.startsWith('compat-fixture-body-')).length;
  for (const body of compatFixtureLegacyBodies()) {
    if (frozenMarkdown.has(body)) continue;
    fixtureIndex += 1;
    markdownCases.push(buildMarkdownCase(`compat-fixture-body-${fixtureIndex}`, body));
  }
  for (const source of MARKDOWN_SOURCES) {
    if (markdownCases.some((c) => c.name === source.name)) continue;
    markdownCases.push(buildMarkdownCase(source.name, source.markdown));
  }
  const proseMirrorCases = [...(existing?.proseMirrorCases ?? [])];
  for (const source of proseMirrorSources()) {
    if (proseMirrorCases.some((c) => c.name === source.name)) continue;
    // A stored prosemirror body is what the editor wrote, so the source goes through the editor once.
    proseMirrorCases.push(buildProseMirrorCase(source.name, openAndSave(serializeRichDoc(source.doc), 'prosemirror')));
  }
  const corpus: Corpus = {
    _comment:
      'Frozen by src/lib/richTextRoundTrip.golden.test.ts. Stored note bodies and what opening, saving, exporting and re-importing them produced on the generatedWith versions. Never edit a case to make it pass.',
    generatedWith: existing?.generatedWith ?? versions,
    markdownCases,
    proseMirrorCases,
  };
  writeFileSync(CORPUS_PATH, `${JSON.stringify(corpus, null, 2)}\n`);
}

if (WRITE_CORPUS) writeMissingCases();

const corpus = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus;

describe('rich text round-trip corpus (frozen)', () => {
  it('covers every legacy body in the compat fixtures', () => {
    const frozen = new Set(corpus.markdownCases.map((c) => c.markdown));
    for (const body of compatFixtureLegacyBodies()) {
      expect(frozen.has(body), `compat fixture body missing from corpus: ${body}`).toBe(true);
    }
  });

  it('has prosemirror cases that exercise every node and mark type of the schema', () => {
    const seen = new Set<string>();
    const walk = (node: RichTextDoc) => {
      seen.add(node.type);
      for (const mark of node.marks ?? []) seen.add(`mark:${mark.type}`);
      for (const child of node.content ?? []) walk(child);
    };
    for (const c of corpus.proseMirrorCases) walk(JSON.parse(c.body) as RichTextDoc);
    const editor = new Editor({ extensions: createRichTextExtensions('') });
    try {
      const nodeTypes = Object.keys(editor.schema.nodes).filter((t) => t !== 'text');
      const markTypes = Object.keys(editor.schema.marks).map((t) => `mark:${t}`);
      for (const t of [...nodeTypes, ...markTypes]) expect(seen.has(t), `no corpus case uses ${t}`).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  describe.each(corpus.markdownCases.map((c) => [c.name, c] as const))('legacy markdown: %s', (_name, c) => {
    it('imports to the same document', () => {
      expect(serializeRichDoc(markdownToRichDoc(c.markdown))).toBe(serializeRichDoc(c.doc));
    });

    it('opens and saves to the same body, and opening alone is a no-op', () => {
      const saved = openAndSave(c.markdown, undefined);
      expect(saved).toBe(c.savedBody);
      expect(
        noteBodyPatchIsNoOp({ body: c.markdown }, { body: saved, bodyFormat: 'prosemirror' }),
      ).toBe(true);
    });
  });

  describe.each(corpus.proseMirrorCases.map((c) => [c.name, c] as const))('prosemirror body: %s', (_name, c) => {
    it('opens and saves byte-identical, and opening alone is a no-op', () => {
      const saved = openAndSave(c.body, 'prosemirror');
      expect(saved).toBe(c.savedBody);
      expect(saved).toBe(c.body);
      expect(
        noteBodyPatchIsNoOp(
          { body: c.body, bodyFormat: 'prosemirror' },
          { body: saved, bodyFormat: 'prosemirror' },
        ),
      ).toBe(true);
    });

    it('exports and re-imports the same output', () => {
      const doc = resolveRichTextContent(c.body, 'prosemirror');
      const html = exportNoteContent(doc, c.name, 'html');
      expect(html).toBe(c.exportHtml);
      expect(exportNoteContent(doc, c.name, 'md')).toBe(c.exportMarkdown);
      expect(exportNoteContent(doc, c.name, 'txt')).toBe(c.exportText);
      expect(serializeRichDoc(importFileToDoc(html, 'html'))).toBe(serializeRichDoc(c.reimportedDoc));
    });
  });
});
