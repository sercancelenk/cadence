'use strict';

/** Takes one member out of a JSON file's text; every other byte stays, so the owner's layout does too. */

const skipSpace = (text, i) => {
  while (/\s/.test(text[i] ?? '')) i += 1;
  return i;
};

function stringEnd(text, i) {
  for (let p = i + 1; ; p += 1) {
    if (text[p] === '\\') p += 1;
    else if (text[p] === '"') return p + 1;
  }
}

/** `text` is known to be valid JSON. */
function valueEnd(text, i) {
  if (text[i] === '"') return stringEnd(text, i);
  if (text[i] !== '{' && text[i] !== '[') {
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i += 1;
    return i;
  }
  let depth = 0;
  for (let p = i; ; p += 1) {
    if (text[p] === '"') p = stringEnd(text, p) - 1;
    else if (text[p] === '{' || text[p] === '[') depth += 1;
    else if (text[p] === '}' || text[p] === ']') {
      depth -= 1;
      if (depth === 0) return p + 1;
    }
  }
}

function membersOf(text, open) {
  const out = [];
  let i = skipSpace(text, open + 1);
  while (text[i] === '"') {
    const start = i;
    const keyEnd = stringEnd(text, i);
    const valueStart = skipSpace(text, skipSpace(text, keyEnd) + 1);
    const end = valueEnd(text, valueStart);
    out.push({ key: JSON.parse(text.slice(start, keyEnd)), start, valueStart, end });
    i = skipSpace(text, end);
    if (text[i] === ',') i = skipSpace(text, i + 1);
  }
  return { members: out, close: i };
}

/**
 * @param {string} text @param {[string, string]} path
 * @returns {string | null} null when the text is not plain JSON or the result would differ in anything else
 */
function removeJsonMember(text, [outer, name]) {
  let before;
  try {
    before = JSON.parse(text);
  } catch {
    return null;
  }
  if (!before || typeof before !== 'object' || Array.isArray(before)) return null;
  const group = before[outer];
  if (!group || typeof group !== 'object' || Array.isArray(group) || !Object.hasOwn(group, name)) return null;
  const parent = membersOf(text, skipSpace(text, 0)).members.filter((m) => m.key === outer);
  if (parent.length !== 1) return null;
  const { members, close } = membersOf(text, parent[0].valueStart);
  const at = members.findIndex((m) => m.key === name);
  const [from, to] =
    members.length === 1
      ? [parent[0].valueStart + 1, close]
      : at === members.length - 1
        ? [members[at - 1].end, members[at].end]
        : [members[at].start, members[at + 1].start];
  const next = text.slice(0, from) + text.slice(to);
  const { [name]: _gone, ...rest } = group;
  try {
    return JSON.stringify(JSON.parse(next)) === JSON.stringify({ ...before, [outer]: rest }) ? next : null;
  } catch {
    return null;
  }
}

module.exports = { removeJsonMember };
