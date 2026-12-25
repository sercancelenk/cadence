import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { scanToml, parseString, parseStringArray } = require('./toml.cjs');
const { removeJsonMember } = require('./json.cjs');

describe('scanToml', () => {
  const paths = (text: string) => scanToml(text)?.map((s: { path: string[] }) => s.path.join('/'));

  it('finds tables and keys, also written in unusual ways', () => {
    expect(
      paths(
        [
          'model = "gpt" # x [not.a.table]',
          'a . "b.c" . \'d\' = 1979-05-27 07:32:00',
          '[ mcp_servers . "my server" ]',
          'args = [ "a", # ] comment',
          '  "[b]", ]',
          'env = { A = "}", B = [1, {c=2}] }',
          '[[list]]',
          'x = 1',
        ].join('\r\n'),
      ),
    ).toEqual(['model', 'a/b.c/d', 'mcp_servers/my server', 'mcp_servers/my server/args', 'mcp_servers/my server/env', 'list', 'list/x']);
  });

  it('does not take text inside strings for tables', () => {
    expect(paths('text = """\n[mcp_servers.cadence]\nargs = 1\n\\""" still """\n[real]\n')).toEqual(['text', 'real']);
    expect(paths("text = '''\n[a]\n''''\nb = 1")).toEqual(['text', 'b']);
    expect(paths('')).toEqual([]);
    expect(paths('\ufeffa = 1')).toEqual(['a']);
  });

  it.each(['a', 'a =', 'a = "x', 'a = """x', '[a', '[a] b', 'a = [1, 2', 'a = {b = 1]', 'a = "x" y', '= 1', '[]', 'a = "x"\n"'])(
    'says no to what is not TOML: %s',
    (text) => expect(scanToml(text)).toBeNull(),
  );

  it('reads strings and lists of strings, nothing else', () => {
    expect(parseString('"a\\u00e7\\"\\U0001F600"')).toBe('aç"😀');
    expect(parseString("'C:\\x'")).toBe('C:\\x');
    expect(parseString('"""a"""')).toBeNull();
    expect(parseString('"\\e"')).toBeNull();
    expect(parseStringArray('["mcp", \'/a b\', # c\n]')).toEqual(['mcp', '/a b']);
    expect(parseStringArray('["a" "b"]')).toBeNull();
    expect(parseStringArray('[1]')).toBeNull();
    expect(parseStringArray('"a"')).toBeNull();
  });
});

describe('removeJsonMember', () => {
  const at = ['mcpServers', 'cadence'] as [string, string];
  it('takes one member out and leaves every other byte', () => {
    const file = (inside: string) => `{\n\t"a": [1, "}"],\n\t"mcpServers": {${inside}},  "z": {"cadence": 1}\n}\n`;
    const own = '"cadence": {"args": ["\\"}{", 1], "x": {}}';
    expect(removeJsonMember(file(`\n\t\t${own}\n\t`), at)).toBe(file(''));
    expect(removeJsonMember(file(` ${own} , "b" : 1e5 `), at)).toBe(file(' "b" : 1e5 '));
    expect(removeJsonMember(file(` "b" : null , ${own}\n`), at)).toBe(file(' "b" : null\n'));
    expect(removeJsonMember(file(`"a":true,${own},"b":{}`), at)).toBe(file('"a":true,"b":{}'));
  });

  it.each([
    '{"mcpServers": {"cadence": 1} // note\n}',
    '{"mcpServers": {"cadence": 1, "cadence": 2}}',
    '{"mcpServers": {"b": 1}, "mcpServers": {"cadence": 2}}',
    '{"mcpServers": {"b": 1}}',
    '{"mcpServers": []}',
    '[]',
    'null',
    '',
  ])('leaves alone what it cannot change safely: %s', (text) => expect(removeJsonMember(text, at)).toBeNull());
});
