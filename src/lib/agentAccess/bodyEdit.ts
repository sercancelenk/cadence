/**
 * Changes an agent may make to a task's details: add at the end, or change one phrase. The agent reads the details as
 * masked plain text (`plainText.ts`, `mask.ts`), so a whole new text from it would drop tables, pictures, files and
 * hidden values. Here every node that is not changed stays exactly as it was, object for object; a legacy markdown
 * body stays markdown and only the changed characters differ.
 */
import { extractPlainText, parseRichDoc, type RichTextDoc } from '../richText';
import type { RichTextBodyFields } from '../richTextBody';
import { maskedSpans, maskText, normalizeForMask } from './mask';
import { recordText } from './view';

export type BodyFields = Pick<Partial<RichTextBodyFields>, 'body' | 'bodyFormat' | 'bodyPlainText'>;
type Titled = BodyFields & { title: string };

type Body =
  | { kind: 'empty' }
  | { kind: 'rich'; doc: RichTextDoc }
  | { kind: 'markdown'; raw: string }
  /** Shown to the agent from something other than the body itself: it cannot be changed in step with what it read. */
  | { kind: 'unreadable' };

export function readBody(fields: BodyFields): Body {
  const raw = fields.body ?? '';
  if (!raw.trim()) return { kind: 'empty' };
  if (fields.bodyFormat !== 'markdown') {
    const doc = parseRichDoc(raw);
    if (doc) return { kind: 'rich', doc };
    if (fields.bodyFormat === 'prosemirror') return { kind: 'unreadable' };
  }
  // An agent reads `bodyPlainText` when there is one, so it must say the same as the body.
  if (fields.bodyPlainText?.trim() && fields.bodyPlainText.trim() !== raw.trim()) return { kind: 'unreadable' };
  return { kind: 'markdown', raw };
}

const richFields = (doc: RichTextDoc, bodyFormat: BodyFields['bodyFormat']): BodyFields => ({
  body: JSON.stringify(doc),
  bodyFormat,
  bodyPlainText: extractPlainText(doc).trim() || undefined,
});

/** What an agent adds to legacy markdown: no pictures (one could name another note's attachment), no HTML, safe links only. */
function plainMarkdown(markdown: string): string {
  return markdown
    .replace(/!\[([^\]\n]{0,1000})\]\([^)\n]*\)/g, '$1')
    .replace(/<\/?[a-zA-Z][^>\n]*>/g, '')
    .replace(/\]\((?!https?:\/\/|mailto:)[^)\n]*\)/gi, ']')
    // What is left of a tag or a comment would still start a block of HTML.
    .replace(/<(?=[a-zA-Z/!?])/g, '&lt;');
}

/** Pictures, HTML, other links, reference links and code fences: a changed phrase in legacy markdown may not add one, also not by completing it. */
const MARKDOWN_PARTS = [/!\[/g, /<(?=[a-zA-Z/!?])/g, /\]\(\s*(?!https?:\/\/|mailto:)/gi, /^\s{0,3}\[[^\]\n]+\]:/gm, /^[ \t]*(?:```|~~~)/gm];
const partsOf = (raw: string) => MARKDOWN_PARTS.map((part) => [...raw.matchAll(part)].length);
const addsPart = (before: string, after: string) => {
  const had = partsOf(before);
  return partsOf(after).some((n, i) => n > had[i]!);
};

/** `addition`: the agent's markdown as the editor's own document (`noteBody.ts`). Null: nothing to add. */
export function appendToBody(fields: BodyFields, markdown: string, addition: RichTextBodyFields): BodyFields | null | 'unreadable' {
  const body = readBody(fields);
  if (body.kind === 'unreadable') return 'unreadable';
  const added = parseRichDoc(addition.body)?.content ?? [];
  if (added.length === 0) return null;
  if (body.kind === 'empty') return { body: addition.body, bodyFormat: addition.bodyFormat, bodyPlainText: addition.bodyPlainText };
  if (body.kind === 'rich') return richFields({ ...body.doc, content: [...(body.doc.content ?? []), ...added] }, fields.bodyFormat);
  const text = plainMarkdown(markdown).trim();
  return text ? markdownFields(fields, `${body.raw.replace(/\s+$/, '')}\n\n${text}`) : null;
}

/** A legacy body that carried its own text as `bodyPlainText` keeps carrying it. */
const markdownFields = (fields: BodyFields, raw: string): BodyFields => ({
  body: raw,
  bodyFormat: fields.bodyFormat,
  bodyPlainText: fields.bodyPlainText?.trim() ? raw.trim() : undefined,
});

/** Stands for a character that is not text (a picture, a date) inside a paragraph; never part of what is looked for. */
const OBJECT = '\ufffc';
/** Put where a candidate is, to see where it lands in what the agent reads. */
const SENTINEL = '\ue000';
/** More places than this to look at is not a phrase. */
const MAX_CANDIDATES = 2_000;

type Path = number[];
type Candidate = { path: Path; start: number; end: number };

const isInline = (node: RichTextDoc) => typeof node.text === 'string' || node.type === 'hardBreak' || node.type === 'dateChip' || node.type === 'mention';
const inlineChars = (node: RichTextDoc) => (typeof node.text === 'string' ? node.text : node.type === 'hardBreak' ? '\n' : OBJECT);

/** Every block whose children are text, with the path of child indexes leading to it. */
function textBlocks(doc: RichTextDoc): { path: Path; node: RichTextDoc; text: string }[] {
  const out: { path: Path; node: RichTextDoc; text: string }[] = [];
  const walk = (node: RichTextDoc, path: Path) => {
    const kids = node.content ?? [];
    if (kids.some((k) => typeof k.text === 'string')) {
      out.push({ path, node, text: kids.map(inlineChars).join('') });
      return;
    }
    kids.forEach((kid, i) => {
      if (!isInline(kid)) walk(kid, [...path, i]);
    });
  };
  walk(doc, []);
  return out;
}

function occurrences(text: string, find: string): number[] {
  const at: number[] = [];
  for (let i = text.indexOf(find); i !== -1 && at.length <= MAX_CANDIDATES; i = text.indexOf(find, i + 1)) at.push(i);
  return at;
}

/** Copies the nodes on `path` and gives the block at its end new children. */
function withBlock(doc: RichTextDoc, path: Path, content: RichTextDoc[]): RichTextDoc {
  if (path.length === 0) return { ...doc, content };
  const [i, ...rest] = path;
  const kids = [...(doc.content ?? [])];
  kids[i!] = withBlock(kids[i!]!, rest, content);
  return { ...doc, content: kids };
}

const blockAt = (doc: RichTextDoc, path: Path): RichTextDoc => path.reduce((node, i) => node.content![i]!, doc);

/** The characters `start`..`end` of a block's text become `replacement`. The marks of the first changed text node stay on it. */
function replaceInBlock(block: RichTextDoc, start: number, end: number, replacement: string): RichTextDoc[] {
  const out: RichTextDoc[] = [];
  let at = 0;
  let placed = false;
  for (const kid of block.content ?? []) {
    const len = inlineChars(kid).length;
    const from = at;
    at += len;
    if (at <= start || from >= end || typeof kid.text !== 'string') {
      out.push(kid);
      continue;
    }
    const before = kid.text.slice(0, Math.max(0, start - from));
    const after = kid.text.slice(Math.min(len, end - from));
    const text = before + (placed ? '' : replacement) + after;
    placed = true;
    if (text) out.push({ ...kid, text });
  }
  return out;
}

/** The region of `changed` that differs from `base`. */
function changedRegion(base: string, changed: string): { start: number; end: number } {
  let start = 0;
  const max = Math.min(base.length, changed.length);
  while (start < max && base[start] === changed[start]) start += 1;
  let tail = 0;
  while (tail < max - start && base[base.length - 1 - tail] === changed[changed.length - 1 - tail]) tail += 1;
  return { start, end: base.length - tail };
}

/**
 * The one place where `find` is, among those the agent can see. A place inside a hidden value, a link's address, a
 * picture or a file is never one, and the answer is the same as for text that is not there at all. `byMask`: something is
 * hidden in the same line or further down, and what stands there decides what is hidden.
 */
function visiblePlace<T>(
  record: Titled,
  candidates: T[],
  withSentinel: (candidate: T) => BodyFields,
): { place: T; byMask: boolean } | null {
  if (candidates.length === 0 || candidates.length > MAX_CANDIDATES) return null;
  const { text, spans } = maskedSpans(recordText(record));
  const seen = candidates.flatMap((candidate) => {
    const region = changedRegion(text, normalizeForMask(recordText({ ...record, ...withSentinel(candidate) })));
    if (region.start >= region.end || spans.some((s) => s.start < region.end && s.end > region.start)) return [];
    const line = text.lastIndexOf('\n', region.start - 1) + 1;
    return [{ place: candidate, byMask: spans.some((s) => s.end > line) }];
  });
  return seen.length === 1 ? seen[0]! : null;
}

/** Parts of legacy markdown that are addresses or pictures: a phrase there is not changed. */
function markdownProtected(raw: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const pattern of [/!\[[^\]\n]{0,1000}\]\([^)\n]*\)/g, /\]\([^)\n]*\)/g, /<[^>\n]*>/g, /data:image\/[^\s)"']+/g]) {
    for (const m of raw.matchAll(pattern)) out.push({ start: m.index, end: m.index + m[0].length });
  }
  return out;
}

export type ReplaceOutcome = { ok: true; fields: BodyFields } | { ok: false; error: 'not_found' | 'not_unique' | 'unreadable' | 'hidden_value' | 'bad_request' };

/**
 * Changes the one place where `find` occurs in the details as the agent reads them (masked). Not there, or only inside
 * something hidden: `not_found`. More than once where the agent can see it: `not_unique`. Over or beside something hidden:
 * `hidden_value`, whatever the change is.
 */
export function replaceInBody(record: Titled, find: string, replacement: string): ReplaceOutcome {
  const body = readBody(record);
  if (body.kind === 'unreadable') return { ok: false, error: 'unreadable' };
  if (body.kind === 'empty') return { ok: false, error: 'not_found' };
  const masked = maskText(recordText(record)).text;
  const shown = masked.slice(masked.indexOf('\n') + 1);
  const times = occurrences(shown, find).length;
  if (times === 0) return { ok: false, error: 'not_found' };
  if (times > 1) return { ok: false, error: 'not_unique' };
  const sentinel = SENTINEL.repeat(find.length);

  if (body.kind === 'markdown') {
    const fenced = markdownProtected(body.raw);
    const candidates = occurrences(body.raw, find).filter((at) => !fenced.some((p) => p.start < at + find.length && p.end > at));
    const swap = (at: number, by: string) => body.raw.slice(0, at) + by + body.raw.slice(at + find.length);
    const found = visiblePlace(record, candidates, (c) => markdownFields(record, swap(c, sentinel)));
    if (found === null) return { ok: false, error: 'not_found' };
    if (found.byMask) return { ok: false, error: 'hidden_value' };
    const next = swap(found.place, replacement);
    const line = body.raw.slice(body.raw.lastIndexOf('\n', found.place - 1) + 1);
    if (addsPart(body.raw, next) || (line.trimStart().startsWith('|') && replacement.includes('|'))) return { ok: false, error: 'bad_request' };
    return { ok: true, fields: markdownFields(record, next) };
  }

  const candidates: Candidate[] = textBlocks(body.doc).flatMap(({ path, text }) =>
    occurrences(text, find).map((start) => ({ path, start, end: start + find.length })),
  );
  const docWith = (c: Candidate, by: string) => withBlock(body.doc, c.path, replaceInBlock(blockAt(body.doc, c.path), c.start, c.end, by));
  const found = visiblePlace(record, candidates, (c) => richFields(docWith(c, sentinel), record.bodyFormat));
  if (found === null) return { ok: false, error: 'not_found' };
  if (found.byMask) return { ok: false, error: 'hidden_value' };
  return { ok: true, fields: richFields(docWith(found.place, replacement), record.bodyFormat) };
}

export type RenameOutcome = { ok: true; fields: BodyFields } | { ok: false; error: 'unreadable' | 'title_not_plain' };

/**
 * A note's title is the first line of its text, so a new title goes there. Only when that line is the title the agent
 * read, stands at the start of a paragraph or heading, and is text alone: nothing else is ever put in its place.
 */
export function renameFirstLine(fields: BodyFields, isTitle: (line: string) => boolean, title: string): RenameOutcome {
  const body = readBody(fields);
  if (body.kind === 'empty') return { ok: true, fields };
  if (body.kind !== 'rich') return { ok: false, error: 'unreadable' };
  const first = (body.doc.content ?? []).findIndex((node) => node.type !== 'paragraph' || (node.content ?? []).some((kid) => kid.type !== 'text' || kid.text?.trim()));
  const block = body.doc.content?.[first];
  if (!block || (block.type !== 'paragraph' && block.type !== 'heading')) return { ok: false, error: 'title_not_plain' };
  const text = (block.content ?? []).map(inlineChars).join('');
  const start = text.length - text.trimStart().length;
  const stop = text.indexOf('\n', start);
  const line = text.slice(start, stop === -1 ? undefined : stop).trimEnd();
  if (!line || line.includes(OBJECT) || !isTitle(line)) return { ok: false, error: 'title_not_plain' };
  return { ok: true, fields: richFields(withBlock(body.doc, [first], replaceInBlock(block, start, start + line.length, title)), fields.bodyFormat) };
}
