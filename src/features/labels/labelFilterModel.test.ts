import { describe, expect, it } from 'vitest';
import {
  dropLabel,
  excludeLabel,
  includeLabel,
  keepKnownLabels,
  labelFilterOn,
  labelsForNewRecord,
  NO_LABEL_FILTER,
  passesLabelFilter,
  withMatch,
  type LabelFilterValue,
} from './labelFilterModel';
import { noNoteMatches } from '../notes/NotesSidebar';

const f = (over: Partial<LabelFilterValue>): LabelFilterValue => ({ ...NO_LABEL_FILTER, ...over });
const rec = (...labelIds: string[]) => ({ labelIds });

describe('the label filter', () => {
  it('lets everything through until it is set, as before', () => {
    expect(labelFilterOn(NO_LABEL_FILTER)).toBe(false);
    expect(passesLabelFilter({}, NO_LABEL_FILTER)).toBe(true);
    expect(passesLabelFilter(rec('a'), NO_LABEL_FILTER)).toBe(true);
  });

  it('"all" wants every label, "any" one of them', () => {
    expect(passesLabelFilter(rec('a'), f({ include: ['a', 'b'] }))).toBe(false);
    expect(passesLabelFilter(rec('a', 'b'), f({ include: ['a', 'b'] }))).toBe(true);
    expect(passesLabelFilter(rec('a'), f({ include: ['a', 'b'], match: 'any' }))).toBe(true);
    expect(passesLabelFilter({}, f({ include: ['a', 'b'], match: 'any' }))).toBe(false);
  });

  it('an excluded label hides what has it, also together with included ones', () => {
    expect(passesLabelFilter(rec('x'), f({ exclude: ['x'] }))).toBe(false);
    expect(passesLabelFilter({}, f({ exclude: ['x'] }))).toBe(true);
    expect(passesLabelFilter(rec('a', 'x'), f({ include: ['a'], exclude: ['x'] }))).toBe(false);
    expect(passesLabelFilter(rec('a'), f({ include: ['a'], exclude: ['x'] }))).toBe(true);
  });

  it('a label is included, excluded or neither, never both', () => {
    let v = includeLabel(NO_LABEL_FILTER, 'a', true);
    expect(v).toEqual(f({ include: ['a'] }));
    v = excludeLabel(v, 'a', true);
    expect(v).toEqual(f({ exclude: ['a'] }));
    v = includeLabel(v, 'a', true);
    expect(v).toEqual(f({ include: ['a'] }));
    expect(includeLabel(v, 'a', false)).toBe(NO_LABEL_FILTER);
    expect(excludeLabel(f({ exclude: ['a'] }), 'a', false)).toBe(NO_LABEL_FILTER);
  });

  it('keeps "any" while labels are picked; an emptied filter starts as "all" again', () => {
    const any = withMatch(f({ include: ['a', 'b'] }), 'any');
    expect(dropLabel(any, 'b')).toEqual(f({ include: ['a'], match: 'any' }));
    expect(dropLabel(dropLabel(any, 'b'), 'a')).toBe(NO_LABEL_FILTER);
  });

  it('a deleted label stops filtering, included or excluded', () => {
    const v = f({ include: ['a', 'gone'], exclude: ['gone2'] });
    expect(keepKnownLabels(v, (id) => id === 'a')).toEqual(f({ include: ['a'] }));
    expect(keepKnownLabels(f({ exclude: ['gone'] }), () => false)).toBe(NO_LABEL_FILTER);
    const same = f({ include: ['a'] });
    expect(keepKnownLabels(same, () => true)).toBe(same);
  });

  it('a new record gets the labels only when the filter has one answer, and never an excluded one', () => {
    expect(labelsForNewRecord(f({ include: ['a', 'b'] }))).toEqual(['a', 'b']);
    expect(labelsForNewRecord(f({ include: ['a'], match: 'any' }))).toEqual(['a']);
    expect(labelsForNewRecord(f({ include: ['a', 'b'], match: 'any' }))).toBeNull();
    expect(labelsForNewRecord(f({ include: ['a'], exclude: ['x'] }))).toEqual(['a']);
    expect(labelsForNewRecord(f({ exclude: ['x'] }))).toEqual([]);
  });
});

describe('why the notes list is empty', () => {
  it('is said right for every way the filter is set', () => {
    expect(noNoteMatches(f({ include: ['a'] }))).toBe('No note has this label.');
    expect(noNoteMatches(f({ include: ['a'], match: 'any' }))).toBe('No note has this label.');
    expect(noNoteMatches(f({ include: ['a', 'b'] }))).toBe('No note has all these labels.');
    expect(noNoteMatches(f({ include: ['a', 'b'], match: 'any' }))).toBe('No note has any of these labels.');
    expect(noNoteMatches(f({ exclude: ['x'] }))).toBe('No note matches this label filter.');
    expect(noNoteMatches(f({ include: ['a'], exclude: ['x'] }))).toBe('No note matches this label filter.');
  });
});
