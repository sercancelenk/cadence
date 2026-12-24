'use strict';

/**
 * Finds the tables and keys of a TOML file without changing a byte of it, so one table can be added or removed and
 * the rest, comments and layout included, stays as its owner wrote it. Values are located, not interpreted.
 */

/** @typedef {{ type: 'table' | 'array' | 'pair'; path: string[]; start: number; end: number; value?: string }} Statement */

class Malformed extends Error {}

const isSpace = (c) => c === ' ' || c === '\t';

/** End of the string that starts at `i`, one past its closing quote. */
function stringEnd(text, i) {
  const quote = text[i];
  const long = text.startsWith(quote.repeat(3), i);
  if (!long) {
    for (let p = i + 1; p < text.length && text[p] !== '\n'; p += 1) {
      if (text[p] === '\\' && quote === '"') p += 1;
      else if (text[p] === quote) return p + 1;
    }
    throw new Malformed();
  }
  for (let p = i + 3; p < text.length; p += 1) {
    if (text[p] === '\\' && quote === '"') {
      p += 1;
    } else if (text.startsWith(quote.repeat(3), p)) {
      // Up to two more quotes belong to the text itself.
      p += 3;
      for (let extra = 0; extra < 2 && text[p] === quote; extra += 1) p += 1;
      return p;
    }
  }
  throw new Malformed();
}

const lineEnd = (text, i) => {
  const nl = text.indexOf('\n', i);
  return nl === -1 ? text.length : nl;
};

/** @returns {string | null} null when it is not one plain string */
function parseString(raw) {
  const s = raw.trim();
  if (/^'[^'\n]*'$/.test(s)) return s.slice(1, -1);
  if (!/^"(?:[^"\\\n]|\\.)*"$/.test(s)) return null;
  try {
    return JSON.parse(s.replace(/\\U([0-9A-Fa-f]{8})/g, (_m, hex) => JSON.stringify(String.fromCodePoint(parseInt(hex, 16))).slice(1, -1)));
  } catch {
    return null;
  }
}

/** An array that holds only plain strings. @returns {string[] | null} */
function parseStringArray(raw) {
  const s = raw.trim();
  if (!s.startsWith('[') || !s.endsWith(']')) return null;
  const out = [];
  let i = 1;
  let wantsComma = false;
  while (i < s.length - 1) {
    const c = s[i];
    if (/\s/.test(c)) {
      i += 1;
    } else if (c === '#') {
      i = lineEnd(s, i);
    } else if (c === ',' && wantsComma) {
      wantsComma = false;
      i += 1;
    } else if ((c === '"' || c === "'") && !wantsComma) {
      let end;
      try {
        end = stringEnd(s, i);
      } catch {
        return null;
      }
      const value = parseString(s.slice(i, end));
      if (value === null) return null;
      out.push(value);
      wantsComma = true;
      i = end;
    } else {
      return null;
    }
  }
  return out;
}

/** A dotted key. @returns {{ path: string[]; end: number }} */
function keyAt(text, i) {
  const path = [];
  for (;;) {
    while (isSpace(text[i])) i += 1;
    if (text[i] === '"' || text[i] === "'") {
      const end = stringEnd(text, i);
      const name = parseString(text.slice(i, end));
      if (name === null) throw new Malformed();
      path.push(name);
      i = end;
    } else {
      const bare = /^[\p{L}\p{N}_-]+/u.exec(text.slice(i, i + 1_000))?.[0];
      if (!bare) throw new Malformed();
      path.push(bare);
      i += bare.length;
    }
    while (isSpace(text[i])) i += 1;
    if (text[i] !== '.') return { path, end: i };
    i += 1;
  }
}

function valueEnd(text, i) {
  const c = text[i];
  if (c === '"' || c === "'") return stringEnd(text, i);
  if (c === '[' || c === '{') {
    const open = [];
    for (let p = i; p < text.length; ) {
      const at = text[p];
      if (at === '"' || at === "'") {
        p = stringEnd(text, p);
        continue;
      }
      if (at === '#') {
        p = lineEnd(text, p);
        continue;
      }
      if (at === '[' || at === '{') open.push(at === '[' ? ']' : '}');
      else if (at === ']' || at === '}') {
        if (open.pop() !== at) throw new Malformed();
        if (!open.length) return p + 1;
      }
      p += 1;
    }
    throw new Malformed();
  }
  let end = i;
  while (end < text.length && text[end] !== '\n' && text[end] !== '#') end += 1;
  if (!text.slice(i, end).trim()) throw new Malformed();
  return i + text.slice(i, end).trimEnd().length;
}

/** Only a comment may follow on the line. @returns the start of the next line */
function restOfLine(text, i) {
  const end = lineEnd(text, i);
  if (!/^[ \t]*(?:#.*)?\r?$/.test(text.slice(i, end))) throw new Malformed();
  return Math.min(text.length, end + 1);
}

/** @returns {Statement[] | null} in file order, null for text that is not TOML */
function scanToml(text) {
  const out = [];
  let table = [];
  let i = text.startsWith('\ufeff') ? 1 : 0;
  try {
    while (i < text.length) {
      if (/\s/.test(text[i])) {
        i += 1;
        continue;
      }
      if (text[i] === '#') {
        i = lineEnd(text, i);
        continue;
      }
      const start = i;
      if (text[i] === '[') {
        const close = text[i + 1] === '[' ? ']]' : ']';
        const key = keyAt(text, i + close.length);
        if (!text.startsWith(close, key.end)) throw new Malformed();
        i = restOfLine(text, key.end + close.length);
        table = key.path;
        out.push({ type: close === ']' ? 'table' : 'array', path: key.path, start, end: i });
        continue;
      }
      const key = keyAt(text, i);
      if (text[key.end] !== '=') throw new Malformed();
      let from = key.end + 1;
      while (isSpace(text[from])) from += 1;
      const to = valueEnd(text, from);
      i = restOfLine(text, to);
      out.push({ type: 'pair', path: [...table, ...key.path], start, end: i, value: text.slice(from, to) });
    }
    return out;
  } catch (err) {
    if (err instanceof Malformed) return null;
    throw err;
  }
}

const startsWithPath = (path, prefix) => prefix.every((p, i) => path[i] === p);

module.exports = { scanToml, parseString, parseStringArray, startsWithPath };
