/**
 * Text an agent wrote, as the body of a new note or task. Markdown becomes the editor's own document, and only the
 * plain building blocks below are kept: no pictures (one could name an attachment of a locked note), no HTML, and no
 * link that opens anything but a web page or a mail. What is taken out leaves its text behind.
 *
 * In its own module so the editor schema is loaded only when an agent writes.
 */
import { richPayloadFromDoc, type RichTextDoc } from '../richText';
import { richBodyFieldsFromPayload, type RichTextBodyFields } from '../richTextBody';
import { markdownToRichDoc } from '../richTextImport';

const BLOCKS = new Set([
  'doc', 'paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem', 'blockquote', 'codeBlock',
  'horizontalRule', 'table', 'tableRow', 'tableHeader', 'tableCell',
]);
const MARKS = new Set(['bold', 'italic', 'strike', 'code', 'link']);
const SAFE_LINK = /^(?:https?:\/\/|mailto:)/i;

function plain(node: RichTextDoc): RichTextDoc | null {
  if (typeof node.text === 'string') {
    const marks = (node.marks ?? []).filter((m) => MARKS.has(m.type) && (m.type !== 'link' || SAFE_LINK.test(String(m.attrs?.href ?? ''))));
    const { marks: _all, ...rest } = node;
    return marks.length ? { ...rest, marks } : rest;
  }
  if (node.type === 'hardBreak') return { type: 'hardBreak' };
  if (node.type === 'image') {
    const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt.trim() : '';
    return alt ? { type: 'text', text: alt } : null;
  }
  if (!BLOCKS.has(node.type ?? '')) return null;
  return node.content ? { ...node, content: node.content.map(plain).filter((n) => n !== null) } : node;
}

/** A picture is a block of its own in the schema; its words need a paragraph around them. */
function wrapped(doc: RichTextDoc): RichTextDoc {
  const inline = new Set(['paragraph', 'heading', 'codeBlock']);
  const walk = (node: RichTextDoc): RichTextDoc => {
    if (!node.content) return node;
    const content = node.content.map((kid) =>
      typeof kid.text === 'string' && !inline.has(node.type ?? '') ? { type: 'paragraph', content: [kid] } : walk(kid),
    );
    return { ...node, content };
  };
  return walk(doc);
}

const BOX = /^\[([ xX])\] +/;

/** A list item that starts with "[ ]" as a box to tick; null when it does not. */
function asBox(item: RichTextDoc): RichTextDoc | null {
  const [first, ...rest] = item.content ?? [];
  const [lead, ...words] = first?.type === 'paragraph' ? (first.content ?? []) : [];
  const box = typeof lead?.text === 'string' ? BOX.exec(lead.text) : null;
  if (!first || !lead?.text || !box) return null;
  const left = lead.text.slice(box[0].length);
  const content = [...(left ? [{ ...lead, text: left }] : []), ...words];
  return { type: 'taskItem', attrs: { checked: box[1] !== ' ' }, content: [content.length ? { ...first, content } : { type: 'paragraph' }, ...rest] };
}

/** Lists whose items start with "[ ]" become checklists; a mixed list is split where its kind changes. */
function withBoxes(node: RichTextDoc): RichTextDoc[] {
  const here = node.content ? { ...node, content: node.content.flatMap(withBoxes) } : node;
  if (here.type !== 'bulletList') return [here];
  const runs: RichTextDoc[] = [];
  for (const item of here.content ?? []) {
    const box = asBox(item);
    const type = box ? 'taskList' : 'bulletList';
    const last = runs[runs.length - 1];
    if (last?.type === type) last.content!.push(box ?? item);
    else runs.push(box ? { type, content: [box] } : { ...here, content: [item] });
  }
  return runs;
}

function agentDoc(markdown: string): RichTextDoc {
  const doc = plain(markdownToRichDoc(markdown, { textOnly: true })) ?? { type: 'doc', content: [] };
  return withBoxes(wrapped(doc))[0]!;
}

/** Cadence shows a note's first line as its title, so the title goes in front of the text unless it is there already. */
export function agentNoteBody(title: string, markdown: string): RichTextBodyFields {
  const doc = agentDoc(markdown);
  const first = doc.content?.[0];
  const said = (first?.content ?? []).map((n) => n.text ?? '').join('').trim();
  const heading: RichTextDoc = { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: title }] };
  const rest = (doc.content ?? []).filter((n) => n.type !== 'paragraph' || n.content?.length);
  return richBodyFieldsFromPayload(richPayloadFromDoc({ type: 'doc', content: said === title ? doc.content : [heading, ...rest] }));
}

export function agentTaskBody(markdown: string): RichTextBodyFields {
  return richBodyFieldsFromPayload(richPayloadFromDoc(agentDoc(markdown)));
}
