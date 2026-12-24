import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compactStructuredText,
  convertStructuredText,
  formatStructuredText,
  stringifyStructuredTextDocument,
} from './structuredText';
import {
  describeStructuredTextLosses,
  jsonTextLosses,
  layoutJsonText,
  yamlTextLosses,
} from './structuredTextLossless';

const textOf = (result: { ok: true; text: string } | { ok: false; error: string }) =>
  result.ok ? result.text : `ERROR ${result.error}`;

describe('JSON layout', () => {
  it.each([
    {},
    [],
    [[], {}, [{}], { a: [] }],
    { a: 1, b: [1, 'two', null, true, -0.5, 1e21], 'k:{},[]"\\': 'x: {y}, [z] "q" \\ \n\t é 🎉' },
    'plain',
    null,
    '',
  ])('matches JSON.stringify for ordinary values: %j', (value) => {
    const pretty = JSON.stringify(value, null, 2);
    const compact = JSON.stringify(value);
    expect(layoutJsonText(compact, 'pretty')).toBe(pretty);
    expect(layoutJsonText(pretty, 'compact')).toBe(compact);
  });

  const RISKY = '{"id":12345678901234567890,"v":1.0,"u":"\\u00e7","dup":1,"dup":2}';
  it('keeps long ids, number spelling, escapes and repeated keys', () => {
    const pretty = textOf(formatStructuredText(RISKY, 'json'));
    expect(pretty).toContain('"id": 12345678901234567890,\n  "v": 1.0,\n  "u": "\\u00e7",\n  "dup": 1,\n  "dup": 2');
    expect(textOf(compactStructuredText(pretty, 'json'))).toBe(`${RISKY}\n`);
    expect(JSON.parse(textOf(stringifyStructuredTextDocument(pretty, 'json')))).toBe(RISKY);
  });

  it('keeps them when unwrapping a stringified document', () => {
    expect(textOf(compactStructuredText(JSON.stringify(RISKY), 'json'))).toBe(`${RISKY}\n`);
  });
});

describe('YAML Format', () => {
  it('keeps comments, tags, anchors, quotes, number spelling and directives', () => {
    const source =
      '# head\nbase: &b {x: 1}\nc:\n    <<: *b\nmode: 0644\nver: 1.10\nid: 12345678901234567890\nno: "no"\nl:\n    - !Ref Foo # why\n# end\n';
    const out = textOf(formatStructuredText(source, 'yaml'));
    for (const part of ['# head', '&b', '<<: *b', 'mode: 0644', 'ver: 1.10', 'id: 12345678901234567890', '"no"', '- !Ref Foo # why', '# end']) {
      expect(out).toContain(part);
    }
    expect(textOf(formatStructuredText(out, 'yaml'))).toBe(out);
  });

  it('leaves a comment-only document alone', () => {
    expect(textOf(formatStructuredText('# only\n\n# notes\n', 'yaml'))).toBe('# only\n\n# notes\n');
  });

  it('still turns pasted JSON into block YAML, and reports what that drops', () => {
    expect(formatStructuredText('{"a":[1]}', 'yaml')).toEqual({ ok: true, text: 'a:\n  - 1\n', notice: undefined });
    expect(formatStructuredText('{"id":12345678901234567890}', 'yaml')).toMatchObject({ losses: ['numbers'] });
  });
});

describe('losses', () => {
  it.each([
    ['{"a":1,"b":{"a":1},"c":[{"a":1},{"a":2}]}', []],
    ['{"a":{"x":1,"\\u0078":2}}', ['duplicate-keys']],
    ['[9007199254740993]', ['numbers']],
    ['[0.1, 1.50, 1e3, -0, 100, 1E-7, 9007199254740992]', []],
    ['[1e400]', ['numbers']],
    ['{"text":"12345678901234567890 # not a number"}', []],
  ])('JSON %s', (text, expected) => {
    expect(jsonTextLosses(text)).toEqual(expected);
  });

  it.each([
    ['a: 1\nb: "# text"\nc: |\n  # text\n', []],
    ['a: 1 # c\n', ['comments']],
    ['a: !Ref x\n', ['tags']],
    ['a: 0644\n', ['numbers']],
    ['a: .inf\n', ['numbers']],
    ['python: 3.10\n', ['numbers']],
    ['price: 10.5\n', []],
    ['1: a\n"1": b\n', ['keys']],
    ['true: a\n"true": b\n', ['keys']],
    ['~: a\n', ['keys']],
    ['? [a, b]\n: 1\n', ['keys']],
    ['a: !!set {x, y}\n', ['tags']],
    ['a: !Sub {x: 1}\n', ['tags']],
    ['a: !!binary aGk=\n', ['tags']],
    ['a: !!str 12\nb: !!int 3\n', []],
    ['%YAML 1.1\n---\nd: 2024-01-01\n', ['tags']],
    ['80: http\n443: https\n', []],
    ['a: 0x1F\nb: 0o17\nc: 0\nd: 0.5\ne: +1\n', []],
  ])('YAML %j', (text, expected) => {
    expect(yamlTextLosses(text)).toEqual(expected);
  });

  it('Convert reports them, and none when the text carries over', () => {
    expect(convertStructuredText('a: 1 # c\n', 'json')).toMatchObject({ losses: ['comments'] });
    expect(convertStructuredText('{"a":1,"a":2}', 'yaml')).toMatchObject({ losses: ['duplicate-keys'] });
    expect(convertStructuredText('{"a":1}', 'yaml')).toEqual({ ok: true, text: 'a: 1\n' });
    expect(textOf(convertStructuredText('{"id":12345678901234567890}', 'json'))).toContain('12345678901234567890');
  });

  it('describes them in one sentence', () => {
    expect(describeStructuredTextLosses(['comments'])).toBe('Comments are removed.');
    expect(describeStructuredTextLosses(['comments', 'duplicate-keys'])).toBe(
      'Comments are removed and only the last of each repeated key is kept.',
    );
  });
});

describe('Format over many generated documents', () => {
  // The yaml library warns once per unknown tag; the generated documents hold hundreds.
  beforeEach(() => void vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined));
  afterEach(() => void vi.restoreAllMocks());

  // Small seeded generator: failures repeat, and every run checks the same documents.
  const random = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const SCALARS = ['12345678901234567890', '1.10', '-0.5e10', 'true', 'null', '"q \\" \\\\ {x}: [y], # z"', '"ç🎉"', '""'];

  function jsonDoc(next: () => number, depth = 0): string {
    const space = () => ['', ' ', '\n', '\r\n\t'][Math.floor(next() * 4)]!;
    const kind = depth > 3 ? 2 : Math.floor(next() * 3);
    if (kind === 2) return SCALARS[Math.floor(next() * SCALARS.length)]!;
    const items = Array.from({ length: Math.floor(next() * 4) }, () => {
      const value = jsonDoc(next, depth + 1);
      return kind === 0 ? value : `"k${Math.floor(next() * 3)}"${space()}:${space()}${value}`;
    });
    return `${kind === 0 ? '[' : '{'}${space()}${items.join(`${space()},${space()}`)}${space()}${kind === 0 ? ']' : '}'}`;
  }

  function yamlDoc(next: () => number, indent = 0): string {
    const pad = ' '.repeat(indent);
    const plain = ['0644', '1.10', '12345678901234567890', 'text here', '"no"', "'it''s'", '!Ref Foo', '~', '[1, a]', '{x: 0644}'];
    return Array.from({ length: 1 + Math.floor(next() * 3) }, (_, i) => {
      const note = next() < 0.3 ? `${pad}# note ${i}\n` : '';
      const tail = next() < 0.3 ? ' # tail' : '';
      if (indent < 9 && next() < 0.4) return `${note}${pad}k${i}:${tail}\n${yamlDoc(next, indent + 3)}`;
      if (next() < 0.2) return `${note}${pad}k${i}: |\n${pad}   # not a comment\n${pad}     deeper\n`;
      return `${note}${pad}k${i}:   ${plain[Math.floor(next() * plain.length)]}${tail}\n`;
    }).join('');
  }

  const withoutSpace = (value: string) => value.replace(/\s/g, '');

  it('JSON: only white space changes, and formatting twice changes nothing more', () => {
    const next = random(7);
    for (let i = 0; i < 400; i++) {
      const source = jsonDoc(next);
      if (!/^[[{]/.test(source)) continue;
      const pretty = textOf(formatStructuredText(source, 'json'));
      expect(withoutSpace(pretty)).toBe(withoutSpace(source));
      expect(JSON.parse(pretty)).toEqual(JSON.parse(source));
      expect(textOf(formatStructuredText(pretty, 'json'))).toBe(pretty);
      expect(textOf(formatStructuredText(textOf(compactStructuredText(source, 'json')), 'json'))).toBe(pretty);
    }
  });

  it('YAML: every character but white space stays, and formatting twice changes nothing more', () => {
    const next = random(11);
    for (let i = 0; i < 300; i++) {
      const source = yamlDoc(next);
      const out = textOf(formatStructuredText(source, 'yaml'));
      expect(withoutSpace(out)).toBe(withoutSpace(source));
      expect(textOf(formatStructuredText(out, 'yaml'))).toBe(out);
    }
  });
});
