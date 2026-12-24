import { describe, expect, it } from 'vitest';
import type { Note, NoteGroup } from '../../model';
import {
  buildGroupForest,
  groupsInSidebarOrder,
  describeGroupDeletion,
  flattenForestNoteIds,
  movableGroups,
  moveTargets,
  noteDestinations,
  type GroupNode,
} from './noteGroupForest';

const TS = '2026-01-01T00:00:00.000Z';
const g = (id: string, over: Partial<NoteGroup> = {}): NoteGroup => ({
  id,
  name: id,
  sortOrder: 0,
  createdAt: TS,
  ...over,
});
const n = (id: string, over: Partial<Note> = {}): Note => ({
  id,
  title: id,
  body: '',
  locked: false,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});
const ids = (nodes: GroupNode[]) => nodes.map((x) => x.group.id);
const find = (nodes: GroupNode[], id: string): GroupNode | undefined => {
  for (const node of nodes) {
    if (node.group.id === id) return node;
    const hit = find(node.children, id);
    if (hit) return hit;
  }
  return undefined;
};
const allIds = (nodes: GroupNode[]): string[] => nodes.flatMap((x) => [x.group.id, ...allIds(x.children)]);

describe('buildGroupForest (active view)', () => {
  const groups = [
    g('work', { sortOrder: 2 }),
    g('home', { sortOrder: 1 }),
    g('proj', { sortOrder: 0, parentId: 'work' }),
    g('old', { archived: true }),
    g('old-sub', { parentId: 'old' }),
  ];
  const notes = [
    n('a', { groupId: 'work' }),
    n('b', { groupId: 'proj' }),
    n('c', { groupId: 'proj' }),
    n('d'),
  ];

  it('nests lists, sorts siblings by sortOrder and hides archived lists with their sub-lists', () => {
    const { roots, ungrouped } = buildGroupForest({ groups, notes });
    expect(ids(roots)).toEqual(['home', 'work']);
    expect(ids(find(roots, 'work')!.children)).toEqual(['proj']);
    expect(allIds(roots)).not.toContain('old');
    expect(allIds(roots)).not.toContain('old-sub');
    expect(ungrouped.map((x) => x.id)).toEqual(['d']);
  });

  it('counts notes across the whole subtree but lists only direct notes per list', () => {
    const { roots } = buildGroupForest({ groups, notes });
    const work = find(roots, 'work')!;
    expect(work.notes.map((x) => x.id)).toEqual(['a']);
    expect(work.noteCount).toBe(3);
    expect(find(roots, 'proj')!.noteCount).toBe(2);
  });

  it('offers sub-list creation', () => {
    const { roots } = buildGroupForest({ groups, notes });
    const work = find(roots, 'work')!;
    expect(work.canAddSubList).toBe(true);
  });

  it('stops offering sub-lists at the maximum depth', () => {
    const chain = [g('l1'), g('l2', { parentId: 'l1' }), g('l3', { parentId: 'l2' }), g('l4', { parentId: 'l3' }), g('l5', { parentId: 'l4' })];
    const { roots } = buildGroupForest({ groups: chain, notes: [] });
    expect(find(roots, 'l4')!.canAddSubList).toBe(true);
    expect(find(roots, 'l5')!.canAddSubList).toBe(false);
  });
});

describe('buildGroupForest hides what the Archive page owns', () => {
  it('draws no archived list, no note archived on its own and no note of an archived ancestor', () => {
    const groups = [g('p', { archived: true }), g('c', { parentId: 'p' }), g('live')];
    const notes = [
      n('inArchivedChild', { groupId: 'c' }),
      n('inLive', { groupId: 'live' }),
      n('loose'),
    ];
    const visibleNotes = notes.filter((x) => x.id !== 'inArchivedChild');
    const { roots, ungrouped } = buildGroupForest({ groups, notes: visibleNotes });
    expect(allIds(roots)).toEqual(['live']);
    expect(roots[0]!.notes.map((x) => x.id)).toEqual(['inLive']);
    expect(ungrouped.map((x) => x.id)).toEqual(['loose']);
  });

  it('leaves an earlier-archived child out after its parent is restored', () => {
    const groups = [g('p'), g('c', { parentId: 'p', archived: true })];
    const { roots } = buildGroupForest({ groups, notes: [] });
    expect(allIds(roots)).toEqual(['p']);
  });
});

describe('buildGroupForest never loses a list', () => {
  it('renders every list of a cyclic or dangling tree exactly once', () => {
    const groups = [
      g('a', { parentId: 'b' }),
      g('b', { parentId: 'a' }),
      g('c', { parentId: 'gone' }),
      g('d', { parentId: 'd' }),
    ];
    const { roots } = buildGroupForest({ groups, notes: [] });
    expect(allIds(roots).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('flattenForestNoteIds', () => {
  it('follows display order: sub-lists, then own notes, then ungrouped', () => {
    const groups = [g('p'), g('c', { parentId: 'p' })];
    const notes = [n('np', { groupId: 'p' }), n('nc', { groupId: 'c' }), n('free')];
    expect(flattenForestNoteIds(buildGroupForest({ groups, notes }))).toEqual([
      'nc',
      'np',
      'free',
    ]);
  });
});

describe('describeGroupDeletion', () => {
  const groups = [g('top'), g('mid', { parentId: 'top' }), g('sub', { parentId: 'mid' })];
  const notes = [n('1', { groupId: 'mid' }), n('2', { groupId: 'mid' }), n('3', { groupId: 'sub' })];

  it('counts direct notes and direct sub-lists and names the destination', () => {
    const d = describeGroupDeletion(groups, notes, 'mid');
    expect(d).toMatchObject({ noteCount: 2, subListCount: 1, destinationName: 'top' });
    expect(d.message).toBe('2 notes and 1 sub-list will move to “top”. Nothing else is deleted.');
  });

  it('moves a root list contents to the top level / ungrouped', () => {
    const d = describeGroupDeletion(groups, notes, 'top');
    expect(d.destinationName).toBeUndefined();
    expect(d.message).toBe('1 sub-list will move to the top level. Nothing else is deleted.');
  });

  it('says so when the list is empty', () => {
    expect(describeGroupDeletion([g('x')], [], 'x').message).toBe('This list is empty.');
  });
});

describe('moveTargets', () => {
  const groups = [g('a'), g('b', { parentId: 'a' }), g('c', { parentId: 'b' }), g('d')];

  it('excludes the list, its sub-lists and its current parent', () => {
    const labels = moveTargets(groups, 'b').map((t) => t.id);
    expect(labels).toContain('d');
    expect(labels).not.toContain('b');
    expect(labels).not.toContain('c');
    expect(labels).not.toContain('a');
  });

  it('offers the top level only when the list is nested', () => {
    expect(moveTargets(groups, 'b').some((t) => t.id === undefined)).toBe(true);
    expect(moveTargets(groups, 'd').some((t) => t.id === undefined)).toBe(false);
  });

  it('drops destinations that would push the subtree past the depth limit', () => {
    const deep = [g('l1'), g('l2', { parentId: 'l1' }), g('l3', { parentId: 'l2' }), g('l4', { parentId: 'l3' }), g('x'), g('y', { parentId: 'x' })];
    const targets = moveTargets(deep, 'x').map((t) => t.id);
    expect(targets).not.toContain('l4');
    expect(targets).toContain('l3');
  });
});

describe('archived lists are not move destinations', () => {
  const groups = [
    g('live'),
    g('old', { archived: true }),
    g('old-sub', { parentId: 'old' }),
    g('mover'),
  ];

  it('movableGroups drops archived lists and lists inside them', () => {
    expect(movableGroups(groups).map((x) => x.id)).toEqual(['live', 'mover']);
  });

  it('moveTargets never offers an archived list or one inside it', () => {
    const targets = moveTargets(groups, 'mover').map((t) => t.id);
    expect(targets).toContain('live');
    expect(targets).not.toContain('old');
    expect(targets).not.toContain('old-sub');
  });
});

describe('describeGroupDeletion for an archived list', () => {
  it('says the moved content stays archived', () => {
    const groups = [g('top'), g('arch', { parentId: 'top', archived: true })];
    const d = describeGroupDeletion(groups, [n('a', { groupId: 'arch' })], 'arch');
    expect(d.message).toContain('stay archived');
    expect(d.message).toContain('Nothing else is deleted');
  });

  it('does not mention archiving for an active list', () => {
    const groups = [g('top'), g('mid', { parentId: 'top' })];
    const d = describeGroupDeletion(groups, [n('a', { groupId: 'mid' })], 'mid');
    expect(d.message).not.toContain('archived');
  });

  it('keeps the empty-list wording', () => {
    const d = describeGroupDeletion([g('arch', { archived: true })], [], 'arch');
    expect(d.message).toBe('This list is empty.');
  });
});

describe('noteDestinations', () => {
  it('puts the top level first, then every list with its path', () => {
    const groups = [
      g('work', { name: 'Work' }),
      g('proj', { name: 'Projects', parentId: 'work' }),
      g('home', { name: 'Home' }),
    ];
    expect(noteDestinations(groups)).toEqual([
      { id: undefined, label: 'No list (top level)' },
      { id: 'home', label: 'Home' },
      { id: 'work', label: 'Work' },
      { id: 'proj', label: 'Work / Projects' },
    ]);
  });

  it('leaves out archived lists and the lists inside them', () => {
    const groups = [
      g('live', { name: 'Live' }),
      g('old', { name: 'Old', archived: true }),
      g('inside', { name: 'Inside', parentId: 'old' }),
    ];
    expect(noteDestinations(groups).map((d) => d.id)).toEqual([undefined, 'live']);
  });

  it('offers only the top level when there are no lists', () => {
    expect(noteDestinations([])).toEqual([{ id: undefined, label: 'No list (top level)' }]);
  });
});


describe('groupsInSidebarOrder', () => {
  it('lists each list followed by its sub-lists, by their own order', () => {
    const groups = [
      g('sub2', { parentId: 'top1', sortOrder: 1 }),
      g('top2', { sortOrder: 1 }),
      g('sub1', { parentId: 'top1', sortOrder: 0 }),
      g('top1', { sortOrder: 0 }),
    ];
    expect(groupsInSidebarOrder(groups).map((x) => x.id)).toEqual(['top1', 'sub1', 'sub2', 'top2']);
  });
});
