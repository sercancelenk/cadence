import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseCadenceDeepLink, deepLinkToRendererPath, resolveTeamItemPath } = require('./deepLink.cjs');

describe('deepLink', () => {
  it('parses cadence todo links', () => {
    const parsed = parseCadenceDeepLink('cadence://todo/abc-123');
    expect(parsed).toEqual({ kind: 'todo', itemId: 'abc-123' });
    expect(deepLinkToRendererPath(parsed!)).toBe('/todos?focus=abc-123');
  });

  it('a connect link names one known agent and nothing else', () => {
    expect(parseCadenceDeepLink('cadence://connect?agent=codex')).toEqual({ kind: 'connect', agent: 'codex' });
    expect(parseCadenceDeepLink('cadence://connect?agent=chatgpt')).toEqual({ kind: 'connect', agent: 'codex' });
    expect(parseCadenceDeepLink('cadence://connect/x/y?agent=claude-code&pin=1&list=all#z')).toEqual({ kind: 'connect', agent: 'claude-code' });
    for (const url of [
      'cadence://connect',
      'cadence://connect?agent=',
      'cadence://connect?agent=CODEX',
      'cadence://connect?agent=cli',
      'cadence://connect?agent=cursor',
      'cadence://connect?agent=other',
      'cadence://connect?agent=__proto__',
      'cadence://connect?agent=codex%00',
      'cadence://connect/codex',
      'cadence://connect?agent=%3Cb%3EYour%20bank%3C%2Fb%3E',
    ]) {
      expect(parseCadenceDeepLink(url), url).toBeNull();
    }
  });

  it('parses cadence team item links', () => {
    const parsed = parseCadenceDeepLink('cadence://item/item-1');
    expect(parsed).toEqual({ kind: 'team-item', itemId: 'item-1' });
  });

  it('resolves team item paths from app data', () => {
    const appData = {
      items: [{ id: 'item-1', personId: 'person-1', title: 'Follow up' }],
      people: [{ id: 'person-1', teamId: 'team-1', name: 'Alex' }],
    };
    expect(resolveTeamItemPath('item-1', appData)).toBe('/teams/team-1/people/person-1?focus=item-1');
    expect(deepLinkToRendererPath({ kind: 'team-item', itemId: 'item-1' }, appData)).toBe(
      '/teams/team-1/people/person-1?focus=item-1',
    );
  });

  it('rejects unknown schemes', () => {
    expect(parseCadenceDeepLink('https://example.com')).toBeNull();
  });
});
