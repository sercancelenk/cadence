/**
 * A note's title is normally its first line and follows it while you type. Some notes come with a title of their own:
 * an imported file, a tab moved from Tools, a text an AI feature saved, a note from an old version. That one is not
 * stored anywhere else, so it must never be replaced by the first line.
 */

import { extractPlainText, parseRichDoc, type RichTextBodyFormat, type RichTextDoc } from './richText';

/** Names Cadence gives by itself; nobody chose them. Stored in English whatever the interface language is. */
const GIVEN_BY_CADENCE = /^(new note|untitled( (note|task|\d+))?|document( \(from older version\))?)$/i;

/** Where a title was cut when the note was made (core/actions). */
const CUT_AT = [60, 120];

/** The words of a line without what older versions stored around them: markdown marks and uneven spaces. */
function words(line: string): string {
  return line
    .normalize('NFC')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Without splitting the whole text: this runs for every note in a list. */
export function firstLineOf(plainText: string): string {
  const text = plainText.trimStart();
  const end = text.indexOf('\n');
  return (end === -1 ? text : text.slice(0, end)).trim();
}

/** The title a note has apart from its first line, or null when it has none and the first line is its title. */
export function ownNoteTitle(title: string | undefined | null, plainText: string): string | null {
  const own = (title ?? '').trim();
  if (!own || GIVEN_BY_CADENCE.test(own)) return null;
  const line = firstLineOf(plainText);
  if (!line || own === line) return line ? null : own;
  const a = words(own);
  const b = words(line);
  if (a === b) return null;
  return CUT_AT.includes(own.length) && (line.startsWith(own) || b.startsWith(a)) ? null : own;
}

type Body = { body?: string; bodyFormat?: RichTextBodyFormat; bodyPlainText?: string };

/** The first line as the editor reads it while you type: a line ends with its block, and chips and pictures say nothing. */
function editorFirstLine(doc: RichTextDoc): string {
  let line = '';
  const walk = (node: RichTextDoc): boolean => {
    if (typeof node.text === 'string') {
      line += node.text;
      // A code block holds its line breaks in the text.
      return line.trimStart().includes('\n');
    }
    if (node.type === 'hardBreak') return !!line.trim();
    for (const child of node.content ?? []) if (walk(child)) return true;
    // A chip or a picture within a line has nothing in it and does not end the line.
    return node.type !== 'doc' && Array.isArray(node.content) && !!line.trim();
  };
  walk(doc);
  return firstLineOf(line);
}

/** The title a note gets when it has none of its own: its first line, as the editor would store it. */
export function firstLineTitle(body: Body, plainText: string): string {
  const doc = body.bodyFormat === 'markdown' ? null : parseRichDoc(body.body);
  return doc ? editorFirstLine(doc) : firstLineOf(plainText);
}

const known = new WeakMap<object, { title: string; own: string | null }>();

/**
 * `ownNoteTitle` for a stored note. A title was taken from the text in one of two ways, which differ where the first line
 * holds a date, a picture or a code block, so it is only the note's own when neither gives it. Remembered per object:
 * stored notes are never changed in place.
 *
 * @param body the note itself, or the opened text of a locked one
 */
export function ownTitleOver(title: string | undefined | null, body: Body, plainText: string): string | null {
  const before = known.get(body);
  if (before && before.title === (title ?? '')) return before.own;
  let own = ownNoteTitle(title, plainText);
  if (own && plainText.trim() && body.bodyFormat !== 'markdown') {
    const doc = parseRichDoc(body.body);
    if (doc && [editorFirstLine(doc), extractPlainText(doc)].some((text) => text && !ownNoteTitle(title, text))) own = null;
  }
  known.set(body, { title: title ?? '', own });
  return own;
}
