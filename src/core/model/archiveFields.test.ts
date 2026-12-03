/**
 * Archive marker (`archived` / `archivedAt`) on every archivable record:
 * data from older builds loads unchanged, the fields round-trip, unknown keys
 * survive, and junk values are read defensively.
 */

import { describe, expect, it } from 'vitest';
import { compactAppDataForPersist, normalizeData, type AppData } from './index';

const T1 = '2026-05-20T09:00:00.000Z';
const T2 = '2026-06-20T09:00:00.000Z';

const erdDoc = { version: 1, tables: [], relations: [] };

/** One archived-looking and one plain record of every archivable kind. */
const rawWith = (stamp: Record<string, unknown>): Record<string, unknown> => ({
  version: 3,
  teams: [{ id: 't1', name: 'Team', createdAt: T1, status: 'active' }],
  people: [{ id: 'p1', teamId: 't1', name: 'Pat' }],
  items: [{ id: 'i1', personId: 'p1', kind: 'note', title: 'Item', body: 'b', createdAt: T1, updatedAt: T1, ...stamp, future: 1 }],
  todoGroups: [{ id: 'tg', name: 'List', sortOrder: 0, createdAt: T1, ...stamp, future: 1 }],
  todoItems: [{ id: 'td', groupId: 'tg', title: 'Todo', status: 'todo', done: false, createdAt: T1, updatedAt: T1, ...stamp, future: 1 }],
  notes: [{ id: 'n1', title: 'Note', body: 'b', locked: false, createdAt: T1, updatedAt: T1, ...stamp, future: 1 }],
  noteGroups: [{ id: 'ng', name: 'Notes list', sortOrder: 0, createdAt: T1, ...stamp, future: 1 }],
  utilityDocumentTabs: [{ id: 'dt', title: 'Doc', body: 'b', updatedAt: T1, ...stamp, future: 1 }],
  utilityStructuredTabs: [{ id: 'st', title: 'Json', content: '{}', language: 'json', mode: 'edit', updatedAt: T1, ...stamp, future: 1 }],
  utilityErdDocuments: [{ id: 'erd', title: 'ERD', createdAt: T1, updatedAt: T1, document: erdDoc, ...stamp, future: 1 }],
  utilitySketchDocuments: [{ id: 'sk', title: 'Sketch', createdAt: T1, updatedAt: T1, sceneJson: '{"elements":[]}', ...stamp, future: 1 }],
});

/** Every archivable record of a loaded workspace. */
const records = (d: AppData): Array<Record<string, unknown>> =>
  [
    d.items,
    d.todoGroups,
    d.todoItems,
    d.notes,
    d.noteGroups,
    d.utilityDocumentTabs ?? [],
    d.utilityStructuredTabs ?? [],
    d.utilityErdDocuments ?? [],
    d.utilitySketchDocuments ?? [],
  ].flatMap((list) => list as unknown as Array<Record<string, unknown>>);

const persisted = (d: AppData): AppData => JSON.parse(JSON.stringify(compactAppDataForPersist(d)));

describe('archive fields in the model', () => {
  it('loads data written without the fields unchanged', () => {
    const d = normalizeData(rawWith({}));
    expect(records(d)).toHaveLength(9);
    for (const r of records(d)) {
      expect(r.archived).toBeUndefined();
      expect(r.archivedAt).toBeUndefined();
      expect(r.future).toBe(1);
    }
    for (const r of records(persisted(d))) {
      expect('archived' in r).toBe(false);
      expect('archivedAt' in r).toBe(false);
    }
  });

  it('keeps both fields and unknown keys through a load and a persist', () => {
    const d = normalizeData(rawWith({ archived: true, archivedAt: T2 }));
    for (const r of records(d)) {
      expect(r.archived).toBe(true);
      expect(r.archivedAt).toBe(T2);
      expect(r.future).toBe(1);
    }
    const disk = persisted(d);
    for (const r of records(disk)) {
      expect(r.archived).toBe(true);
      expect(r.archivedAt).toBe(T2);
      expect(r.future).toBe(1);
    }
    // Stable: loading what was persisted and persisting again yields the same records.
    expect(JSON.stringify(records(persisted(normalizeData(disk))))).toBe(JSON.stringify(records(disk)));
  });

  it('reads junk values defensively', () => {
    const d = normalizeData(rawWith({ archived: 'yes', archivedAt: 42 }));
    for (const r of records(d)) {
      expect(r.archived).toBeUndefined();
      expect(r.archivedAt).toBeUndefined();
    }
    const falsy = normalizeData(rawWith({ archived: false, archivedAt: 'not a date' }));
    for (const r of records(falsy)) {
      expect(r.archived).toBeUndefined();
      expect(r.archivedAt).toBeUndefined();
    }
  });
});

describe('active tab with archived tabs', () => {
  const tab = (id: string, archived?: boolean) => ({ id, title: id, body: id, updatedAt: T1, ...(archived ? { archived: true } : {}) });
  const jtab = (id: string, archived?: boolean) => ({
    id, title: id, content: '{}', language: 'json', mode: 'edit', updatedAt: T1, ...(archived ? { archived: true } : {}),
  });

  it('never selects an archived tab as active', () => {
    const d = normalizeData({
      version: 3,
      utilityDocumentTabs: [tab('a', true), tab('b')],
      activeDocumentTabId: 'a',
      utilityStructuredTabs: [jtab('a', true), jtab('b')],
      activeStructuredTabId: 'a',
    });
    expect(d.activeDocumentTabId).toBe('b');
    expect(d.activeStructuredTabId).toBe('b');
  });

  it('keeps every tab and clears the selection when all tabs are archived, without reviving legacy content', () => {
    const legacyDoc = { body: 'legacy', updatedAt: T1 };
    const d = normalizeData({
      version: 3,
      utilityDocument: legacyDoc,
      utilityDocumentLegacySeenAt: T1,
      utilityDocumentTabs: [tab('a', true), tab('b', true)],
      activeDocumentTabId: 'a',
      utilityStructuredText: { content: '{"legacy":1}', language: 'json', updatedAt: T1 },
      utilityStructuredTabs: [jtab('a', true)],
      activeStructuredTabId: 'a',
    });
    expect(d.utilityDocumentTabs?.map((t) => t.id)).toEqual(['a', 'b']);
    expect(d.activeDocumentTabId).toBeUndefined();
    expect(d.utilityStructuredTabs?.map((t) => t.id)).toEqual(['a']);
    expect(d.activeStructuredTabId).toBeUndefined();
    // Loading again changes nothing (no duplicate or migrated tab appears).
    const again = normalizeData(persisted(d));
    expect(again.utilityDocumentTabs).toHaveLength(2);
    expect(again.utilityStructuredTabs).toHaveLength(1);
  });
});
