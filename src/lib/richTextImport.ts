import MarkdownIt from 'markdown-it';
import type StateCore from 'markdown-it/lib/rules_core/state_core.mjs';
import type Token from 'markdown-it/lib/token.mjs';
import markdownItTaskLists from 'markdown-it-task-lists';
import { generateJSON } from '@tiptap/html';
import { createRichTextExtensions } from './richTextEditorExtensions';
import {
  EMPTY_RICH_DOC,
  parseRichDoc,
  type RichTextBodyFormat,
  type RichTextDoc,
} from './richText';

const CHECKBOX = /^<input class="task-list-item-checkbox"/;
const isListOpen = (t: Token) => t.type === 'bullet_list_open' || t.type === 'ordered_list_open';
const isListClose = (t: Token) => t.type === 'bullet_list_close' || t.type === 'ordered_list_close';

/** Drop the plugin's checkbox (and its label) from the item text; null = the item has none. */
function takeCheckbox(inline: Token | undefined): boolean | null {
  const children = inline?.children;
  const at = children?.findIndex((c) => c.type === 'html_inline' && CHECKBOX.test(c.content)) ?? -1;
  if (!inline || !children) return null;
  if (at === -1) {
    // An empty item (`- [ ]`): the plugin wants text after the box, our own export writes none.
    const empty = /^\[([ xX])\]$/.exec(inline.content.trim());
    if (!empty) return null;
    inline.children = [];
    return empty[1] !== ' ';
  }
  const checked = /\bchecked\b/.test(children[at]!.content.replace('task-list-item-checkbox', ''));
  // `<label><input>text</label>`, added by the plugin around the whole line.
  const from = children[at - 1]?.content === '<label>' ? at - 1 : at;
  children.splice(from, at - from + 1);
  if (from < at && children[children.length - 1]?.content === '</label>') children.pop();
  return checked;
}

/** The plugin cuts `[ ]` and leaves the space that followed it. */
function trimLeadingSpace(inline: Token): void {
  const first = inline.children?.[0];
  if (first?.type === 'text') first.content = first.content.replace(/^ /, '');
}

/**
 * Turn the items markdown-it-task-lists marked into Tiptap's taskList / taskItem. A Tiptap list holds one
 * kind of item, so a list that mixes checkboxes and plain bullets becomes consecutive lists, in order.
 * Numbered lists have no task form: their `[ ]` / `[x]` stays as text, so the mark is not lost.
 */
function taskListsForTiptap(state: StateCore): void {
  const out: Token[] = [];
  const lists: { open: Token; task: boolean | null }[] = [];
  state.tokens.forEach((token, i) => {
    // A list item has to start with text: a small heading there would leave the item and cut the list in two.
    if (token.type === 'heading_open' && /^h[456]$/.test(token.tag) && state.tokens[i - 1]?.type === 'list_item_open') {
      const close = state.tokens[i + 2]!;
      [token.type, close.type, token.tag, close.tag] = ['paragraph_open', 'paragraph_close', 'p', 'p'];
    }
    if (isListOpen(token)) {
      lists.push({ open: token, task: null });
    } else if (isListClose(token)) {
      lists.pop();
    } else if (token.type === 'list_item_open') {
      const list = lists[lists.length - 1]!;
      const inline = state.tokens[i + 1]?.type === 'paragraph_open' ? state.tokens[i + 2] : undefined;
      let checked = takeCheckbox(inline);
      if (checked !== null && list.open.type === 'ordered_list_open') {
        const text = new state.Token('text', '', 0);
        text.content = checked ? '[x] ' : '[ ] ';
        trimLeadingSpace(inline!);
        inline!.children!.unshift(text);
        checked = null;
      }
      const task = checked !== null;
      if (list.task !== null && list.task !== task) {
        const close = new state.Token('bullet_list_close', 'ul', -1);
        const open = new state.Token('bullet_list_open', 'ul', 1);
        close.block = open.block = true;
        close.level = open.level = list.open.level;
        out.push(close, open);
        list.open = open;
      }
      list.task = task;
      list.open.attrs = (list.open.attrs ?? []).filter(([name]) => name !== 'class');
      token.attrs = null;
      if (task) {
        list.open.attrSet('data-type', 'taskList');
        token.attrSet('data-type', 'taskItem');
        token.attrSet('data-checked', String(checked));
        trimLeadingSpace(inline!);
      }
    }
    out.push(token);
  });
  state.tokens = out;
}

// `html: true` so inline/block HTML embedded in legacy note bodies is carried
// through to the intermediate HTML string instead of being silently dropped.
// It is never persisted raw: `generateJSON` re-parses it against the Tiptap
// schema below, which only emits known node/mark types (unknown or unsafe tags
// such as <script> are discarded), so this preserves content without widening
// the attack surface of the local-first editor.
function createMarkdownIt(html: boolean): MarkdownIt {
  const parser = new MarkdownIt('default', { html, linkify: true, breaks: true })
    .enable(['table', 'strikethrough'])
    .use(markdownItTaskLists, { enabled: true, label: true });
  parser.core.ruler.after('github-task-lists', 'cadence-task-lists', taskListsForTiptap);
  return parser;
}
const md = createMarkdownIt(true);
/** For markdown a program wrote: `<` stays text, so `List<String>` loses no word. */
const mdTextOnly = createMarkdownIt(false);

/** Extensions frozen for import — placeholder text doesn't affect parse output. */
const importExtensions = createRichTextExtensions('');

/**
 * Convert legacy Cadence markdown (GFM-style notes / todo bodies) into
 * ProseMirror JSON for the rich editor. HTML is an intermediate step only
 * and is never persisted.
 */
export function markdownToRichDoc(markdown: string, { textOnly = false }: { textOnly?: boolean } = {}): RichTextDoc {
  const trimmed = markdown.trim();
  if (!trimmed) return EMPTY_RICH_DOC;
  const html = (textOnly ? mdTextOnly : md).render(trimmed);
  const doc = generateJSON(html, importExtensions) as RichTextDoc;
  if (doc?.type === 'doc') return doc;
  return EMPTY_RICH_DOC;
}

/**
 * Normalise whatever is on disk into a ProseMirror doc for RichTextEditor.
 *
 *   - `bodyFormat: 'prosemirror'` → parse JSON string
 *   - `bodyFormat: 'markdown'` or **omitted** (legacy default) → markdown import
 *   - Already a RichTextDoc object → use as-is
 *
 * Notes/Todos pass `note.body` + optional `note.bodyFormat`. Legacy rows have
 * no bodyFormat → markdown path. After first edit, persist prosemirror JSON.
 */
export function resolveRichTextContent(
  input: RichTextDoc | string | null | undefined,
  bodyFormat?: RichTextBodyFormat,
): RichTextDoc {
  if (input == null) return EMPTY_RICH_DOC;
  if (typeof input !== 'string') {
    return input.type === 'doc' ? input : EMPTY_RICH_DOC;
  }
  const trimmed = input.trim();
  if (!trimmed) return EMPTY_RICH_DOC;

  if (bodyFormat === 'prosemirror') {
    return parseRichDoc(trimmed) ?? EMPTY_RICH_DOC;
  }

  if (bodyFormat === 'markdown') {
    return markdownToRichDoc(trimmed);
  }

  // Legacy default: try prosemirror JSON first (already migrated), else markdown.
  const asDoc = parseRichDoc(trimmed);
  if (asDoc) return asDoc;
  return markdownToRichDoc(trimmed);
}
