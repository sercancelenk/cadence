/** Labels together with what else an agent does: editing a note, archiving a finished task, the report of finished work. */
import { describe, expect, it } from 'vitest';
import { emptyData, normalizeData, type AppData, type Note, type NoteGroup, type TodoGroup, type TodoItem } from '../../core/model';
import { agentNoteBody, agentTaskBody } from './noteBody';
import type { AgentGrants } from './scope';
import { answerAgent, previewForAgent, type AgentRequest } from './view';
import { parseAgentUndo, undoForAgent, writeForAgent, type AgentWriteRequest } from './write';

const AT = '2026-12-01T09:00:00.000Z';
const NOW = new Date('2026-12-30T12:00:00.000Z');
const list = { id: 'work', name: 'Work', sortOrder: 0, createdAt: AT };
const label = (id: string) => ({ id, name: `Name of ${id}`, color: 'blue', createdAt: AT, updatedAt: AT });
const base = normalizeData({
  ...emptyData(),
  noteGroups: [list as NoteGroup],
  todoGroups: [list as TodoGroup],
  labels: ['seen', 'shelved', 'later'].map(label),
  notes: [{ id: 'n', groupId: 'work', title: 'Plan', body: 'Plan\n\nfirst words', bodyFormat: 'markdown', locked: false, pinned: false, createdAt: AT, updatedAt: AT, labelIds: ['seen'] } as unknown as Note],
  todoItems: [
    { id: 'done', status: 'done', done: true, doneAt: AT, labelIds: ['seen'] },
    { id: 'old', status: 'done', done: true, doneAt: AT, archived: true, archivedAt: AT, labelIds: ['shelved'] },
  ].map((t) => ({ groupId: 'work', title: `Task ${t.id}`, createdAt: AT, updatedAt: AT, ...t }) as TodoItem),
});
const grants: AgentGrants = {
  noteLists: ['work'], unlistedNotes: false, taskLists: ['work'], hiddenNotes: [], hiddenTasks: [],
  write: { noteLists: ['work'], unlistedNotes: false, taskLists: ['work'], editNoteLists: ['work'] },
};
let n = 0;
const write = (d: AppData, r: object) => {
  n += 1;
  const o = writeForAgent(d, grants, r as AgentWriteRequest, { now: new Date(+NOW + n * 1000), newId: `00000000-0000-4000-8000-00000000000${n % 10}`, noteBody: agentNoteBody, taskBody: agentTaskBody });
  if (!o.ok) throw new Error(o.error);
  return o;
};
const saved = (d: AppData) => normalizeData(JSON.parse(JSON.stringify(d)));
const back = (d: AppData, o: ReturnType<typeof write>) => {
  const r = undoForAgent(saved(d), parseAgentUndo(JSON.parse(JSON.stringify(o.undo)))!, { words: o.words });
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const note = (d: AppData) => d.notes[0]!;
const edit = (d: AppData) => write(d, { tool: 'edit_note', id: 'n', updatedAt: note(d).updatedAt, replace: { find: 'first', with: 'other' } });

describe('labels and other changes of an agent', () => {
  it('an edited note keeps its labels, also when the edit is taken back', () => {
    const o = edit(base);
    expect(note(o.data)).toMatchObject({ labelIds: ['seen'], body: expect.stringContaining('other words') });
    expect(note(back(o.data, o))).toMatchObject({ labelIds: ['seen'], body: note(base).body });
  });

  it('a label put on after an edit stays and does not stand in the way of its undo, and the other way round', () => {
    const edited = edit(base);
    const labelled = write(edited.data, { tool: 'set_labels', id: 'n', add: ['Name of later'], remove: ['Name of seen'] });
    expect(note(back(labelled.data, edited))).toMatchObject({ labelIds: ['later'], body: note(base).body });
    expect(note(back(labelled.data, labelled))).toMatchObject({ labelIds: ['seen'], body: note(edited.data).body });
    // Labelling is not a change of the text: what the agent read before is still good for an edit.
    const first = write(base, { tool: 'set_labels', id: 'n', add: ['Name of later'] });
    expect(note(edit(first.data).data).labelIds).toEqual(['seen', 'later']);
  });

  it('an archived task keeps its labels, there and back', () => {
    const o = write(base, { tool: 'archive_task', id: 'done' });
    expect(o.data.todoItems[0]).toMatchObject({ archived: true, labelIds: ['seen'] });
    expect(back(o.data, o).todoItems[0]).toMatchObject({ labelIds: ['seen'] });
    expect(() => write(o.data, { tool: 'set_labels', id: 'done', remove: ['Name of seen'] })).toThrow('not_found');
  });

  it('a label that is only on an archived task is never named, although the report names the task', () => {
    const ask = (r: object) => answerAgent(base, grants, r as AgentRequest, NOW).result;
    const report = ask({ tool: 'finished', from: '2026-11-01' });
    expect((report.tasks as { id: string }[]).map((t) => t.id).sort()).toEqual(['done', 'old']);
    for (const answer of [report, ask({ tool: 'labels' }), ask({ tool: 'search' }), ask({ tool: 'tasks', status: 'all' })]) expect(JSON.stringify(answer)).not.toContain('Name of shelved');
    expect(ask({ tool: 'tasks', label: 'Name of shelved', status: 'all' })).toEqual(ask({ tool: 'tasks', label: 'No such name', status: 'all' }));
    const rows = previewForAgent(base, grants, { taskList: 'work' });
    expect(rows.map((r) => [r.id, r.labels, r.archived])).toEqual([['done', ['Name of seen'], undefined], ['old', [], true]]);
  });
});
