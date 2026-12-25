/**
 * A note's or task's body as the text an agent reads: light markdown (headings, boxes, tables), link addresses
 * in brackets, `[image]` in place of a picture. Tables keep their shape so a "Password" column can be masked.
 */
import { parseRichDoc, type RichTextDoc } from '../richText';
import { fileAttachmentFromAttrs } from '../richTextFileAttachment';
import { plainTextFromBodyFields, type RichTextBodyFields } from '../richTextBody';

const INLINE_BREAK = 'hardBreak';

/** Neither the content nor the name is given: a name can say as much as the file. */
const pictureOrFile = (node: RichTextDoc): string => (fileAttachmentFromAttrs(node.attrs) ? '[file]' : '[image]');

function inlineText(node: RichTextDoc): string {
  if (typeof node.text === 'string') {
    const href = node.marks?.find((m) => m.type === 'link')?.attrs?.href;
    return typeof href === 'string' && href && href !== node.text ? `${node.text} (${href})` : node.text;
  }
  if (node.type === INLINE_BREAK) return '\n';
  if (node.type === 'image') return pictureOrFile(node);
  if (node.type === 'dateChip') {
    const { label, iso } = node.attrs ?? {};
    return typeof label === 'string' && label ? label : typeof iso === 'string' ? iso : '';
  }
  return (node.content ?? []).map(inlineText).join('');
}

const isBlock = (node: RichTextDoc): boolean => node.type !== 'text' && node.type !== INLINE_BREAK && node.type !== 'dateChip';

function tableLines(table: RichTextDoc): string[] {
  const rows = (table.content ?? []).map((row) =>
    (row.content ?? []).map((cell) => blockLines(cell).join(' ').replace(/\s+/g, ' ').replace(/\|/g, '/').trim()),
  );
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return rows.flatMap((cells, i) => (i === 0 ? [line(cells), line(cells.map(() => '---'))] : [line(cells)]));
}

function blockLines(node: RichTextDoc): string[] {
  const kids = node.content ?? [];
  switch (node.type) {
    case 'table':
      return tableLines(node);
    case 'image':
      return [pictureOrFile(node)];
    case 'horizontalRule':
      return ['---'];
    case 'heading': {
      const level = typeof node.attrs?.level === 'number' ? Math.min(6, Math.max(1, node.attrs.level)) : 1;
      return [`${'#'.repeat(level)} ${inlineText(node)}`];
    }
    case 'codeBlock':
      return ['```', ...inlineText(node).split('\n'), '```'];
    case 'taskItem':
    case 'listItem': {
      const mark = node.type === 'listItem' ? '- ' : node.attrs?.checked === true ? '- [x] ' : '- [ ] ';
      const lines = kids.flatMap(blockLines);
      return (lines.length ? lines : ['']).map((l, i) => (i === 0 ? mark + l : `  ${l}`));
    }
    default:
      if (kids.some((k) => isBlock(k) && k.type !== 'image')) return kids.flatMap(blockLines);
      return inlineText(node).split('\n');
  }
}

/** Legacy markdown stays as written, without picture addresses (an attachment id or a whole embedded image). */
function markdownText(raw: string): string {
  return raw.replace(/!\[[^\]\n]{0,1000}\]\([^)\n]*\)/g, '[image]').replace(/data:image\/[^\s)"']+/g, '[image]');
}

export function agentPlainText(fields: Partial<RichTextBodyFields>): string {
  const raw = fields.body?.trim() ?? '';
  const doc = raw && fields.bodyFormat !== 'markdown' ? parseRichDoc(raw) : null;
  if (doc?.type === 'doc') {
    return blockLines(doc)
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return markdownText(plainTextFromBodyFields({ ...fields, body: raw })).trim();
}
