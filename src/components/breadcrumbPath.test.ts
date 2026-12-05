import { describe, expect, it } from 'vitest';
import { normalizeData } from '../model';
import { breadcrumbFromPath } from './breadcrumbPath';

const TS = '2026-01-01T00:00:00.000Z';
const data = {
  ...normalizeData(null),
  teams: [{ id: 't1', name: 'Platform', createdAt: TS }],
  people: [{ id: 'p1', teamId: 't1', name: 'Ada', createdAt: TS }],
};
const at = (path: string) => breadcrumbFromPath(data, path);
const labels = (path: string) => at(path).map((c) => c.label);

describe('breadcrumbFromPath games', () => {
  it('names the hub and a game page', () => {
    expect(at('/games')).toEqual([{ label: 'Games' }]);
    expect(at('/games/2048')).toEqual([{ label: 'Games', to: '/games' }, { label: '2048' }]);
    expect(labels('/games/sudoku')).toEqual(['Games', 'Sudoku']);
    expect(labels('/games/__proto__')).toEqual(['Games']);
  });
});

describe('breadcrumbFromPath', () => {
  it('names the top-level pages with a single plain segment', () => {
    expect(at('/')).toEqual([{ label: 'Home' }]);
    expect(labels('/teams')).toEqual(['Teams']);
    expect(labels('/todos')).toEqual(['To-dos']);
    expect(labels('/guide')).toEqual(['User guide']);
    expect(labels('/settings')).toEqual(['Settings']);
  });

  it('calls /archive "Archive", not "Cadence"', () => {
    expect(labels('/archive')).toEqual(['Archive']);
    expect(labels('/archive/')).toEqual(['Archive']);
  });

  it('falls back to "Cadence" only for a path it does not know', () => {
    expect(labels('/nowhere')).toEqual(['Cadence']);
  });

  it('links Tools to the tools hub and leaves Utilities (no route) and the tool plain', () => {
    expect(at('/utilities/tools/encode')).toEqual([
      { label: 'Utilities' },
      { label: 'Tools', to: '/utilities/tools' },
      { label: 'Encode' },
    ]);
    expect(at('/utilities/tools')).toEqual([{ label: 'Utilities' }, { label: 'Tools' }]);
    expect(labels('/utilities/tools/erd')).toEqual(['Utilities', 'Tools', 'ERD']);
    expect(labels('/utilities/structured')).toEqual(['Utilities', 'JSON / YAML']);
  });

  it('links Analytics from its activity report', () => {
    expect(at('/analytics/activity')).toEqual([{ label: 'Analytics', to: '/analytics' }, { label: 'Activity' }]);
  });

  it('shows a team overview as Teams (link) then the team, which is the current page', () => {
    expect(at('/teams/t1')).toEqual([{ label: 'Teams', to: '/teams' }, { label: 'Platform' }]);
  });

  it('links the team name to its overview from a team sub-page', () => {
    expect(at('/teams/t1/me')).toEqual([
      { label: 'Teams', to: '/teams' },
      { label: 'Platform', to: '/teams/t1' },
      { label: 'Me' },
    ]);
    expect(labels('/teams/t1/leader')).toEqual(['Teams', 'Platform', 'My leader']);
    expect(labels('/teams/t1/skip-level')).toEqual(['Teams', 'Platform', 'Skip-level']);
    expect(labels('/teams/t1/people')).toEqual(['Teams', 'Platform', 'Members']);
    expect(labels('/teams/t1/people/p1')).toEqual(['Teams', 'Platform', 'Ada']);
    expect(labels('/teams/t1/people/gone')).toEqual(['Teams', 'Platform', 'Person']);
  });

  it('survives an unknown team and an unknown team sub-route', () => {
    expect(labels('/teams/zzz')).toEqual(['Teams', 'Team']);
    expect(labels('/teams/t1/whatever')).toEqual(['Teams', 'Platform']);
  });

  it('returns only string labels for paths that name Object.prototype members', () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(labels(`/utilities/tools/${name}`)).toEqual(['Utilities', 'Tools']);
      expect(labels(`/${name}`)).toEqual(['Cadence']);
    }
  });
});
