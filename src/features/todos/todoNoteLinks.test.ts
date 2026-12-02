import { describe, expect, it } from 'vitest';
import type { NoteTodoLink } from '../../model';
import { indexLinksByTodo, linksForTodo } from '../../lib/noteTodoLinks';
import { availableNoteOptions, linkedNotePills, noteLinkOptions } from './todoNoteLinks';

const link = (noteId: string, todoId: string): NoteTodoLink =>
  ({ noteId, todoId, createdAt: '2026-01-01T00:00:00.000Z' }) as NoteTodoLink;

describe('indexLinksByTodo', () => {
  it('gives the same links per todo as the linear scan, in order', () => {
    const links = [link('n1', 't1'), link('n2', 't2'), link('n3', 't1'), link('n1', 't3')];
    const index = indexLinksByTodo(links);
    for (const todoId of ['t1', 't2', 't3', 'missing']) {
      expect(index.get(todoId) ?? []).toEqual(linksForTodo(links, todoId));
    }
  });
  it('tolerates undefined links', () => {
    expect(indexLinksByTodo(undefined).size).toBe(0);
  });
});

describe('todo note link helpers', () => {
  const titles = new Map([
    ['n1', 'Beta'],
    ['n2', '  '],
    ['n3', 'Alpha'],
  ]);
  it('sorts options and labels untitled notes', () => {
    expect(noteLinkOptions(titles).map((o) => o.label)).toEqual(['Alpha', 'Beta', 'Untitled note']);
  });
  it('removes already linked notes only', () => {
    const all = noteLinkOptions(titles);
    expect(availableNoteOptions(all, [link('n3', 't1')]).map((o) => o.id)).toEqual(['n1', 'n2']);
    expect(availableNoteOptions(all, undefined)).toHaveLength(3);
  });
  it('keeps links to deleted notes as orphan pills', () => {
    const pills = linkedNotePills([link('n1', 't1'), link('gone', 't1')], titles);
    expect(pills).toEqual([
      { id: 'n1', label: 'Beta', orphan: false },
      { id: 'gone', label: 'Deleted note', orphan: true },
    ]);
  });
});
