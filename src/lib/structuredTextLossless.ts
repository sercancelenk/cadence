/**
 * Layout-only rewriting for JSON / YAML, and detection of what a rewrite through a parsed value loses.
 *
 * `JSON.stringify(JSON.parse(text))` rounds numbers above 2^53 and keeps only the last of two equal
 * keys; `stringify(parse(yaml))` also drops comments, custom tags and the written form of numbers
 * (`0644` becomes `644`). These helpers change white space only, or say what a conversion would drop.
 */
import { Lexer, isMap, isNode, isScalar, parseDocument, visit, type Document, type Scalar, type Tags } from 'yaml';
import { t } from './i18n';

export type StructuredTextLoss = 'comments' | 'tags' | 'keys' | 'duplicate-keys' | 'numbers';

const PUNCTUATION = new Set(['{', '}', '[', ']', ',', ':']);
const JSON_SPACE = /\s/;

/** Tokens of text that already parsed as JSON; strings and numbers come out exactly as written. */
function jsonTokens(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (JSON_SPACE.test(ch)) {
      i += 1;
      continue;
    }
    const start = i;
    i += 1;
    if (ch === '"') {
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i += 1;
    } else if (!PUNCTUATION.has(ch)) {
      while (i < text.length && !PUNCTUATION.has(text[i]!) && !JSON_SPACE.test(text[i]!)) i += 1;
    }
    tokens.push(text.slice(start, i));
  }
  return tokens;
}

/** Re-indent valid JSON (2 spaces), or put it on one line. Only white space between tokens changes. */
export function layoutJsonText(text: string, style: 'pretty' | 'compact'): string {
  const tokens = jsonTokens(text);
  if (style === 'compact') return tokens.join('');
  const out: string[] = [];
  let depth = 0;
  const newline = () => out.push(`\n${'  '.repeat(depth)}`);
  tokens.forEach((token, index) => {
    const opensEmpty = tokens[index + 1] === '}' || tokens[index + 1] === ']';
    const closesEmpty = tokens[index - 1] === '{' || tokens[index - 1] === '[';
    if (token === '{' || token === '[') {
      out.push(token);
      depth += 1;
      if (!opensEmpty) newline();
    } else if (token === '}' || token === ']') {
      depth -= 1;
      if (!closesEmpty) newline();
      out.push(token);
    } else if (token === ',') {
      out.push(token);
      newline();
    } else {
      out.push(token === ':' ? ': ' : token);
    }
  });
  return out.join('');
}

/** `12.30e1` → digits and exponent without padding, so equal values compare equal. */
function decimalParts(lexeme: string): string | null {
  const match = /^([-+]?)(\d*)(?:\.(\d*))?(?:e([-+]?\d+))?$/i.exec(lexeme);
  if (!match || !(match[2] || match[3])) return null;
  const fraction = match[3] ?? '';
  const digits = `${match[2]}${fraction}`.replace(/^0+/, '');
  const trimmed = digits.replace(/0+$/, '');
  if (!trimmed) return '0';
  const exponent = Number(match[4] ?? 0) - fraction.length + (digits.length - trimmed.length);
  return `${match[1] === '-' ? '-' : ''}${trimmed}e${exponent}`;
}

/** False when a JavaScript number cannot hold the written decimal value (long ids, long fractions). */
function isExactDecimal(lexeme: string): boolean {
  const written = decimalParts(lexeme);
  return written !== null && written === decimalParts(String(Number(lexeme)));
}

/** What `JSON.parse` silently drops from valid JSON text. */
export function jsonTextLosses(text: string): StructuredTextLoss[] {
  const tokens = jsonTokens(text);
  const scopes: (Set<string> | null)[] = [];
  let duplicates = false;
  let numbers = false;
  tokens.forEach((token, index) => {
    const first = token[0]!;
    if (token === '{') scopes.push(new Set());
    else if (token === '[') scopes.push(null);
    else if (token === '}' || token === ']') scopes.pop();
    else if (first === '"' && tokens[index + 1] === ':') {
      const keys = scopes[scopes.length - 1];
      const key = JSON.parse(token) as string;
      if (keys?.has(key)) duplicates = true;
      keys?.add(key);
    } else if ((first === '-' || (first >= '0' && first <= '9')) && !isExactDecimal(token)) {
      numbers = true;
    }
  });
  return [...(duplicates ? (['duplicate-keys'] as const) : []), ...(numbers ? (['numbers'] as const) : [])];
}

/** Numbers print as they were written (`0644`, `1.10`, ids longer than 2^53). */
const keepNumberSource = (tags: Tags): Tags =>
  tags.map((tag) => {
    if (typeof tag === 'string' || !('stringify' in tag) || !tag.stringify) return tag;
    if (!/:(int|float)$/.test(tag.tag)) return tag;
    const { stringify } = tag;
    return {
      ...tag,
      stringify: (item, ctx, onComment, onChompKeep) =>
        item.source ?? stringify(item, ctx, onComment, onChompKeep),
    };
  });

function parseYamlDocument(text: string): Document.Parsed {
  return parseDocument(text, { strict: true, customTags: keepNumberSource });
}

function countYamlComments(text: string): number {
  let count = 0;
  let previous = '';
  for (const token of new Lexer().lex(text)) {
    // \x1f announces a scalar, whose own text may start with `#`.
    if (token[0] === '#' && previous !== '\x1f') count += 1;
    previous = token;
  }
  return count;
}

const JSON_LIKE_TAG = /^tag:yaml\.org,2002:(str|int|float|bool|null|seq|map)$/;

/** What converting YAML text to JSON drops. Expects text that parses. */
export function yamlTextLosses(text: string): StructuredTextLoss[] {
  const doc = parseYamlDocument(text);
  let tags = false;
  let keys = false;
  let numbers = false;
  // One visitor for every node: with a `Map` and a `Node` visitor, maps would only reach the first.
  visit(doc, (_key, node) => {
    if (!isNode(node)) return;
    if (node.tag && !JSON_LIKE_TAG.test(node.tag)) tags = true;
    if (isMap(node)) {
      // JSON keys are strings, so `1` and `"1"` meet, and a list or an empty key has no equivalent.
      const names = new Set<string>();
      for (const { key } of node.items) {
        const name = isScalar(key) && key.value !== null ? String(key.value) : null;
        if (name === null || typeof (key as Scalar).value === 'object' || names.has(name)) keys = true;
        else names.add(name);
      }
    }
    if (!isScalar(node)) return;
    // Dates (YAML 1.1 documents) and binary data have no JSON form.
    if (node.value !== null && typeof node.value === 'object') tags = true;
    if (typeof node.value !== 'number') return;
    const source = node.source ?? '';
    if (!Number.isFinite(node.value)) numbers = true;
    // Many tools read `0644` as octal, and an unquoted version such as `3.10` would become 3.1.
    else if (/^[-+]?0\d|\.\d*0$/.test(source)) numbers = true;
    else if (/^[-+]?[\d.]/.test(source) && !/^0[xo]/i.test(source) && !isExactDecimal(source)) numbers = true;
  });
  return [
    ...(countYamlComments(text) > 0 ? (['comments'] as const) : []),
    ...(tags ? (['tags'] as const) : []),
    ...(keys ? (['keys'] as const) : []),
    ...(numbers ? (['numbers'] as const) : []),
  ];
}

/** Tidy YAML indentation and spacing, keeping comments, tags, anchors, quotes and number spelling. */
export function layoutYamlText(text: string): { ok: true; text: string } | { ok: false; error: string } {
  const doc = parseYamlDocument(text);
  if (doc.errors.length > 0) return { ok: false, error: t('Invalid YAML') };
  // Comments only: the library would add a `null` value the user never wrote.
  if (doc.contents === null || (isScalar(doc.contents) && !doc.contents.source && doc.contents.value === null)) {
    return { ok: true, text: `${text.trimEnd()}\n` };
  }
  const printed = doc.toString({ indent: 2 });
  const out = printed.endsWith('\n') ? printed : `${printed}\n`;
  // The library re-prints the document, so check its work before it replaces the user's text.
  const again = parseYamlDocument(out);
  const same =
    again.errors.length === 0 &&
    JSON.stringify(again.toJS()) === JSON.stringify(doc.toJS()) &&
    countYamlComments(out) === countYamlComments(text);
  return same ? { ok: true, text: out } : { ok: false, error: t('Cannot format this YAML without changing it') };
}

const LOSS_TEXT: Record<StructuredTextLoss, string> = {
  comments: t('comments are removed'),
  tags: t('tags and special types (such as !Ref, !!set or dates) are removed or rewritten'),
  keys: t('some keys are renamed or merged, because JSON keys are plain text'),
  'duplicate-keys': t('only the last of each repeated key is kept'),
  numbers: t('some numbers are rounded or written differently (long ids, leading or trailing zeros)'),
};

/** One readable sentence for a confirmation dialog. */
export function describeStructuredTextLosses(losses: readonly StructuredTextLoss[]): string {
  const parts = losses.map((loss) => LOSS_TEXT[loss]);
  const list =
    parts.length > 1
      ? t('{items} and {last}', { items: parts.slice(0, -1).join(', '), last: parts[parts.length - 1]! })
      : (parts[0] ?? '');
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}
