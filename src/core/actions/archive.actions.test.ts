import { describe, expect, it } from 'vitest';
import {
  emptyData,
  type AppData,
  type Item,
  type UtilityDocumentTab,
  type UtilityErdDocument,
  type UtilitySketchDocument,
  type UtilityStructuredTab,
} from '../model';
import {
  closeDocumentTab,
  closeStructuredTab,
  moveDocumentTabToNote,
  moveStructuredTabToNote,
  removeNoteGroup,
  setActiveDocumentTab,
  setDocumentTabArchived,
  setItemArchived,
  setStructuredTabArchived,
  setUtilityErdDocumentArchived,
  setUtilitySketchDocumentArchived,
  patchNote,
  updateNoteGroup,
  updateTodoGroup,
  updateTodoItem,
} from './index';

const TS = '2026-01-01T00:00:00.000Z';
const doc = (id: string): UtilityDocumentTab => ({ id, title: id, body: `body ${id}`, updatedAt: TS });
const json = (id: string): UtilityStructuredTab => ({ id, title: id, content: '{}', language: 'json', mode: 'edit', updatedAt: TS });
const erd = (id: string): UtilityErdDocument => ({
  id, title: id, createdAt: TS, updatedAt: TS, document: { version: 1, tables: [], relations: [] } as unknown as UtilityErdDocument['document'],
});
const sketch = (id: string): UtilitySketchDocument => ({ id, title: id, createdAt: TS, updatedAt: TS, sceneJson: '{"elements":[]}' });
const item = (id: string): Item => ({ id, personId: 'p', kind: 'note', title: id, body: '', done: false, createdAt: TS, updatedAt: TS });

const data = (): AppData => ({
  ...emptyData(),
  utilityDocumentTabs: [doc('a'), doc('b'), doc('c')],
  activeDocumentTabId: 'b',
  utilityStructuredTabs: [json('a'), json('b'), json('c')],
  activeStructuredTabId: 'b',
  utilityErdDocuments: [erd('e1'), erd('e2')],
  utilitySketchDocuments: [sketch('s1'), sketch('s2')],
  items: [item('i1'), item('i2')],
});

describe('archive / restore of records without an archive flag', () => {
  const cases: Array<[string, (d: AppData, id: string, archived: boolean) => AppData, (d: AppData) => Array<{ id: string; archived?: boolean; archivedAt?: string; updatedAt: string }>, string]> = [
    ['document tab', setDocumentTabArchived, (d) => d.utilityDocumentTabs!, 'b'],
    ['structured tab', setStructuredTabArchived, (d) => d.utilityStructuredTabs!, 'b'],
    ['ERD document', setUtilityErdDocumentArchived, (d) => d.utilityErdDocuments!, 'e2'],
    ['Sketch document', setUtilitySketchDocumentArchived, (d) => d.utilitySketchDocuments!, 's1'],
    ['person item', setItemArchived, (d) => d.items, 'i2'],
  ];

  it.each(cases)('%s: archive only stamps the record and restore gives back the original', (_n, set, pick, id) => {
    const before = data();
    const archived = set(before, id, true);
    const list = pick(archived);
    const target = list.find((x) => x.id === id)!;
    expect(target.archived).toBe(true);
    expect(typeof target.archivedAt).toBe('string');
    expect(target.updatedAt).toBe(TS);
    expect(list.map((x) => x.id)).toEqual(pick(before).map((x) => x.id));
    for (const other of list.filter((x) => x.id !== id)) expect(other.archived).toBeUndefined();

    const restored = set(archived, id, false);
    expect(restored.utilityDocumentTabs).toEqual(before.utilityDocumentTabs);
    expect(restored.utilityStructuredTabs).toEqual(before.utilityStructuredTabs);
    expect(restored.utilityErdDocuments).toEqual(before.utilityErdDocuments);
    expect(restored.utilitySketchDocuments).toEqual(before.utilitySketchDocuments);
    expect(restored.items).toEqual(before.items);
    const back = pick(restored).find((x) => x.id === id)!;
    expect(JSON.stringify(back)).toBe(JSON.stringify(pick(before).find((x) => x.id === id)));
  });

  it.each(cases)('%s: unknown id or no-op changes nothing', (_n, set, _pick, id) => {
    const before = data();
    expect(set(before, 'missing', true)).toBe(before);
    expect(set(before, id, false)).toBe(before);
    const archived = set(before, id, true);
    expect(set(archived, id, true)).toBe(archived);
  });

  it('re-archiving keeps the original archive time', () => {
    const once = setItemArchived(data(), 'i1', true);
    const stamp = once.items[0]!.archivedAt;
    expect(setItemArchived(once, 'i1', true).items[0]!.archivedAt).toBe(stamp);
  });
});

describe('active tab rule', () => {
  it('moves to the next visible tab, else the previous, else clears', () => {
    let d = setDocumentTabArchived(data(), 'b', true);
    expect(d.activeDocumentTabId).toBe('c');
    d = setDocumentTabArchived(d, 'c', true);
    expect(d.activeDocumentTabId).toBe('a');
    d = setDocumentTabArchived(d, 'a', true);
    expect(d.activeDocumentTabId).toBeUndefined();
    expect(d.utilityDocumentTabs).toHaveLength(3);
  });

  it('skips archived neighbours and leaves another active tab alone', () => {
    const start = setDocumentTabArchived(data(), 'c', true);
    expect(setDocumentTabArchived(start, 'b', true).activeDocumentTabId).toBe('a');
    expect(setDocumentTabArchived(data(), 'a', true).activeDocumentTabId).toBe('b');
  });

  it('applies the same rule to structured tabs', () => {
    let d = setStructuredTabArchived(data(), 'b', true);
    expect(d.activeStructuredTabId).toBe('c');
    d = setStructuredTabArchived(setStructuredTabArchived(d, 'c', true), 'a', true);
    expect(d.activeStructuredTabId).toBeUndefined();
  });

  it('restoring into an empty selection selects the restored tab', () => {
    let d = data();
    for (const id of ['a', 'b', 'c']) d = setDocumentTabArchived(d, id, true);
    expect(setDocumentTabArchived(d, 'b', false).activeDocumentTabId).toBe('b');
  });

  it('cannot activate an archived tab', () => {
    const d = setDocumentTabArchived(data(), 'a', true);
    expect(setActiveDocumentTab(d, 'a')).toBe(d);
  });

  it('closing the last visible tab adds a fresh one and keeps archived tabs', () => {
    let d = setDocumentTabArchived(data(), 'a', true);
    d = setDocumentTabArchived(d, 'c', true);
    const closed = closeDocumentTab(d, 'b');
    expect(closed.utilityDocumentTabs!.map((t) => t.id).slice(0, 2)).toEqual(['a', 'c']);
    expect(closed.utilityDocumentTabs).toHaveLength(3);
    expect(closed.activeDocumentTabId).toBe(closed.utilityDocumentTabs![2]!.id);

    let s = setStructuredTabArchived(data(), 'a', true);
    s = setStructuredTabArchived(s, 'c', true);
    const sc = closeStructuredTab(s, 'b');
    expect(sc.utilityStructuredTabs).toHaveLength(3);
    expect(sc.activeStructuredTabId).toBe(sc.utilityStructuredTabs![2]!.id);
  });

  it('without archived tabs, close and move-to-note pick the same tab as before (next, else previous)', () => {
    const ids = ['a', 'b', 'c', 'd'];
    // The pre-archive rule: the tab at the same index after removal, clamped to the end.
    const previousRule = (id: string): string => {
      const remaining = ids.filter((x) => x !== id);
      return remaining[Math.min(ids.indexOf(id), remaining.length - 1)]!;
    };
    for (const id of ids) {
      const d: AppData = {
        ...emptyData(),
        utilityDocumentTabs: ids.map(doc),
        activeDocumentTabId: id,
        utilityStructuredTabs: ids.map(json),
        activeStructuredTabId: id,
      };
      expect(closeDocumentTab(d, id).activeDocumentTabId).toBe(previousRule(id));
      expect(closeStructuredTab(d, id).activeStructuredTabId).toBe(previousRule(id));
      expect(moveDocumentTabToNote(d, { tabId: id, noteId: 'n' }).activeDocumentTabId).toBe(previousRule(id));
      expect(
        moveStructuredTabToNote(d, { tabId: id, noteId: 'n', fields: { title: id, body: '' } }).activeStructuredTabId,
      ).toBe(previousRule(id));
    }
  });

  it('closing the active tab selects a visible neighbour, not an archived one', () => {
    const d = setDocumentTabArchived(data(), 'c', true);
    expect(closeDocumentTab(d, 'b').activeDocumentTabId).toBe('a');
  });
});

describe('archivedAt on the existing archive actions', () => {
  const base: AppData = {
    ...emptyData(),
    notes: [{ id: 'n', title: 'n', body: '', locked: false, createdAt: TS, updatedAt: TS }],
    noteGroups: [{ id: 'ng', name: 'ng', sortOrder: 0, createdAt: TS }],
    todoGroups: [{ id: 'tg', name: 'tg', sortOrder: 0, createdAt: TS }],
    todoItems: [{ id: 'td', groupId: 'tg', title: 't', status: 'todo', done: false, createdAt: TS, updatedAt: TS }],
  };

  it('stamps on archive and clears on restore for notes, lists and todos', () => {
    const archived = updateTodoItem(
      updateTodoGroup(updateNoteGroup(patchNote(base, 'n', { archived: true }), 'ng', { archived: true }), 'tg', { archived: true }),
      'td',
      { archived: true },
    );
    for (const r of [archived.notes[0]!, archived.noteGroups[0]!, archived.todoGroups[0]!, archived.todoItems[0]!]) {
      expect(r.archived).toBe(true);
      expect(typeof r.archivedAt).toBe('string');
    }
    const restored = updateTodoItem(
      updateTodoGroup(updateNoteGroup(patchNote(archived, 'n', { archived: false }), 'ng', { archived: false }), 'tg', { archived: false }),
      'td',
      { archived: false },
    );
    for (const r of [restored.notes[0]!, restored.noteGroups[0]!, restored.todoGroups[0]!, restored.todoItems[0]!]) {
      expect(r.archived).toBeUndefined();
      expect(r.archivedAt).toBeUndefined();
    }
  });

  it('keeps the archive stamp on what moves out of a deleted archived list', () => {
    const withNote: AppData = {
      ...base,
      noteGroups: [{ id: 'ng', name: 'ng', sortOrder: 0, createdAt: TS, archived: true, archivedAt: TS }],
      notes: [{ ...base.notes[0]!, groupId: 'ng' }],
    };
    const note = removeNoteGroup(withNote, 'ng').notes[0]!;
    expect(note.archived).toBe(true);
    expect(note.archivedAt).toBe(TS);
  });

  it('keeps the own archive time of a note that was archived before its list', () => {
    const OWN = '2025-06-01T00:00:00.000Z';
    const d: AppData = {
      ...base,
      noteGroups: [
        { id: 'ng', name: 'ng', sortOrder: 0, createdAt: TS, archived: true, archivedAt: TS },
        { id: 'sub', name: 'sub', sortOrder: 0, createdAt: TS, parentId: 'ng', archived: true, archivedAt: OWN },
      ],
      notes: [
        { ...base.notes[0]!, groupId: 'ng', archived: true, archivedAt: OWN },
        { ...base.notes[0]!, id: 'n2', groupId: 'ng' },
      ],
    };
    const out = removeNoteGroup(d, 'ng');
    expect(out.notes.map((n) => [n.id, n.archived, n.archivedAt])).toEqual([
      ['n', true, OWN],
      ['n2', true, TS],
    ]);
    expect(out.noteGroups.map((g) => [g.id, g.archived, g.archivedAt])).toEqual([['sub', true, OWN]]);
  });
});
