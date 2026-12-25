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
 * find out why the output changed.
 *
 * Adding cases (for example a new compat fixture body, or a new source below). Expected outputs must come from
 * the versions in `generatedWith`, never from the versions under test, or the new case would freeze the
 * upgrade's behaviour instead of the shipped one:
 *   1. `git worktree add /tmp/wt-floor <ref whose lockfile has the generatedWith versions>` and `npm ci` there.
 *   2. Copy this file (and any new compat fixture) into that worktree, with the current corpus.json.
 *   3. There: `CADENCE_WRITE_ROUNDTRIP_CORPUS=1 npx vitest run src/lib/richTextRoundTrip.golden.test.ts`.
 *      The writer refuses to run when the installed versions differ from `generatedWith`, appends only cases
 *      whose name (or legacy body) is not frozen yet, never rewrites an existing case, and records the versions
 *      each new case was generated with in that case's own `generatedWith`.
 *   4. Copy corpus.json back, check `git diff` only adds cases, then run this test on the versions under test.
 *   5. `git worktree remove /tmp/wt-floor`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Editor } from '@tiptap/core';
import { generateJSON } from '@tiptap/html';
import type { AttributeSpec } from '@tiptap/pm/model';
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

/** Installed package versions a case was generated with. Absent on the first cases: they use the top-level one. */
type GeneratedWith = Record<string, string>;

type MarkdownCase = {
  name: string;
  generatedWith?: GeneratedWith;
  markdown: string;
  /** `markdownToRichDoc(markdown)` at generation time. */
  doc: RichTextDoc;
  /** Body the editor saves after opening the legacy note unchanged. */
  savedBody: string;
};

type ProseMirrorCase = {
  name: string;
  generatedWith?: GeneratedWith;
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
  generatedWith: GeneratedWith;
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
  // Frozen while the schema only enabled heading levels 1-3; see DELIBERATE_CHANGES.
  { name: 'headings-4-to-6', markdown: '#### Four\n\n##### Five *em*\n\n###### Six\n\ntext' },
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

const text = (value: string, marks?: RichTextDoc['marks']): RichTextDoc =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const paragraph = (...content: RichTextDoc[]): RichTextDoc => ({ type: 'paragraph', content });
const cell = (type: 'tableCell' | 'tableHeader', attrs: Record<string, unknown>, value: string): RichTextDoc => ({
  type,
  attrs,
  content: [paragraph(text(value))],
});

/**
 * Hand-written stored documents with non-default attribute values. They are not built through `generateJSON`:
 * the `all-nodes` HTML above has `language-typescript` and `language-mermaid` code blocks, and both were frozen
 * as `language: "plaintext"`, so HTML parsing in this test environment cannot be relied on to carry attributes.
 * Real notes store values like these (RichTextCodeBlock persists `language` and `collapsed`, column resizing
 * persists `colwidth`, pasted links keep their `target`/`rel`/`class`).
 */
const ATTRIBUTE_DOCS: { name: string; doc: RichTextDoc }[] = [
  {
    name: 'attrs-code-blocks',
    doc: {
      type: 'doc',
      content: [
        { type: 'codeBlock', attrs: { language: 'mermaid', collapsed: true }, content: [text('graph TD\n  A-->B')] },
        { type: 'codeBlock', attrs: { language: 'mermaid', collapsed: false }, content: [text('sequenceDiagram\n  A->>B: hi')] },
        { type: 'codeBlock', attrs: { language: 'typescript', collapsed: false }, content: [text('const x: number = 1;')] },
        { type: 'codeBlock', attrs: { language: 'typescript', collapsed: true }, content: [text('type T = { a: string };')] },
        // `applyCodeBlockLanguage(editor, null)` (richTextCodeBlock.ts) stores a null language.
        { type: 'codeBlock', attrs: { language: null, collapsed: false }, content: [text('no language')] },
      ],
    },
  },
  {
    name: 'attrs-table-spans-and-widths',
    doc: {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                cell('tableHeader', { colspan: 1, rowspan: 1, colwidth: [120] }, 'H1'),
                cell('tableHeader', { colspan: 2, rowspan: 1, colwidth: [80, 60] }, 'H2 wide'),
              ],
            },
            {
              type: 'tableRow',
              content: [
                cell('tableCell', { colspan: 1, rowspan: 2, colwidth: [120] }, 'tall'),
                cell('tableCell', { colspan: 1, rowspan: 1, colwidth: [80] }, 'b'),
                cell('tableCell', { colspan: 1, rowspan: 1, colwidth: null }, 'c'),
              ],
            },
            {
              type: 'tableRow',
              content: [
                cell('tableCell', { colspan: 1, rowspan: 1, colwidth: null }, 'd'),
                cell('tableCell', { colspan: 1, rowspan: 1, colwidth: [60] }, 'e'),
              ],
            },
          ],
        },
      ],
    },
  },
  {
    name: 'attrs-table-header-rowspan',
    doc: {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                cell('tableHeader', { colspan: 1, rowspan: 2, colwidth: [90] }, 'Side header'),
                cell('tableHeader', { colspan: 1, rowspan: 1, colwidth: null }, 'Top'),
              ],
            },
            { type: 'tableRow', content: [cell('tableCell', { colspan: 1, rowspan: 1, colwidth: null }, 'x')] },
            { type: 'tableRow', content: [cell('tableCell', { colspan: 2, rowspan: 1, colwidth: [90, 50] }, 'wide cell')] },
          ],
        },
      ],
    },
  },
  {
    // Frozen while the schema only enabled levels 1-3: a stored body with 4-6 loads and saves unchanged either way.
    name: 'attrs-headings-4-to-6',
    doc: {
      type: 'doc',
      content: [4, 5, 6].map((level) => ({
        type: 'heading',
        attrs: { level },
        content: [text(`Heading ${level}`)],
      })),
    },
  },
  {
    name: 'attrs-images',
    doc: {
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: {
            src: 'cadence-attachment://attachment-compat-0002',
            alt: 'architecture diagram',
            title: 'Architecture',
            attachmentId: 'attachment-compat-0002',
            width: 480,
            height: 270,
          },
        },
        {
          type: 'image',
          attrs: { src: 'https://example.com/photo.png', alt: 'remote', title: 'Remote "quoted" title' },
        },
      ],
    },
  },
  {
    name: 'attrs-links',
    doc: {
      type: 'doc',
      content: [
        paragraph(
          text('Mail '),
          text('someone@example.com', [
            {
              type: 'link',
              attrs: { href: 'mailto:someone@example.com', target: '_blank', rel: 'noopener noreferrer', class: null },
            },
          ]),
          text(' and '),
          text('pasted', [
            { type: 'bold' },
            { type: 'link', attrs: { href: 'https://example.com/p?a=1&b=2', target: '_self', rel: 'nofollow', class: 'external' } },
          ]),
          text(' and '),
          text('bare', [{ type: 'link', attrs: { href: 'http://example.org/', target: null, rel: null, class: null } }]),
        ),
      ],
    },
  },
  {
    name: 'attrs-ordered-list-type',
    doc: {
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: { start: 1, type: 'a' },
          content: [{ type: 'listItem', content: [paragraph(text('alpha'))] }],
        },
        {
          type: 'orderedList',
          attrs: { start: 4, type: 'I' },
          content: [{ type: 'listItem', content: [paragraph(text('roman four'))] }],
        },
      ],
    },
  },
];

function proseMirrorSources(): { name: string; doc: RichTextDoc }[] {
  return [
    { name: 'sample-rich-doc', doc: SAMPLE_RICH_DOC },
    { name: 'all-nodes', doc: generateJSON(ALL_NODES_HTML, createRichTextExtensions('')) as RichTextDoc },
    ...ATTRIBUTE_DOCS,
  ];
}

/**
 * Attributes that need no case with a non-default value, with the reason. Every other attribute of every node
 * and mark type in the schema must have one, so a dependency that changes how an attribute is kept fails here.
 */
const NON_DEFAULT_ATTRIBUTE_EXEMPTIONS: ReadonlyMap<string, string> = new Map();

function buildMarkdownCase(name: string, markdown: string, generatedWith: GeneratedWith): MarkdownCase {
  return {
    name,
    generatedWith,
    markdown,
    doc: markdownToRichDoc(markdown),
    savedBody: openAndSave(markdown, undefined),
  };
}

function buildProseMirrorCase(name: string, body: string, generatedWith: GeneratedWith): ProseMirrorCase {
  const doc = resolveRichTextContent(body, 'prosemirror');
  const exportHtml = exportNoteContent(doc, name, 'html');
  return {
    name,
    generatedWith,
    body,
    savedBody: openAndSave(body, 'prosemirror'),
    exportHtml,
    exportMarkdown: exportNoteContent(doc, name, 'md'),
    exportText: exportNoteContent(doc, name, 'txt'),
    reimportedDoc: importFileToDoc(exportHtml, 'html'),
  };
}

const docOf = (...content: RichTextDoc[]): RichTextDoc => ({ type: 'doc', content });
const item = (type: 'listItem' | 'taskItem', checked: boolean | null, label: string, ...nested: RichTextDoc[]): RichTextDoc => ({
  type,
  ...(checked === null ? {} : { attrs: { checked } }),
  content: [paragraph(text(label)), ...nested],
});
const heading = (level: number, ...content: RichTextDoc[]): RichTextDoc => ({ type: 'heading', attrs: { level }, content });

const TASK_LISTS_DOC = docOf(
  {
    type: 'taskList',
    content: [
      item('taskItem', false, 'open'),
      item('taskItem', true, 'done'),
      item('taskItem', true, 'upper done', { type: 'taskList', content: [item('taskItem', false, 'nested open')] }),
    ],
  },
  { type: 'bulletList', content: [item('listItem', null, 'plain item')] },
);
const HEADINGS_DOC = docOf(
  heading(4, text('Four')),
  heading(5, text('Five '), { type: 'text', marks: [{ type: 'italic' }], text: 'em' }),
  heading(6, text('Six')),
  paragraph(text('text')),
);

/**
 * Fixes made on purpose in our own code (not by an upgrade): what the frozen output is expected to be now. The
 * corpus itself stays as it was written. Each one keeps more of the note than before, and none touches what a
 * stored prosemirror body opens or saves as.
 *  - `- [ ]` lines of markdown import as task items with their mark (they became one empty box and plain bullets).
 *  - `####` to `######` import as headings (they became paragraphs) and export to HTML as h4-h6 (they became h1).
 *  - A numbered list keeps its first number, and nested tasks stay nested, in a markdown export.
 */
const DELIBERATE_CHANGES: Record<string, Partial<Record<string, (frozen: string) => string>>> = {
  'task-lists': { doc: () => JSON.stringify(TASK_LISTS_DOC), savedBody: () => JSON.stringify(TASK_LISTS_DOC) },
  'headings-4-to-6': { doc: () => JSON.stringify(HEADINGS_DOC), savedBody: () => JSON.stringify(HEADINGS_DOC) },
  'all-nodes': {
    exportMarkdown: (frozen) =>
      frozen
        .replace('1. third\n2. fourth', '3. third\n4. fourth')
        .replace('      - [ ] nested task', '  - [ ] nested task'),
    exportText: (frozen) => frozen.replace('1. third\n2. fourth', '3. third\n4. fourth'),
  },
  'attrs-headings-4-to-6': {
    exportHtml: (frozen) => frozen.replace(/<h1>Heading (\d)<\/h1>/g, '<h$1>Heading $1</h$1>'),
    reimportedDoc: (frozen) =>
      frozen.replace(/"level":1(\},"content":\[\{"type":"text","text":"Heading (\d)")/g, '"level":$2$1'),
  },
  'attrs-ordered-list-type': {
    exportMarkdown: (frozen) => frozen.replace('1. roman four', '4. roman four'),
    exportText: (frozen) => frozen.replace('1. roman four', '4. roman four'),
  },
};

function expected(name: string, field: string, frozen: string): string {
  return DELIBERATE_CHANGES[name]?.[field]?.(frozen) ?? frozen;
}

function installedVersion(pkg: string): string {
  const manifest = JSON.parse(
    readFileSync(resolve(process.cwd(), 'node_modules', pkg, 'package.json'), 'utf8'),
  ) as { version: string };
  return manifest.version;
}

/** Packages whose versions must match the corpus's top-level `generatedWith` before any case is written. */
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

/**
 * Further packages the schema and import/export code load (richTextEditorExtensions.ts, richTextCodeBlock.ts,
 * richTextLowlight.ts, richTextTable.ts). Not in the first corpus's `generatedWith`, so they are recorded per case
 * from now on.
 */
const CASE_PROVENANCE_PACKAGES = [
  '@tiptap/starter-kit',
  '@tiptap/extension-code-block',
  '@tiptap/extension-code-block-lowlight',
  '@tiptap/extension-image',
  '@tiptap/extension-link',
  '@tiptap/extension-table',
  '@tiptap/extension-table-cell',
  '@tiptap/extension-table-header',
  '@tiptap/extension-table-row',
  '@tiptap/extension-task-item',
  '@tiptap/extension-task-list',
  '@tiptap/extension-highlight',
  '@tiptap/extension-underline',
  'prosemirror-tables',
  'lowlight',
  'markdown-it-task-lists',
];

function installedVersions(packages: readonly string[]): GeneratedWith {
  return Object.fromEntries(packages.map((p) => [p, installedVersion(p)]));
}

/**
 * Appends cases that are not in the corpus yet; a case already frozen is never regenerated. Refuses to write when
 * the installed versions differ from the corpus's `generatedWith`, because the new expected outputs would then
 * come from other versions than the frozen ones (see the steps at the top of this file).
 */
function writeMissingCases(): void {
  const existing: Corpus | null = existsSync(CORPUS_PATH)
    ? (JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus)
    : null;
  const versions = installedVersions(VERSIONED_PACKAGES);
  if (existing) {
    const mismatches = Object.entries(existing.generatedWith)
      .filter(([pkg, frozen]) => installedVersion(pkg) !== frozen)
      .map(([pkg, frozen]) => `${pkg}: corpus ${frozen}, installed ${installedVersion(pkg)}`);
    if (mismatches.length > 0) {
      throw new Error(
        `Refusing to write the round-trip corpus on other versions than its generatedWith:\n${mismatches.join('\n')}\n` +
          'Write new cases on a checkout that has the generatedWith versions (steps at the top of this file).',
      );
    }
  }
  const caseVersions: GeneratedWith = { ...versions, ...installedVersions(CASE_PROVENANCE_PACKAGES) };
  const markdownCases = [...(existing?.markdownCases ?? [])];
  const frozenMarkdown = new Set(markdownCases.map((c) => c.markdown));
  let fixtureIndex = markdownCases.filter((c) => c.name.startsWith('compat-fixture-body-')).length;
  for (const body of compatFixtureLegacyBodies()) {
    if (frozenMarkdown.has(body)) continue;
    fixtureIndex += 1;
    markdownCases.push(buildMarkdownCase(`compat-fixture-body-${fixtureIndex}`, body, caseVersions));
  }
  for (const source of MARKDOWN_SOURCES) {
    if (markdownCases.some((c) => c.name === source.name)) continue;
    markdownCases.push(buildMarkdownCase(source.name, source.markdown, caseVersions));
  }
  const proseMirrorCases = [...(existing?.proseMirrorCases ?? [])];
  for (const source of proseMirrorSources()) {
    if (proseMirrorCases.some((c) => c.name === source.name)) continue;
    // A stored prosemirror body is what the editor wrote, so the source goes through the editor once.
    const body = openAndSave(serializeRichDoc(source.doc), 'prosemirror');
    proseMirrorCases.push(buildProseMirrorCase(source.name, body, caseVersions));
  }
  const corpus: Corpus = {
    _comment:
      'Frozen by src/lib/richTextRoundTrip.golden.test.ts. Stored note bodies and what opening, saving, exporting and re-importing them produced on the generatedWith versions (a case without its own generatedWith uses the top-level one). Never edit a case to make it pass; add cases only as the steps at the top of that file say.',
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

  it('gives every attribute of every node and mark type a non-default value in some prosemirror case', () => {
    const nonDefault = new Set<string>();
    const editor = new Editor({ extensions: createRichTextExtensions('') });
    try {
      const specs = new Map<string, Record<string, AttributeSpec>>();
      for (const [name, type] of Object.entries(editor.schema.nodes)) specs.set(name, type.spec.attrs ?? {});
      for (const [name, type] of Object.entries(editor.schema.marks)) specs.set(`mark:${name}`, type.spec.attrs ?? {});
      const note = (owner: string, attrs: Record<string, unknown> | undefined) => {
        const spec = specs.get(owner) ?? {};
        for (const [attr, value] of Object.entries(attrs ?? {})) {
          const fallback: unknown = spec[attr]?.default;
          if (JSON.stringify(value) !== JSON.stringify(fallback)) nonDefault.add(`${owner}.${attr}`);
        }
      };
      const walk = (node: RichTextDoc) => {
        note(node.type, node.attrs);
        for (const mark of node.marks ?? []) note(`mark:${mark.type}`, mark.attrs);
        for (const child of node.content ?? []) walk(child);
      };
      for (const c of corpus.proseMirrorCases) walk(JSON.parse(c.body) as RichTextDoc);
      for (const [owner, attrs] of specs) {
        for (const attr of Object.keys(attrs)) {
          const key = `${owner}.${attr}`;
          if (NON_DEFAULT_ATTRIBUTE_EXEMPTIONS.has(key)) continue;
          expect(nonDefault.has(key), `no corpus case stores a non-default ${key}`).toBe(true);
        }
      }
    } finally {
      editor.destroy();
    }
  });

  it('has prosemirror cases with every heading level 1-6', () => {
    const levels = new Set<unknown>();
    const walk = (node: RichTextDoc) => {
      if (node.type === 'heading') levels.add(node.attrs?.level);
      for (const child of node.content ?? []) walk(child);
    };
    for (const c of corpus.proseMirrorCases) walk(JSON.parse(c.body) as RichTextDoc);
    expect([1, 2, 3, 4, 5, 6].filter((level) => !levels.has(level))).toEqual([]);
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
      expect(serializeRichDoc(markdownToRichDoc(c.markdown))).toBe(expected(c.name, 'doc', serializeRichDoc(c.doc)));
    });

    it('opens and saves to the same body, and opening alone is a no-op', () => {
      const saved = openAndSave(c.markdown, undefined);
      expect(saved).toBe(expected(c.name, 'savedBody', c.savedBody));
      expect(
        noteBodyPatchIsNoOp({ body: c.markdown }, { body: saved, bodyFormat: 'prosemirror' }),
      ).toBe(true);
    });
  });

  describe.each(corpus.proseMirrorCases.map((c) => [c.name, c] as const))('prosemirror body: %s', (_name, c) => {
    it('opens and saves to the frozen body, and opening alone is a no-op', () => {
      const saved = openAndSave(c.body, 'prosemirror');
      expect(saved).toBe(c.savedBody);
      // Whether the note would be written back after only being opened, as the editor's flush decides it.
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
      expect(html).toBe(expected(c.name, 'exportHtml', c.exportHtml));
      expect(exportNoteContent(doc, c.name, 'md')).toBe(expected(c.name, 'exportMarkdown', c.exportMarkdown));
      expect(exportNoteContent(doc, c.name, 'txt')).toBe(expected(c.name, 'exportText', c.exportText));
      expect(serializeRichDoc(importFileToDoc(html, 'html'))).toBe(
        expected(c.name, 'reimportedDoc', serializeRichDoc(c.reimportedDoc)),
      );
    });
  });
});
