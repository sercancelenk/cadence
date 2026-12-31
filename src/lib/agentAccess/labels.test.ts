import { describe, expect, it } from 'vitest';
import { addLabel, changeLabels, updateLabel } from '../../core/actions/labels';
import { emptyData, LABEL_NAME_MAX, type AppData, type Label, type Note, type NoteGroup, type TodoGroup, type TodoItem } from '../../core/model';
import { agentNoteBody, agentTaskBody } from './noteBody';
import type { AgentGrants } from './scope';
import { answerAgent, previewForAgent, type AgentRequest } from './view';
import { AGENT_LABELS_CHANGE_MAX, agentSteps, parseAgentUndo, undoForAgent, writeForAgent, type AgentWriteRequest } from './write';

const AT = '2026-12-20T09:00:00.000Z';
const NOW = new Date();
const SECRET = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const label = (id: string, name: string, color = 'blue'): Label => ({ id, name, color, createdAt: AT, updatedAt: AT });
const note = (id: string, groupId: string | undefined, labelIds?: string[], extra: Partial<Note> = {}): Note => ({
  id, title: `Note ${id}`, body: 'text', bodyFormat: 'markdown', locked: false, groupId, createdAt: AT, updatedAt: AT, ...(labelIds ? { labelIds } : {}), ...extra,
});
const task = (id: string, groupId: string, labelIds?: string[], extra: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId, title: `Task ${id}`, status: 'todo', done: false, createdAt: AT, updatedAt: AT, sortOrder: 0, ...(labelIds ? { labelIds } : {}), ...extra,
});
/** Every closed way a record can carry a label has one of its own. */
const CLOSED = ['locked', 'archived', 'hiddenOne', 'closedList', 'loose', 'unused'];
const base = (over: Partial<AppData> = {}): AppData => ({
  ...emptyData(),
  labels: [label('press', 'Baskı'), label('idea', 'Fikir'), label('leak', SECRET), ...CLOSED.map((id) => label(id, `Zebra ${id}`))],
  noteGroups: ['open', 'readOnly', 'closed'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT }) as NoteGroup),
  notes: [
    note('n', 'open', ['press', 'idea']),
    note('bare', 'open'),
    note('ro', 'readOnly', ['idea']),
    note('lockedNote', 'open', ['locked', 'press'], { locked: true }),
    note('archivedNote', 'open', ['archived'], { archived: true }),
    note('hiddenNote', 'open', ['hiddenOne']),
    note('inClosed', 'closed', ['closedList']),
    note('looseNote', undefined, ['loose']),
  ],
  todoGroups: ['work', 'readTasks', 'home'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT }) as unknown as TodoGroup),
  todoItems: [task('t', 'work', ['press']), task('done', 'work', ['press'], { status: 'done', done: true }), task('r', 'readTasks', ['leak']), task('h', 'home', ['closedList', 'press'])],
  ...over,
});
const grants: AgentGrants = {
  noteLists: ['open', 'readOnly'], unlistedNotes: false, taskLists: ['work', 'readTasks'], hiddenNotes: ['hiddenNote'], hiddenTasks: [],
  write: { noteLists: ['open'], unlistedNotes: false, taskLists: ['work'] },
};
const ask = (d: AppData, r: AgentRequest) => answerAgent(d, grants, r, NOW);
const write = (d: AppData, r: AgentWriteRequest, g = grants) =>
  writeForAgent(d, g, r, { now: NOW, newId: crypto.randomUUID(), noteBody: agentNoteBody, taskBody: agentTaskBody });
const set = (d: AppData, id: string, change: { add?: string[]; remove?: string[] }, g = grants) => write(d, { tool: 'set_labels', id, ...change }, g);
const ok = (o: ReturnType<typeof write>) => {
  if (!o.ok) throw new Error(o.error);
  return o;
};
const namesOn = (d: AppData, id: string) => {
  const r = d.notes.find((n) => n.id === id) ?? d.todoItems.find((t) => t.id === id)!;
  return (r.labelIds ?? []).map((l) => d.labels!.find((x) => x.id === l)?.name);
};
const without = (d: AppData) => JSON.stringify({ ...d, labels: null, notes: d.notes.map((n) => ({ ...n, labelIds: null })), todoItems: d.todoItems.map((t) => ({ ...t, labelIds: null })) });

describe('labels an agent reads', () => {
  it('names only labels on records it may see, and counts only those records', () => {
    const { result, hidden } = ask(base(), { tool: 'labels' });
    expect(result).toEqual({
      labels: [
        { name: expect.stringMatching(/^⟦hidden:[a-z-]+#1⟧$/), notes: 0, tasks: 1 },
        { name: 'Baskı', notes: 1, tasks: 2 },
        { name: 'Fikir', notes: 2, tasks: 0 },
      ],
      more: false,
    });
    expect(hidden).toBe(1);
  });

  it('shows no closed label and no secret in any answer', () => {
    const d = base();
    const answers: AgentRequest[] = [
      { tool: 'labels' }, { tool: 'lists' }, { tool: 'search' }, { tool: 'search', query: 'zebra' }, { tool: 'search', label: 'Baskı' },
      { tool: 'tasks', status: 'all' }, { tool: 'today' }, { tool: 'planning' },
      ...['n', 'bare', 'ro', 't', 'r', 'lockedNote', 'h', 'hiddenNote'].map((id): AgentRequest => ({ tool: 'read', id })),
    ];
    const said = JSON.stringify(answers.map((r) => ask(d, r).result));
    expect(said).not.toMatch(/zebra/i);
    expect(said).not.toContain(SECRET);
    expect(JSON.stringify(previewForAgent(d, grants, { taskList: 'readTasks' }))).not.toContain(SECRET);
  });

  it('gives a record its labels, and leaves the field out where there are none', () => {
    expect(ask(base(), { tool: 'read', id: 'n' }).result.labels).toEqual(['Baskı', 'Fikir']);
    expect(ask(base(), { tool: 'read', id: 'bare' }).result).not.toHaveProperty('labels');
    expect(ask(base(), { tool: 'tasks' }).result.tasks).toEqual([expect.objectContaining({ id: 't', labels: ['Baskı'] }), expect.objectContaining({ id: 'r' })]);
  });

  it('finds by label: notes and tasks together, whatever the case or the Turkish i', () => {
    const ids = (r: AgentRequest) => (ask(base(), r).result.results as { id: string }[]).map((h) => h.id).sort();
    expect(ids({ tool: 'search', label: 'BASKI' })).toEqual(['done', 'n', 't']);
    expect(ids({ tool: 'search', label: 'baskı', listId: 'work' })).toEqual(['done', 't']);
    expect(ids({ tool: 'search', label: 'Baskı', query: 'note' })).toEqual(['n']);
    expect(ids({ tool: 'search', query: 'fikir' })).toEqual(['n', 'ro']);
    expect((ask(base(), { tool: 'tasks', label: 'baski' }).result.tasks as { id: string }[]).map((t) => t.id)).toEqual(['t']);
  });

  it('answers a label that is only on closed records like one that does not exist, and never matches a hidden name', () => {
    for (const tool of ['search', 'tasks'] as const) {
      for (const name of [...CLOSED.map((id) => `Zebra ${id}`), 'no such label', SECRET, '']) expect(ask(base(), { tool, label: name }).result).toEqual({ error: 'not_found' });
      expect(ask(base(), { tool, label: 5 as never }).result).toEqual({ error: 'bad_request' });
      expect(ask(base(), { tool, label: 'x'.repeat(300) }).result).toEqual({ error: 'bad_request' });
    }
  });

  it('says nothing about labels in a workspace that has none', () => {
    const d = base({ labels: undefined });
    expect(ask(d, { tool: 'labels' }).result).toEqual({ labels: [], more: false });
    expect(ask(d, { tool: 'read', id: 'n' }).result).not.toHaveProperty('labels');
  });
});

describe('labels an agent changes', () => {
  it('puts labels on and takes them off one note or task, and changes nothing else there', () => {
    const d = base();
    const onNote = ok(set(d, 'n', { add: ['Yeni iş'], remove: ['fikir'] }));
    expect(namesOn(onNote.data, 'n')).toEqual(['Baskı', 'Yeni iş']);
    expect(onNote.answer.result).toEqual({ note: { id: 'n', listId: 'open', labels: ['Baskı', 'Yeni iş'] } });
    expect(without(onNote.data)).toBe(without(d));
    const onTask = ok(set(d, 't', { add: ['fikir'] }));
    expect(namesOn(onTask.data, 't')).toEqual(['Baskı', 'Fikir']);
    expect(onTask.answer.result.task).toMatchObject({ id: 't', labels: ['Baskı', 'Fikir'], updatedAt: AT });
    expect(onTask.data.labels).toBe(d.labels);
    expect(ok(set(d, 'n', { remove: ['Baskı', 'Fikir'] })).answer.result.note).toMatchObject({ labels: [] });
  });

  it('says "unchanged" and saves nothing when there is nothing to do', () => {
    const d = base();
    for (const change of [{ add: ['baskı'] }, { remove: ['no such label'] }, { add: ['Baskı'], remove: ['x'] }]) {
      const o = ok(set(d, 'n', change));
      expect([o.data === d, o.undo, o.answer.result.unchanged]).toEqual([true, null, true]);
    }
  });

  it('only in lists it may write to; what it cannot see is not found', () => {
    const d = base();
    const error = (id: string, g = grants) => {
      const o = set(d, id, { add: ['x'] }, g);
      return o.ok ? 'ok' : o.error;
    };
    expect(['ro', 'r'].map((id) => error(id))).toEqual(['read_only', 'read_only']);
    expect(['lockedNote', 'archivedNote', 'hiddenNote', 'inClosed', 'looseNote', 'h', 'nope'].map((id) => error(id))).toEqual(Array(7).fill('not_found'));
    expect(error('n', { ...grants, write: undefined })).toBe('read_only');
    const loose = { ...grants, unlistedNotes: true };
    expect(error('looseNote', loose)).toBe('read_only');
    expect(error('looseNote', { ...loose, write: { ...grants.write!, unlistedNotes: true } })).toBe('ok');
  });

  it('answers the same for a new name and for the name of a closed label', () => {
    const said = (name: string) => JSON.stringify(ok(set(base(), 't', { add: [name] })).answer).replaceAll(name, 'NAME');
    expect(said('Zebra closedList')).toBe(said('Really new'));
    expect(ok(set(base(), 't', { add: ['Zebra closedList'] })).data.labels).toHaveLength(base().labels!.length);
  });

  it('never matches a label whose name is hidden, so guessing finds out nothing', () => {
    const d = base({ labels: [label('pin', 'Api key: 0042')], todoItems: [task('t', 'work', ['pin']), task('u', 'work')], notes: [] });
    for (const id of ['t', 'u']) {
      const said = (guess: string) => {
        const o = set(d, id, { add: [guess] });
        return JSON.stringify(o.ok ? o.answer : o.error).replaceAll(guess, 'GUESS');
      };
      expect(said('Apı key: 0042')).toBe(said('Apı key: 0043'));
      expect(set(d, id, { remove: ['Apı key: 0042'] })).toMatchObject({ ok: true, undo: null });
    }
    expect(ok(set(d, 'u', { add: ['Apı key: 0042'] })).data.labels).toHaveLength(2);
  });

  it('refuses masks, secrets, long, empty and contradicting names, and too many', () => {
    const error = (change: object) => {
      const o = set(base(), 'n', change);
      return o.ok ? 'ok' : o.error;
    };
    expect(error({ add: ['⟦hidden:password#1⟧'] })).toBe('has_mask');
    expect(error({ remove: ['⟦hidden:password#1⟧'] })).toBe('has_mask');
    expect(error({ add: [SECRET] })).toBe('hidden_value');
    // Checked as it would be stored: a character nobody sees does not carry a secret past the check.
    for (const unseen of ['\u3164', '\u115f', '\u1160', '\uffa0', '\u2800', '\u034f', '\u180e', '\u061c', '\u206a', '\u17b4', '\u{e0020}', '\ufe0e', '\ufe0f', '\u200c', '\u200d']) {
      expect(error({ add: [`PIN${unseen} 0042`] }), unseen.codePointAt(0)!.toString(16)).toBe('hidden_value');
    }
    // The same letters written in two parts.
    for (const name of ['PI\u0307N 0042', 'S\u0327ifre: abcd']) expect(error({ add: [name] })).toBe('hidden_value');
    for (const bad of [
      {}, { add: [] }, { add: ['  '] }, { add: ['\u200b'] }, { add: ['\u200d'] }, { add: ['\u3164'] }, { add: ['\u2800\u2800'] }, { add: ['\ufe0f'] }, { add: 'Baskı' }, { add: [5] }, { add: ['a'], remove: ['A'] },
      { add: ['x'.repeat(LABEL_NAME_MAX + 1)] }, { add: Array.from({ length: AGENT_LABELS_CHANGE_MAX + 1 }, (_, i) => `l${i}`) },
    ]) expect(error(bad)).toBe('bad_request');
  });

  it('makes several new labels in one change, each once, with ids of their own', () => {
    const { data } = ok(set(base(), 'bare', { add: ['Bir', 'İki', 'bir', 'Üç'] }));
    expect(namesOn(data, 'bare')).toEqual(['Bir', 'İki', 'Üç']);
    expect(new Set(data.labels!.map((l) => l.id)).size).toBe(data.labels!.length);
  });
});

describe('taking a label change back', () => {
  const undoOf = (o: ReturnType<typeof ok>) => parseAgentUndo(JSON.parse(JSON.stringify(o.undo)))!;

  it('leaves the workspace as it was, with each label in its place', () => {
    const d = base();
    for (const [id, change] of [['n', { add: ['Yeni'], remove: ['Baskı'] }], ['t', { add: ['Fikir', 'Yeni'] }], ['n', { remove: ['Baskı', 'Fikir'] }]] as const) {
      const o = ok(set(d, id, { ...change } as never));
      const back = undoForAgent(o.data, undoOf(o));
      expect(back.ok && JSON.parse(JSON.stringify(back.data))).toEqual(JSON.parse(JSON.stringify(d)));
      expect(back.ok && undoForAgent(back.data, undoOf(o))).toEqual({ ok: false, error: 'gone' });
    }
  });

  it('holds no name, and is no step of the task', () => {
    const o = ok(set(base(), 't', { add: ['Yeni'], remove: ['Baskı'] }));
    expect(JSON.stringify(o.undo)).not.toMatch(/Yeni|Baskı/);
    expect(agentSteps([{ undo: o.undo }], 't')).toEqual([]);
  });

  it('keeps what the user did since: other labels, a new label they used or renamed', () => {
    const o = ok(set(base(), 'bare', { add: ['Yeni'] }));
    const made = o.data.labels!.at(-1)!;
    const back = (d: AppData) => {
      const u = undoForAgent(d, undoOf(o));
      if (!u.ok) throw new Error(u.error);
      return u.data;
    };
    const more = back(changeLabels(o.data, { noteIds: ['bare'] }, { add: ['idea'] }));
    expect(namesOn(more, 'bare')).toEqual(['Fikir']);
    expect(back(changeLabels(o.data, { todoIds: ['t'] }, { add: [made.id] })).labels).toContainEqual(made);
    const renamed = back({ ...o.data, labels: updateLabel(o.data, made.id, { name: 'Benim' }).labels!.map((l) => (l.id === made.id ? { ...l, updatedAt: '2027-01-01T00:00:00.000Z' } : l)) });
    expect(renamed.labels!.some((l) => l.name === 'Benim')).toBe(true);
  });

  it('does not bring back a label the user deleted, and never touches another record', () => {
    const o = ok(set(base(), 'n', { remove: ['Baskı', 'Fikir'] }));
    const gone = { ...o.data, labels: o.data.labels!.filter((l) => l.id !== 'press') };
    const back = undoForAgent(gone, undoOf(o));
    expect(back.ok && namesOn(back.data, 'n')).toEqual(['Fikir']);
    expect(back.ok && back.data.todoItems).toEqual(gone.todoItems);
    expect(undoForAgent({ ...o.data, notes: [] }, undoOf(o))).toEqual({ ok: false, error: 'gone' });
  });

  it('reads back only an undo of the right shape', () => {
    const good = { kind: 'labels', id: 'n', added: ['a'], removed: [{ id: 'b', at: 0 }] };
    expect(parseAgentUndo(good)).toEqual(good);
    for (const bad of [{ added: 'a' }, { added: [1] }, { removed: ['b'] }, { removed: [{ id: 'b', at: -1 }] }, { created: 'x' }, { added: Array(51).fill('a') }]) {
      expect(parseAgentUndo({ ...good, ...bad })).toBeNull();
    }
  });
});

it('a label added in the app is found by the agent right away', () => {
  let d = addLabel(base(), { id: 'fresh', name: 'Taze' });
  expect(ask(d, { tool: 'search', label: 'Taze' }).result).toEqual({ error: 'not_found' });
  d = changeLabels(d, { noteIds: ['bare'] }, { add: ['fresh'] });
  expect(ask(d, { tool: 'search', label: 'taze' }).result.results).toEqual([expect.objectContaining({ id: 'bare', labels: ['Taze'] })]);
});
