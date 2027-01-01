/**
 * A note's title is normally its first line and follows it while you type. Some notes come with a title of their own:
 * an imported file, a tab moved from Tools, a text an AI feature saved, a note from an old version. That one is not
 * stored anywhere else, so it must never be replaced by the first line.
 */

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

const firstLine = (plainText: string): string =>
  plainText
    .trim()
    .split(/\r?\n/)[0]!
    .trim();

/** The title a note has apart from its first line, or null when it has none and the first line is its title. */
export function ownNoteTitle(title: string | undefined | null, plainText: string): string | null {
  const own = (title ?? '').trim();
  if (!own || GIVEN_BY_CADENCE.test(own)) return null;
  const line = firstLine(plainText);
  if (!line || own === line) return line ? null : own;
  const a = words(own);
  const b = words(line);
  if (a === b) return null;
  return CUT_AT.includes(own.length) && (line.startsWith(own) || b.startsWith(a)) ? null : own;
}
