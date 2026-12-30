/**
 * Hides values that look like passwords, keys and account numbers before text reaches an AI agent.
 *
 * It is a safety net, not a lock: a password described in a sentence, or a short one with no label, gets
 * through, and now and then a harmless value is hidden. Patterns are bounded so no text can make them slow.
 */

export type HiddenKind =
  | 'private-key'
  | 'api-key'
  | 'token'
  | 'password'
  | 'card'
  | 'iban'
  | 'national-id'
  | 'random-value';

export type MaskedText = { text: string; hidden: number };

/** Longer text is not returned at all: it cannot be checked in reasonable time. */
export const MASK_MAX_CHARS = 1_000_000;

export const maskToken = (kind: HiddenKind): string => `⟦hidden:${kind}⟧`;

type Span = { start: number; end: number; kind: HiddenKind };

/** Formats that name themselves. */
const KNOWN: readonly [HiddenKind, RegExp][] = [
  ['token', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]*)?/g],
  ['api-key', /\b(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}\b/g],
  ['api-key', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gl[a-z]{2,6}-[A-Za-z0-9_-]{16,})/g],
  ['api-key', /\bxox[a-z]-[A-Za-z0-9-]{10,}|\bxapp-[A-Za-z0-9-]{10,}/g],
  ['api-key', /\bhttps:\/\/hooks\.slack\.com\/[^\s)"']{10,}/g],
  ['api-key', /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g],
  ['api-key', /\bwhsec_[A-Za-z0-9]{16,}/g],
  ['api-key', /\bAIza[A-Za-z0-9_-]{30,}|\bya29\.[A-Za-z0-9_-]{20,}/g],
  ['api-key', /\b(?:npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{20,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|dop_v1_[a-f0-9]{40,})/g],
];

/** `scheme://user:secret@host` and secrets in an address's query: only the value is hidden. */
const URL_LOGIN = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]{0,200}:([^\s@/]{1,300})@/gi;
const URL_PARAM = /[?&#][\w.-]{0,30}(?:key|token|secret|sig|signature|password|passwd|pwd|auth|credential|code)[\w.-]{0,20}=([^&\s#)"']{1,2000})/gi;

const NOT_WORD_BEFORE = '(?<![\\p{L}\\p{N}])';
/** Labels of a wallet's words, which look like ordinary text. */
const WORDS_LABEL = [
  '(?:seed|recovery|mnemonic|wallet|secret)[ _-]?(?:phrase|words?)',
  'mnemonic',
  '(?:kurtarma|c[üu]zdan)[ _-]?(?:ifade|kel[iıİ]me|c[üu]mle)\\p{L}{0,8}',
].join('|');
/** Labels that stand over a list: with nothing after them on the line, every line under them is hidden. */
const LIST_LABEL = [
  'pass(?:words|phrases|codes)',
  '[şs][iıİ]frel[ea]r\\p{L}{0,8}',
  'parolal[ae]r\\p{L}{0,8}',
  '(?:recovery|backup)[ _-]?codes?',
  '(?:kurtarma|yedek)[ _-]?kod\\p{L}{0,6}',
  WORDS_LABEL,
].join('|');
/** Labels whose value may have spaces: the rest of the line is hidden. "Şifreleme" and "şifreli" name no password. */
const PASSWORD_LABEL = [
  LIST_LABEL,
  'pass(?:word|wd|phrase|code)s?',
  `${NOT_WORD_BEFORE}(?:pass|pwd|p[iıİ]n(?:[ _-]?(?:code|kodu))?)(?![\\p{L}\\p{N}])`,
  '[şs][iıİ]fre(?!lem|lend|len[iıİ]|l[iıİ](?!\\p{L}))\\p{L}{0,8}',
  'parola\\p{L}{0,8}',
  `${NOT_WORD_BEFORE}p[iıİ]n(?:[iıİ]m|[iıİ]n?)(?![\\p{L}\\p{N}])`,
  '(?:g[üu]venlik|do[ğg]rulama)[ _-]?kod\\p{L}{0,6}',
  'secret(?!ar)(?:[ _-]?(?:access[ _-]?)?key)?s?',
].join('|');
/** Labels whose value ends at a comma, a quote or a bracket. */
const SECRET_LABEL = [
  `(?:api|access|auth|private|encryption|signing|license)[ _-]?keys?`,
  `(?<!design[ _-]?)${NOT_WORD_BEFORE}(?:(?!design)[a-z]{1,20}[ _-]?)?tokens?(?![a-z])`,
  '(?:g[iıİ]zl[iıİ]|ap[iıİ]|er[iıİ][şs][iıİ]m|[öo]zel)[ _-]?anahtar\\p{L}{0,6}',
  'credentials?',
  `${NOT_WORD_BEFORE}(?:cvv|cvc)(?![\\p{L}\\p{N}])`,
].join('|');

const TAIL = "(?:['’]\\p{L}{1,5})?[^\\n:=|]{0,40}";
const labelled = (label: string) => new RegExp(`(?:${label})${TAIL}(?:=>|[:=|])`, 'giu');
const PASSWORD_THEN = labelled(PASSWORD_LABEL);
const SECRET_THEN = labelled(SECRET_LABEL);
/** "şifre abc123", "password is hunter2": no separator, so the value must look like one. */
const LOOSE = new RegExp(`(?:${PASSWORD_LABEL}|${SECRET_LABEL})[ \\t]+(?:is[ \\t]+|was[ \\t]+)?(\\S{4,200})`, 'giu');
/** "Password - hunter", "Şifre (ofis) → kahve": a dash is also plain punctuation, so the value is one word or has a digit. */
const DASH = new RegExp(`(?:${PASSWORD_LABEL}|${SECRET_LABEL})(?:['’]\\p{L}{1,5})?(?:[ \\t]*\\([^)\\n]{0,40}\\))?[ \\t]*(?:->|[-–—→])[ \\t]+`, 'giu');
const SHORT_CODE = /(?<![\p{L}\p{N}])(?:cvv2?|cvc2?|p[iıİ]n)[ \t]+(\d{3,8})(?!\d)/giu;
const ANY_LABEL = new RegExp(`(?:${PASSWORD_LABEL}|${SECRET_LABEL})`, 'iu');
const ANY_LIST_LABEL = new RegExp(`(?:${LIST_LABEL})`, 'iu');
const ANY_WORDS_LABEL = new RegExp(`(?:${WORDS_LABEL})`, 'iu');
const ENDS_WITH_LIST_LABEL = new RegExp(`(?:${LIST_LABEL})$`, 'iu');

const isTableRule = (line: string) => /^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/.test(line);

type Line = { start: number; text: string };

function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  for (const part of text.split('\n')) {
    out.push({ start, text: part });
    start += part.length + 1;
  }
  return out;
}

/** The trimmed part of `text` from `from`, as a span of the whole text; null when nothing is there. */
function trimmedSpan(line: Line, from: number, to: number, kind: HiddenKind): Span | null {
  const part = line.text.slice(from, to);
  const lead = part.length - part.trimStart().length;
  const body = part.trim();
  return body ? { start: line.start + from + lead, end: line.start + from + lead + body.length, kind } : null;
}

const firstPart = (span: Span, text: string): Span => {
  const part = /^["'`]?[^"'`,;()]+/.exec(text.slice(span.start, span.end))?.[0].trimEnd();
  return part ? { ...span, end: span.start + part.length } : span;
};

const LIST_MARK = /^\s*(?:(?:[-*+]|\d{1,3}[.)]) (?:\[[ x]\] )?)?/;
const MAX_LISTED = 60;

const looksLikeValue = (text: string) => /^\S+$|\d/.test(text);
const isSentence = (text: string) => /[.!?…]$/.test(text) && text.split(/\s+/).length >= 5;

/**
 * The lines under a label such as "Recovery codes": up to an empty line that no list item follows, or a heading.
 * Sentences stay, and so does what `only` turns down.
 */
function listedSpans(lines: Line[], from: number, only: (text: string) => boolean = () => true): Span[] {
  const out: Span[] = [];
  let i = from;
  while (i < lines.length && i < from + 3 && lines[i]!.text.trim() === '') i += 1;
  for (; i < lines.length && out.length < MAX_LISTED; i += 1) {
    const { text } = lines[i]!;
    if (/^#{1,6} /.test(text)) break;
    if (text.trim() === '') {
      if (LIST_MARK.exec(lines[i + 1]?.text ?? '')![0].trim() === '') break;
      continue;
    }
    const span = trimmedSpan(lines[i]!, LIST_MARK.exec(text)![0].length, text.length, 'password');
    const value = span ? text.slice(span.start - lines[i]!.start, span.end - lines[i]!.start) : '';
    if (span && !isSentence(value) && only(value)) out.push(span);
  }
  return out;
}

/** A value that holds nothing yet: YAML block marks, quotes, brackets. */
const isBlankValue = (value: string) => /^[|>[{("'`+\-\s]*$/.test(value);

function labelledSpans(lines: Line[], text: string): Span[] {
  const out: Span[] = [];
  lines.forEach((line, index) => {
    for (const [pattern, whole] of [[PASSWORD_THEN, true], [SECRET_THEN, false]] as const) {
      pattern.lastIndex = 0;
      for (let m = pattern.exec(line.text); m; m = pattern.exec(line.text)) {
        const from = m.index + m[0].length;
        // In a table row the value is the next cell.
        const inTable = line.text.trimStart().startsWith('|');
        const cellEnd = inTable ? line.text.indexOf('|', from) : -1;
        let span = trimmedSpan(line, from, cellEnd === -1 ? line.text.length : cellEnd, 'password');
        if (!span || isBlankValue(text.slice(span.start, span.end))) {
          span = null;
          if (!inTable && ANY_LIST_LABEL.test(m[0])) {
            out.push(...listedSpans(lines, index + 1));
          } else if (!inTable) {
            // The value may be on the next line that has any text.
            const next = lines.slice(index + 1, index + 4).find((l) => l.text.trim() !== '');
            span = next ? trimmedSpan(next, LIST_MARK.exec(next.text)![0].length, next.text.length, 'password') : null;
          }
        }
        if (span) out.push(whole ? span : { ...firstPart(span, text), kind: 'token' });
      }
    }
    LOOSE.lastIndex = 0;
    for (let m = LOOSE.exec(line.text); m; m = LOOSE.exec(line.text)) {
      const value = m[1]!;
      if (!/\d/.test(value) && !/[^\p{L}\p{N}.,;:!?'")(]/u.test(value)) continue;
      const end = line.start + m.index + m[0].length;
      out.push({ start: end - value.length, end, kind: 'password' });
    }
    DASH.lastIndex = 0;
    for (let m = DASH.exec(line.text); m; m = DASH.exec(line.text)) {
      const span = trimmedSpan(line, m.index + m[0].length, line.text.length, 'password');
      if (span && /^\S+$|\d/.test(text.slice(span.start, span.end))) out.push(span);
    }
    // A short heading such as "Wifi şifresi", then the bare value on the next line, or a list of them.
    const heading = line.text.trim();
    if (heading.length <= 60 && !/[:=|]/.test(heading) && ANY_LABEL.test(heading)) {
      const isMarked = heading.startsWith('#');
      const isItem = LIST_MARK.exec(heading)![0] !== '';
      if (!isItem && ENDS_WITH_LIST_LABEL.test(heading.replace(/[*_`]|\([^)]*\)/g, '').trim())) {
        // "Rotate passwords" can be a line of its own among others: without a heading's mark, only what looks like a value.
        out.push(...listedSpans(lines, index + 1, isMarked || ANY_WORDS_LABEL.test(heading) ? undefined : looksLikeValue));
        return;
      }
      const next = lines.slice(index + 1, index + 3).find((l) => l.text.trim() !== '');
      const mark = next ? LIST_MARK.exec(next.text)![0].length : 0;
      if (next && /^\S{4,200}$/.test(next.text.slice(mark).trim())) out.push(trimmedSpan(next, mark, next.text.length, 'password')!);
    }
  });
  return out;
}

/** Cells under a table heading that names a secret. */
function tableSpans(lines: Line[]): Span[] {
  const out: Span[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    if (!isTableRule(lines[i]!.text)) continue;
    const secretColumns = lines[i - 1]!.text.split('|').map((cell) => ANY_LABEL.test(cell));
    if (!secretColumns.some(Boolean)) continue;
    // A rule further down starts the next table.
    for (let r = i + 1; r < lines.length && lines[r]!.text.trimStart().startsWith('|') && !isTableRule(lines[r]!.text); r += 1) {
      let at = 0;
      lines[r]!.text.split('|').forEach((cell, column) => {
        const span = secretColumns[column] ? trimmedSpan(lines[r]!, at, at + cell.length, 'password') : null;
        if (span) out.push(span);
        at += cell.length + 1;
      });
    }
  }
  return out;
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

function ibanValid(iban: string): boolean {
  let rest = 0;
  for (const ch of iban.slice(4) + iban.slice(0, 4)) {
    const value = ch >= 'A' ? ch.charCodeAt(0) - 55 : Number(ch);
    rest = (rest * (value > 9 ? 100 : 10) + value) % 97;
  }
  return rest === 1;
}

function turkishIdValid(id: string): boolean {
  const d = [...id].map(Number);
  const odd = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const even = d[1]! + d[3]! + d[5]! + d[7]!;
  return (((odd * 7 - even) % 10) + 10) % 10 === d[9] && (odd + even + d[9]!) % 10 === d[10];
}

function numberSpans(text: string): Span[] {
  const out: Span[] = [];
  for (const m of text.matchAll(/(?<![\d.])\d(?:[ -]?\d){12,18}(?![\d])/g)) {
    const digits = m[0].replace(/\D/g, '');
    // A run of one digit passes the checksum and is no card.
    if (luhn(digits) && new Set(digits).size > 1) out.push({ start: m.index, end: m.index + m[0].length, kind: 'card' });
  }
  for (const m of text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}/g)) {
    // Capital words after the number may have been taken too: shorten until the checksum fits.
    for (let end = m[0].length; end >= 15; end -= 1) {
      if (m[0][end - 1] === ' ') continue;
      const candidate = m[0].slice(0, end).replace(/ /g, '');
      if (candidate.length < 15) break;
      if (!ibanValid(candidate)) continue;
      out.push({ start: m.index, end: m.index + end, kind: 'iban' });
      break;
    }
  }
  for (const m of text.matchAll(/(?<!\d)[1-9]\d{10}(?!\d)/g)) {
    if (turkishIdValid(m[0])) out.push({ start: m.index, end: m.index + 11, kind: 'national-id' });
  }
  return out;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / value.length) * Math.log2(n / value.length);
  return bits;
}

function looksRandom(value: string, before: string): boolean {
  if (UUID.test(value)) return false;
  if (/^[0-9a-f]+$/i.test(value)) {
    // 40 is a commit id; a digest says so in front.
    return value.length >= 32 && value.length !== 40 && /[a-f]/i.test(value) && !/(?:sha\d{1,3}|md5)[:= -]$/i.test(before);
  }
  const digits = value.replace(/\D/g, '').length;
  return digits >= 3 && /[a-z]/.test(value) && /[A-Z]/.test(value) && entropy(value) >= 3.7;
}

function randomSpans(text: string): Span[] {
  const out: Span[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9+_=-]{24,}(?:\/[A-Za-z0-9+_=-]{1,200})*/g)) {
    if (looksRandom(m[0], text.slice(Math.max(0, m.index - 8), m.index))) {
      out.push({ start: m.index, end: m.index + m[0].length, kind: 'random-value' });
    }
  }
  return out;
}

const MAX_KEY_CHARS = 20_000;

/** From the first line of a private key to its last; without a last line, everything after it up to a limit. */
function privateKeySpans(text: string): Span[] {
  const ends = [...text.matchAll(/-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g)].map((m) => m.index + m[0].length);
  const out: Span[] = [];
  let at = 0;
  let e = 0;
  for (const m of text.matchAll(/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g)) {
    if (m.index < at) continue;
    while (e < ends.length && ends[e]! <= m.index) e += 1;
    const limit = Math.min(text.length, m.index + MAX_KEY_CHARS);
    at = e < ends.length && ends[e]! <= limit ? ends[e]! : limit;
    out.push({ start: m.index, end: at, kind: 'private-key' });
  }
  return out;
}

function spansIn(text: string): Span[] {
  const spans = privateKeySpans(text);
  for (const [kind, pattern] of KNOWN) {
    for (const m of text.matchAll(pattern)) spans.push({ start: m.index, end: m.index + m[0].length, kind });
  }
  for (const pattern of [URL_LOGIN, URL_PARAM, SHORT_CODE]) {
    for (const m of text.matchAll(pattern)) {
      const at = m.index + m[0].lastIndexOf(m[1]!);
      spans.push({ start: at, end: at + m[1]!.length, kind: 'token' });
    }
  }
  const lines = linesOf(text);
  return spans.concat(labelledSpans(lines, text), tableSpans(lines), numberSpans(text), randomSpans(text));
}

/** The text the patterns run on, and the merged spans they hide in it. */
export function maskedSpans(input: string): { text: string; spans: { start: number; end: number; kind: HiddenKind }[] } {
  const text = normalizeForMask(input);
  // Merge overlaps; the earliest, longest finding names the kind.
  const found = spansIn(text).sort((a, b) => a.start - b.start || b.end - a.end);
  const spans: Span[] = [];
  for (let i = 0; i < found.length; ) {
    const { start, kind } = found[i]!;
    let { end } = found[i]!;
    for (i += 1; i < found.length && found[i]!.start < end; i += 1) end = Math.max(end, found[i]!.end);
    spans.push({ start, end, kind });
  }
  return { text, spans };
}

/** The values `maskText` hides, as they are written. Only for comparing before and after a change; never sent. */
export function hiddenValues(input: string): string[] {
  if (input.length > MASK_MAX_CHARS) return [input];
  const { text, spans } = maskedSpans(input);
  return spans.map((s) => text.slice(s.start, s.end));
}

/** What the patterns see: the same length as `maskText`'s output except where masks stand. */
export const normalizeForMask = (input: string): string =>
  input
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
    .replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' ')
    .replace(/⟦/g, '[')
    .replace(/⟧/g, ']');

/**
 * Text as an agent may read it. Characters nobody sees are dropped first, since one inside a key would hide the
 * key from the patterns, and the mask's own bracket cannot be written by a note.
 */
export function maskText(input: string): MaskedText {
  if (input.length > MASK_MAX_CHARS) return { text: '[too long to show]', hidden: 0 };
  const { text, spans } = maskedSpans(input);
  let out = '';
  let at = 0;
  for (const { start, end, kind } of spans) {
    out += text.slice(at, start) + maskToken(kind);
    at = end;
  }
  return { text: out + text.slice(at), hidden: spans.length };
}
