import { describe, expect, it } from 'vitest';
import { emptyData, type AppData } from '../../core/model';
import { activeDocumentTabs, activePersonItems } from './activeRecords';
import { buildArchiveIndex } from './archiveIndex';

const TS = '2026-01-01T00:00:00.000Z';
const AT = '2026-02-02T00:00:00.000Z';
const SECRET = 'SECRET-BODY';

const note = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: id, body: SECRET, bodyPlainText: SECRET, locked: false, createdAt: TS, updatedAt: TS, ...over,
});
const nlist = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, sortOrder: 0, createdAt: TS, ...over });

const build = (over: Partial<AppData>): AppData => ({ ...emptyData(), ...over });

describe('buildArchiveIndex', () => {
  it('is empty when nothing is archived', () => {
    const d = build({ notes: [note('n')], noteGroups: [nlist('g')] });
    expect(buildArchiveIndex(d)).toEqual([]);
  });

  it('lists a nested archived list once, with notes inside it hidden from the index', () => {
    const d = build({
      noteGroups: [
        nlist('root'),
        nlist('top', { parentId: 'root', archived: true, archivedAt: AT }),
        nlist('child', { parentId: 'top', archived: true }),
      ],
      notes: [
        note('inside', { groupId: 'child', archived: true }),
        note('inside2', { groupId: 'top' }),
        note('alone', { groupId: 'root', archived: true, archivedAt: AT }),
        note('loose', { archived: true }),
        note('active', { groupId: 'root' }),
      ],
    });
    expect(buildArchiveIndex(d)).toEqual([
      { kind: 'noteList', id: 'top', title: 'top', location: 'root', archivedAt: AT },
      { kind: 'note', id: 'alone', title: 'alone', location: 'root', archivedAt: AT },
      { kind: 'note', id: 'loose', title: 'loose', location: 'Notes', archivedAt: undefined },
    ]);
  });

  it('labels notes with the full list path, and a missing list as Notes', () => {
    const d = build({
      noteGroups: [nlist('work', { name: 'Work' }), nlist('plans', { name: 'Plans', parentId: 'work' })],
      notes: [
        note('a', { groupId: 'plans', archived: true }),
        note('b', { groupId: 'plans', archived: true }),
        note('c', { groupId: 'gone', archived: true }),
      ],
    });
    expect(buildArchiveIndex(d).map((e) => [e.id, e.location])).toEqual([
      ['a', 'Work / Plans'],
      ['b', 'Work / Plans'],
      ['c', 'Notes'],
    ]);
  });

  it('lists archived todo lists once and individually archived todos outside them', () => {
    const todo = (id: string, groupId: string, archived?: boolean) => ({
      id, groupId, title: id, status: 'todo' as const, done: false, createdAt: TS, updatedAt: TS, ...(archived ? { archived: true } : {}),
    });
    const d = build({
      todoGroups: [
        { id: 'tg1', name: 'Work', sortOrder: 0, createdAt: TS, archived: true, archivedAt: AT },
        { id: 'tg2', name: 'Home', sortOrder: 1, createdAt: TS },
      ],
      todoItems: [todo('in-archived-list', 'tg1', true), todo('solo', 'tg2', true), todo('open', 'tg2')],
    });
    expect(buildArchiveIndex(d)).toEqual([
      { kind: 'todoList', id: 'tg1', title: 'Work', location: 'To-dos', archivedAt: AT },
      { kind: 'todo', id: 'solo', title: 'solo', location: 'Home', archivedAt: undefined },
    ]);
  });

  it('lists utilities, team items and archived teams', () => {
    const d = build({
      teams: [
        { id: 't1', name: 'Platform', createdAt: TS, status: 'active' },
        { id: 't2', name: 'Old team', createdAt: TS, status: 'archived' },
      ],
      people: [{ id: 'p1', teamId: 't1', name: 'Pat', createdAt: TS }],
      items: [
        { id: 'i1', personId: 'p1', kind: 'goal', title: 'Goal', body: SECRET, done: false, createdAt: TS, updatedAt: TS, archived: true, archivedAt: AT },
        { id: 'i2', personId: 'p1', kind: 'note', title: 'Open', body: '', done: false, createdAt: TS, updatedAt: TS },
      ],
      utilityDocumentTabs: [{ id: 'd1', title: 'Doc', body: SECRET, updatedAt: TS, archived: true }],
      utilityStructuredTabs: [{ id: 'j1', title: 'Json', content: SECRET, language: 'json', mode: 'edit', updatedAt: TS, archived: true }],
      utilityErdDocuments: [
        { id: 'e1', title: 'ERD', createdAt: TS, updatedAt: TS, archived: true, document: { version: 1, tables: [], relations: [] } as never },
      ],
      utilitySketchDocuments: [{ id: 's1', title: 'Sketch', createdAt: TS, updatedAt: TS, sceneJson: SECRET, archived: true }],
    });
    const index = buildArchiveIndex(d);
    expect(index.map((e) => [e.kind, e.id, e.location])).toEqual([
      ['document', 'd1', 'Utilities / Document'],
      ['structured', 'j1', 'Utilities / JSON & YAML'],
      ['erd', 'e1', 'Utilities / ERD'],
      ['sketch', 's1', 'Utilities / Sketch'],
      ['teamItem', 'i1', 'Pat · Platform'],
      ['team', 't2', 'Teams'],
    ]);
  });

  it('never carries body, content or scene data', () => {
    const d = build({
      notes: [note('n', { archived: true })],
      utilityDocumentTabs: [{ id: 'd1', title: 'Doc', body: SECRET, updatedAt: TS, archived: true }],
      utilitySketchDocuments: [{ id: 's1', title: 'Sketch', createdAt: TS, updatedAt: TS, sceneJson: SECRET, archived: true }],
    });
    const index = buildArchiveIndex(d);
    expect(index).toHaveLength(3);
    expect(JSON.stringify(index)).not.toContain(SECRET);
    for (const e of index) expect(Object.keys(e).sort()).toEqual(['archivedAt', 'id', 'kind', 'location', 'title']);
  });
});

describe('active record selectors', () => {
  it('leave archived records out without touching the data', () => {
    const d = build({
      utilityDocumentTabs: [
        { id: 'a', title: 'a', body: '', updatedAt: TS, archived: true },
        { id: 'b', title: 'b', body: '', updatedAt: TS },
      ],
    });
    expect(activeDocumentTabs(d).map((t) => t.id)).toEqual(['b']);
    expect(d.utilityDocumentTabs).toHaveLength(2);
    expect(activePersonItems(build({}))).toEqual([]);
  });
});
