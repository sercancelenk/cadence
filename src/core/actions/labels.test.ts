import { describe, expect, it } from 'vitest';
import {
  appDataToPersistJson, cleanLabelName, emptyData, findLabelByName, hasEveryLabel, LABEL_COLORS, LABEL_NAME_MAX, labelNameKey, labelsById, labelsOf,
  nextLabelColor, normalizeData, sortedLabels, type AppData, type Label, type Note, type TodoItem,
} from '../model';
import { patchNote, replaceNote, updateTodoItem } from './index';
import { addLabel, changeLabels, removeLabel, restoreLabel, updateLabel } from './labels';

const AT = '2026-12-20T09:00:00.000Z';
const label = (id: string, name: string): Label => ({ id, name, color: 'blue', createdAt: AT, updatedAt: AT });
const note = (id: string, over: Partial<Note> = {}): Note => ({ id, title: id, body: 'x', locked: false, createdAt: AT, updatedAt: AT, ...over });
const task = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({ id, groupId: 'g', title: id, status: 'todo', done: false, createdAt: AT, updatedAt: AT, ...over });
const base = (): AppData => ({
  ...emptyData(),
  labels: [label('a', 'Baskı'), label('b', 'Fikir'), label('c', 'Ada')],
  notes: [note('n1', { labelIds: ['a', 'b'] }), note('n2'), note('old', { archived: true, labelIds: ['b', 'a'] }), note('locked', { locked: true, body: '', cipher: { ivB64: 'i', cipherB64: 'c' }, labelIds: ['a'] })],
  todoItems: [task('t1', { labelIds: ['a'] }), task('t2', { parentId: 't1', labelIds: ['c', 'a', 'b'] }), task('t3', { archived: true })],
});
const reload = (d: AppData) => normalizeData(JSON.parse(appDataToPersistJson(d)));

describe('label names', () => {
  it('are one trimmed line without unseen characters, at most the limit', () => {
    expect(cleanLabelName('  Yeni \n iş\u200b ')).toBe('Yeni iş');
    expect(cleanLabelName('\u200b \t')).toBe('');
    expect(cleanLabelName('\u2800\u2800')).toBe('');
    expect(cleanLabelName('I\u0307s\u0327')).toBe('İş');
    expect(cleanLabelName('❤️ 👩‍💻')).toBe('❤️ 👩‍💻');
    expect([...cleanLabelName('x'.repeat(99))]).toHaveLength(LABEL_NAME_MAX);
    expect(cleanLabelName('👩‍💻'.repeat(30))).not.toMatch(/[\ud800-\udbff]$/);
  });
  it('are the same whatever the case and the Turkish i', () => {
    for (const same of ['İSTANBUL', 'istanbul', 'ISTANBUL', 'Istanbul', 'ıstanbul']) expect(labelNameKey(same)).toBe('istanbul');
    expect(labelNameKey('ÇAĞRI')).toBe(labelNameKey('çağrı'));
    expect(labelNameKey('Sari')).not.toBe(labelNameKey('Sarı ş'));
  });
  it('sort for the user, and a record names only labels that exist, in its own order', () => {
    const d = base();
    expect(sortedLabels(d.labels).map((l) => l.name)).toEqual(['Ada', 'Baskı', 'Fikir']);
    expect(labelsOf({ labelIds: ['b', 'gone', 'a'] }, labelsById(d.labels)).map((l) => l.id)).toEqual(['b', 'a']);
    expect(hasEveryLabel({ labelIds: ['a', 'b'] }, ['a', 'b'])).toBe(true);
    expect(hasEveryLabel({ labelIds: ['a'] }, ['a', 'b'])).toBe(false);
    expect(hasEveryLabel({}, [])).toBe(true);
  });
});

describe('making and changing labels', () => {
  it('adds one with the least used colour, never a second of the same name', () => {
    let d = emptyData();
    LABEL_COLORS.forEach((_c, i) => { d = addLabel(d, { id: `l${i}`, name: `L${i}` }); });
    // Grey is only ever chosen by hand.
    expect(d.labels!.map((l) => l.color)).toEqual([...LABEL_COLORS.filter((c) => c !== 'slate'), LABEL_COLORS[0]]);
    expect(nextLabelColor(d.labels)).toBe(LABEL_COLORS[1]);
    for (const input of [{ id: 'x', name: 'l0' }, { id: 'x', name: '  ' }, { id: 'l1', name: 'Other' }, { id: '', name: 'Other' }]) expect(addLabel(d, input)).toBe(d);
  });
  it('renames and recolours; a taken name is refused, another case of its own name is not', () => {
    const d = base();
    expect(updateLabel(d, 'a', { name: 'fikir' })).toBe(d);
    expect(updateLabel(d, 'a', { name: ' ' })).toBe(d);
    expect(updateLabel(d, 'a', { name: 'Baskı', color: 'blue' })).toBe(d);
    expect(updateLabel(d, 'nope', { name: 'x' })).toBe(d);
    expect(updateLabel(d, 'a', { name: 'BASKI' }).labels![0]).toMatchObject({ id: 'a', name: 'BASKI', color: 'blue' });
    const next = updateLabel(d, 'a', { color: 'pink' });
    expect(next.labels![0]).toMatchObject({ name: 'Baskı', color: 'pink' });
    expect(next.notes).toBe(d.notes);
  });
  it('changes many records at once and touches nothing else, not even their dates', () => {
    const d = base();
    const next = changeLabels(d, { noteIds: ['n1', 'n2', 'locked'], todoIds: ['t2'] }, { add: ['c', 'gone'], remove: ['a'] });
    expect(next.notes.map((n) => n.labelIds)).toEqual([['b', 'c'], ['c'], ['b', 'a'], ['c']]);
    expect(next.todoItems.map((t) => t.labelIds)).toEqual([['a'], ['c', 'b'], undefined]);
    const rest = (x: AppData) => [...x.notes, ...x.todoItems].map((r) => ({ ...r, labelIds: 0 }));
    expect(rest(next)).toEqual(rest(d));
    expect(next.notes[2]).toBe(d.notes[2]);
    expect(changeLabels(d, { noteIds: ['n1'] }, { add: ['a'] })).toBe(d);
    expect(changeLabels(d, {}, { remove: ['a'] })).toBe(d);
  });
});

describe('deleting a label', () => {
  it('takes it off everything, archived and locked too, and deletes no note or task; Undo puts all of it back', () => {
    const d = base();
    const { data, removed } = removeLabel(d, 'a');
    expect(JSON.stringify(data)).not.toContain('"a"');
    expect(data.notes.map((n) => n.id)).toEqual(d.notes.map((n) => n.id));
    expect(data.todoItems.map((t) => t.id)).toEqual(d.todoItems.map((t) => t.id));
    expect(JSON.parse(JSON.stringify(restoreLabel(data, removed!)))).toEqual(JSON.parse(JSON.stringify(d)));
    expect(removeLabel(d, 'nope')).toEqual({ data: d, removed: null });
  });
  it('Undo after other changes keeps those, skips deleted records and joins a new label of the same name', () => {
    const { data, removed } = removeLabel(base(), 'a');
    let d = addLabel({ ...data, notes: data.notes.filter((n) => n.id !== 'old') }, { id: 'new', name: 'baskı' });
    d = changeLabels(d, { noteIds: ['n2'], todoIds: ['t1'] }, { add: ['new', 'c'] });
    const back = restoreLabel(d, removed!);
    expect(back.labels!.filter((l) => labelNameKey(l.name) === 'baski').map((l) => l.id)).toEqual(['new']);
    expect(back.notes.map((n) => n.labelIds)).toEqual([['new', 'b'], ['new', 'c'], ['new']]);
    expect(back.todoItems[0]!.labelIds).toEqual(['new', 'c']);
  });
});

describe('labels on disk', () => {
  it('come back as they were, with fields of newer builds; a workspace without labels stores nothing of them', () => {
    const d = base();
    (d.labels![0] as Record<string, unknown> & Label).icon = 'star';
    expect(reload(d).labels).toEqual(d.labels);
    expect(reload(d).notes.map((n) => n.labelIds)).toEqual(d.notes.map((n) => n.labelIds));
    expect(reload(d).todoItems.map((t) => t.labelIds)).toEqual(d.todoItems.map((t) => t.labelIds));
    const plain = normalizeData({ ...emptyData(), notes: [note('n')], todoItems: [task('t')] });
    expect(appDataToPersistJson(plain)).not.toMatch(/label/i);
    expect(appDataToPersistJson({ ...plain, labels: [] })).not.toMatch(/"labels"/);
  });
  it('damaged values never break loading, and an id without its label is kept', () => {
    const raw = {
      ...base(),
      labels: [null, 5, { name: 'no id' }, { id: '', name: 'x' }, { id: 'ok' }, label('a', 'Baskı')],
      notes: [note('n1', { labelIds: ['a', 'a', 5, '', null, 'later'] as never }), note('n2', { labelIds: 'a' as never }), note('n3', { labelIds: [] })],
    };
    const d = normalizeData(raw);
    expect(d.labels!.map((l) => [l.id, l.name, l.color])).toEqual([['ok', 'Label', 'slate'], ['a', 'Baskı', 'blue']]);
    expect(d.notes.map((n) => n.labelIds)).toEqual([['a', 'later'], undefined, undefined]);
    expect(normalizeData({ ...base(), labels: 'x' }).labels).toBeUndefined();
    expect(reload(d).notes[0]!.labelIds).toEqual(['a', 'later']);
  });
  it('other edits of a note or task leave its labels', () => {
    const d = base();
    expect(patchNote(d, 'n1', { title: 'T' }).notes[0]!.labelIds).toEqual(['a', 'b']);
    // A restored version, or a note locked meanwhile, is an older copy: the labels of now stay.
    expect(replaceNote(d, note('n1', { body: 'older' })).notes[0]).toMatchObject({ body: 'older', labelIds: ['a', 'b'] });
    expect(replaceNote(d, note('n2', { labelIds: ['a'] })).notes[1]!.labelIds).toBeUndefined();
    expect(updateTodoItem(d, 't1', { title: 'T', status: 'done', archived: true, groupId: 'g' }).todoItems[0]!.labelIds).toEqual(['a']);
    expect(findLabelByName(d.labels, 'BASKI')!.id).toBe('a');
  });
});
