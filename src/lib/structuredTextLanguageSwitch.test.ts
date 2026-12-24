import { describe, expect, it } from 'vitest';
import { describeLanguageSwitch, planLanguageSwitch } from './structuredTextLanguageSwitch';

describe('planLanguageSwitch', () => {
  it.each([
    // text, target, kind, result
    ['{"a":1}', 'yaml', 'converted', 'a: 1\n'],
    ['a: 1\n', 'json', 'converted', '{\n  "a": 1\n}\n'],
    ['[1, "x"]', 'yaml', 'converted', '- 1\n- x\n'],
    ['"just text"', 'yaml', 'converted', 'just text\n'],
    ['```json\n{"a":1}\n```', 'yaml', 'converted', 'a: 1\n'],
    ["{a: 1, 'b': [2,],}", 'yaml', 'converted', 'a: 1\nb:\n  - 2\n'],
    ['{ }', 'yaml', 'empty', ''],
    [' \n', 'json', 'empty', '{\n}\n'],
    ['{}', 'json', 'empty', '{}'],
    ['{"a":1}', 'json', 'label', '{"a":1}'],
    ['\uFEFF{"a":1}\r\n', 'json', 'label', '\uFEFF{"a":1}\r\n'],
    ['a: 1 # c', 'yaml', 'label', 'a: 1 # c'],
    ['# only a comment\n', 'yaml', 'label', '# only a comment\n'],
    ['a: [1', 'yaml', 'label', 'a: [1'],
    ['{"a": 1,, }', 'json', 'label', '{"a": 1,, }'],
  ] as const)('%j to %s: %s', (text, target, kind, expected) => {
    expect(planLanguageSwitch(text, target)).toMatchObject({ ok: true, kind, text: expected });
  });

  it.each([
    ['{"a": 1 "b": 2}', 'yaml', /^Line 1|^\d+ issues/],
    ['{\n  "a": 1, // note\n  "b": 2\n}', 'yaml', /line/i],
    ['{"a":', 'yaml', /line 1/i],
    ['a: 1\n---\nb: 2', 'json', /multiple documents/],
    ['a: 1\na: 2\n', 'json', /unique/],
  ] as const)('refuses %j to %s with a one-line reason', (text, target, reason) => {
    const plan = planLanguageSwitch(text, target);
    expect(plan).toMatchObject({ ok: false, error: expect.stringMatching(reason) });
    expect(!plan.ok && plan.error).not.toContain('\n');
  });

  it.each([
    ['a: 1 # c', 'json', ['comments']],
    ['{"a":1,"a":2}', 'yaml', ['duplicate-keys']],
    ['{"id":12345678901234567890,}', 'yaml', ['numbers']],
  ] as const)('reports what %j to %s loses', (text, target, losses) => {
    expect(planLanguageSwitch(text, target)).toMatchObject({ ok: true, kind: 'converted', losses });
  });

  it('keeps a URL inside a string when the JSON has a trailing comma', () => {
    expect(planLanguageSwitch('{"u":"http://x.y/*z*/",}', 'yaml')).toMatchObject({ text: 'u: http://x.y/*z*/\n' });
  });

  it('there and back gives the same values', () => {
    const source = '{"s":"no","n":[1,1.5,null,true],"o":{"k y":"a: b # c","m":"l1\\nl2"},"e":{},"l":[]}';
    const yaml = planLanguageSwitch(source, 'yaml');
    const json = yaml.ok ? planLanguageSwitch(yaml.text, 'json') : yaml;
    expect(json.ok && JSON.parse(json.text)).toEqual(JSON.parse(source));
  });

  it('says what happened', () => {
    const say = (text: string, target: 'json' | 'yaml') => {
      const plan = planLanguageSwitch(text, target);
      return plan.ok ? describeLanguageSwitch(plan, target) : plan.error;
    };
    expect(say('{"a":1}', 'yaml')).toBe('Converted to YAML');
    expect(say('x = {"a":1}', 'yaml')).toBe('Converted to YAML. Removed assignment wrapper');
    expect(say('a: 1', 'yaml')).toBe('The text already was YAML, so only the label changed');
    expect(say('a: [1', 'yaml')).toBe('The text does not look like JSON, so only the label changed to YAML');
  });
});
