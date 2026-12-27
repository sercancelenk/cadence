import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { emptyData, normalizeData, type AppData, type NoteGroup, type TodoGroup, type TodoItem } from '../../core/model';
import { getSchema } from '@tiptap/core';
import { createRichTextExtensions } from '../richTextEditorExtensions';
import { reminderNotifyKey } from '../reminderNotify';
import { collectReferencedAttachmentIds } from '../richTextAttachmentIndex';
import { agentNoteBody, agentTaskBody } from './noteBody';
import { parseAgentGrants, type AgentGrants } from './scope';
import { answerAgent } from './view';
import { AGENT_REPEAT_MS, agentSteps, parseAgentUndo, undoForAgent, writeForAgent, type AgentUndo, type AgentWriteRequest } from './write';

const { collectReferencedAttachmentIdsFromPayload } = createRequire(import.meta.url)('../../../electron/attachmentRefs.cjs') as {
  collectReferencedAttachmentIdsFromPayload: (payload: AppData) => Set<string>;
};

const AT = '2026-12-20T09:00:00.000Z';
const NOW = new Date();
const task = (id: string, groupId: string, extra: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId, title: `Task ${id}`, status: 'todo', done: false, createdAt: AT, updatedAt: AT, ...extra,
});
const base = (over: Partial<AppData> = {}): AppData => ({
  ...emptyData(),
  noteGroups: ['open', 'readOnly', 'closed', 'old'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT, archived: id === 'old' }) as NoteGroup),
  notes: [{ id: 'n', title: 'Mine', body: 'my words', locked: false, groupId: 'open', createdAt: AT, updatedAt: AT }],
  todoGroups: ['work', 'readOnlyTasks', 'home'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT }) as unknown as TodoGroup),
  todoItems: [task('t', 'work'), task('ro', 'readOnlyTasks'), task('h', 'home'), task('hid', 'work'), task('arch', 'work', { archived: true })],
  ...over,
});
const grants: AgentGrants = {
  noteLists: ['open', 'readOnly', 'old'], unlistedNotes: true, taskLists: ['work', 'readOnlyTasks'], hiddenNotes: [], hiddenTasks: ['hid'],
  write: { noteLists: ['open', 'old'], unlistedNotes: false, taskLists: ['work'] },
};
let ids = 0;
const ctx = (now = NOW) => ({ now, newId: `00000000-0000-4000-8000-${String((ids += 1)).padStart(12, '0')}`, noteBody: agentNoteBody, taskBody: agentTaskBody });
const write = (data: AppData, request: AgentWriteRequest, g = grants, now = NOW) => writeForAgent(data, g, request, ctx(now));
const ok = (o: ReturnType<typeof write>) => {
  if (!o.ok) throw new Error(o.error);
  return o;
};
/** Everything that was there before is there after, untouched. */
const keeps = (before: AppData, after: AppData, except?: string) => {
  for (const key of ['notes', 'todoItems', 'noteGroups', 'todoGroups'] as const) {
    for (const row of before[key]) if (row.id !== except) expect(after[key]).toContain(row);
  }
};

describe('grants for writing', () => {
  it('are none in settings from before, and never wider than reading', () => {
    const old = { noteLists: ['a'], unlistedNotes: false, taskLists: ['b'], hiddenNotes: [], hiddenTasks: [] };
    expect(parseAgentGrants(old)).toEqual(old);
    expect(parseAgentGrants({ ...old, write: { noteLists: ['a', 'x'], unlistedNotes: true, taskLists: ['x'] } }).write).toEqual({
      noteLists: ['a'], unlistedNotes: false, taskLists: [],
    });
    expect(parseAgentGrants({ ...old, write: { noteLists: ['x'], unlistedNotes: false, taskLists: [] } })).toEqual(old);
  });
  it.each([null, 1, {}, { noteLists: 'a', unlistedNotes: false, taskLists: [] }])('close everything when malformed: %j', (bad) => {
    expect(parseAgentGrants({ ...grants, write: bad }).noteLists).toEqual([]);
  });
});

describe('adding', () => {
  it('adds a note in the editor’s format, title first, and touches nothing else', () => {
    const data = base();
    const o = ok(write(data, { tool: 'add_note', title: 'Plan  for\nMonday', text: '## Morning\n\n- [ ] call Dana\n- [x] mail', listId: 'open' }));
    keeps(data, o.data);
    expect(o.data.notes).toHaveLength(2);
    const note = o.data.notes[0]!;
    expect(note).toMatchObject({ title: 'Plan for Monday', groupId: 'open', bodyFormat: 'prosemirror', locked: false });
    expect(note.quickCaptureId).toMatch(/^agent-/);
    expect(note.bodyPlainText?.split('\n')[0]).toBe('Plan for Monday');
    expect(o.answer.result).toEqual({ note: { id: note.id, listId: 'open' } });
    // It survives being saved and loaded.
    expect(normalizeData(JSON.parse(JSON.stringify(o.data))).notes[0]).toMatchObject({ body: note.body, quickCaptureId: note.quickCaptureId });
    expect(answerAgent(o.data, grants, { tool: 'read', id: note.id }).result).toMatchObject({ createdBy: 'agent', text: '# Plan for Monday\n## Morning\n- [ ] call Dana\n- [x] mail' });
  });

  it('keeps angle brackets, and drops pictures and links that are not web pages', () => {
    const body = agentNoteBody('T', 'List<String> <img src=x onerror=alert(1)>\n\n![secret](cadence-attachment://abc) ![](https://e.com/a.png)\n\n[a](javascript:alert(1)) [b](file:///etc) [c](https://ok.com) [d](cadence://connect)').body;
    expect(body).toContain('List<String>');
    expect(body).toContain('onerror=alert(1)');
    expect(body).toContain('secret');
    expect(body).not.toMatch(/"type":"image"|cadence-attachment|e\.com|file:\/\/\/etc"|"href":"(?!https:\/\/ok\.com)/);
    expect(body).toContain('"href":"https://ok.com"');
  });

  it('makes checklists, nested and next to plain items', () => {
    const doc = JSON.parse(agentTaskBody('- [ ] **a** b\n  - [X] inner\n- plain\n- [x]\n- [ ] ').body);
    expect(doc.content.map((n: { type: string }) => n.type)).toEqual(['taskList', 'bulletList', 'taskList']);
    const [a] = doc.content[0].content;
    expect(a.attrs.checked).toBe(false);
    expect(a.content.map((n: { type: string }) => n.type)).toEqual(['paragraph', 'taskList']);
    expect(a.content[1].content[0]).toMatchObject({ attrs: { checked: true }, content: [{ content: [{ text: 'inner' }] }] });
    // The editor's own schema takes it.
    expect(() => getSchema(createRichTextExtensions('')).nodeFromJSON(doc).check()).not.toThrow();
  });

  it('takes out characters nobody sees', () => {
    const o = ok(write(base(), { tool: 'add_task', title: 'pay\u202Eoga\u200B 👨\u200D👩', details: 'a\u2066b', listId: 'work' }));
    expect(o.data.todoItems[0]).toMatchObject({ title: 'payoga 👨\u200D👩', bodyPlainText: 'ab' });
  });

  it('does not repeat a title the text already starts with', () => {
    const plain = agentNoteBody('Plan', '# Plan\n\nText').bodyPlainText;
    expect(plain?.match(/Plan/g)).toHaveLength(1);
  });

  it('adds a task with details, due day, priority and box', () => {
    const data = base();
    const o = ok(write(data, { tool: 'add_task', title: 'Call Dana', listId: 'work', details: 'about **rent**', due: '2027-01-05', priority: 'high', box: 'do_first' }));
    keeps(data, o.data);
    const t = o.data.todoItems[0]!;
    expect(t).toMatchObject({ title: 'Call Dana', groupId: 'work', status: 'todo', priority: 'high', planInHub: true, planImportant: true, planUrgent: true });
    expect(new Date(t.dueAt!)).toEqual(new Date(2027, 0, 5, 12));
    expect(o.answer.result).toMatchObject({ task: { id: t.id, planning: 'do_first', createdBy: 'agent' } });
  });

  it('answers a retry with what is there, and forgets it after a while, an edit or an undo', () => {
    const request: AgentWriteRequest = { tool: 'add_task', title: 'Call Dana', listId: 'work' };
    const once = ok(write(base(), request));
    const id = once.data.todoItems[0]!.id;
    const twice = ok(write(once.data, request));
    expect(twice.data).toBe(once.data);
    expect(twice.undo).toBeNull();
    expect(twice.answer.result).toMatchObject({ alreadyThere: true, task: { id } });
    expect(ok(write(once.data, { ...request, details: 'x' })).data.todoItems).toHaveLength(7);
    expect(ok(write(once.data, request, grants, new Date(Date.now() + AGENT_REPEAT_MS + 5_000))).data.todoItems).toHaveLength(7);
    const undone = undoForAgent(once.data, once.undo!);
    expect(undone.ok && ok(write(undone.data, request)).data.todoItems).toHaveLength(7);
    // One the user hid since is not given away by a retry.
    const hidden = ok(write(once.data, request, { ...grants, hiddenTasks: [id] }));
    expect(hidden.answer.result).not.toHaveProperty('alreadyThere');
    const note: AgentWriteRequest = { tool: 'add_note', title: 'A', text: 'b', listId: 'open' };
    const n = ok(write(base(), note));
    expect(ok(write(n.data, note)).answer.result).toMatchObject({ alreadyThere: true });
  });

  describe('undoing an added task that was changed since', () => {
    const at = (n: number) => `2027-01-01T00:00:0${n}.000Z`;
    /** Every change gets its own time, as it does outside a test. */
    const stamped = (data: AppData, id: string, updatedAt: string): AppData => ({ ...data, todoItems: data.todoItems.map((t) => (t.id === id ? { ...t, updatedAt } : t)) });
    const setUp = () => {
      const added = ok(write(base(), { tool: 'add_task', title: 'New', listId: 'work' }));
      const id = added.undo!.id;
      const data = stamped(added.data, id, at(1));
      const done = ok(write(data, { tool: 'set_status', id, status: 'done' }));
      const row = { undo: { ...done.undo!, step: { from: at(1), to: at(2) } } };
      return { id, add: { ...added.undo!, updatedAt: at(1) } as AgentUndo, done: stamped(done.data, id, at(2)), row };
    };

    it('does not ask when only agents changed it, undone or not', () => {
      const { id, add, done, row } = setUp();
      expect(undoForAgent(done, add).ok).toBe(false);
      expect(undoForAgent(done, add, { steps: agentSteps([row], id) })).toMatchObject({ ok: true });
      const back = undoForAgent(done, parseAgentUndo(row.undo)!, { now: new Date(at(3)) });
      if (!back.ok) throw new Error(back.error);
      expect(back.step).toEqual({ from: at(2), to: at(3) });
      const archived = undoForAgent(back.data, add, { steps: agentSteps([{ ...row, undoneStep: back.step }], id) });
      expect(archived.ok && archived.data.todoItems.find((t) => t.id === id)).toMatchObject({ archived: true, title: 'New' });
      // The line of the undo is missing: ask.
      expect(undoForAgent(back.data, add, { steps: agentSteps([row], id) })).toEqual({ ok: false, error: 'changed' });
    });

    it('asks when the user changed it before, between or after', () => {
      const { id, add, done, row } = setUp();
      const steps = agentSteps([row], id);
      expect(undoForAgent(stamped(done, id, at(4)), add, { steps })).toEqual({ ok: false, error: 'changed' });
      const later = [{ undo: { ...row.undo, step: { from: at(3), to: at(4) } } }];
      expect(undoForAgent(stamped(done, id, at(4)), add, { steps: [...steps, ...agentSteps(later, id)] })).toEqual({ ok: false, error: 'changed' });
      expect(undoForAgent(done, add, { steps: [{ from: at(0), to: at(2) }] })).toEqual({ ok: false, error: 'changed' });
      // A loop in a damaged record ends.
      expect(undoForAgent(done, add, { steps: [{ from: at(1), to: at(1) }] })).toEqual({ ok: false, error: 'changed' });
    });

    it('takes steps only from lines about this task, in a form it knows', () => {
      const { id, row } = setUp();
      expect(agentSteps([row], 'other')).toEqual([]);
      const { step: _none, ...before } = row.undo;
      expect(agentSteps([{ undo: before }, { undo: { ...row.undo, step: { from: 1 } } }, { undo: null }, { undoneStep: { from: 'a', to: 'b' } }], id)).toEqual([]);
    });
  });

  it('keeps an image or file the user put into an added note in use after an undo', () => {
    const o = ok(write(base(), { tool: 'add_note', title: 'A', listId: 'open' }));
    const id = o.undo!.id;
    const body = JSON.stringify({ type: 'doc', content: [{ type: 'image', attrs: { attachmentId: 'picture-00000001' } }] });
    const filled = { ...o.data, notes: o.data.notes.map((n) => (n.id === id ? { ...n, body, bodyFormat: 'prosemirror' as const } : n)) };
    const undone = undoForAgent(filled, o.undo!, { anyway: true });
    if (!undone.ok) throw new Error(undone.error);
    expect(undone.data.notes.find((n) => n.id === id)).toMatchObject({ archived: true, body });
    expect(collectReferencedAttachmentIds(undone.data)).toContain('picture-00000001');
    // The clean-up runs in main, over the saved workspace.
    expect([...collectReferencedAttachmentIdsFromPayload(undone.data)]).toContain('picture-00000001');
  });

  it.each<[string, AgentWriteRequest, string]>([
    ['a read-only note list', { tool: 'add_note', title: 'x', listId: 'readOnly' }, 'read_only'],
    ['no list, which is read-only', { tool: 'add_note', title: 'x' }, 'read_only'],
    ['a closed note list', { tool: 'add_note', title: 'x', listId: 'closed' }, 'not_found'],
    ['a missing note list', { tool: 'add_note', title: 'x', listId: 'nope' }, 'not_found'],
    ['an archived list', { tool: 'add_note', title: 'x', listId: 'old' }, 'not_found'],
    ['a read-only task list', { tool: 'add_task', title: 'x', listId: 'readOnlyTasks' }, 'read_only'],
    ['a closed task list', { tool: 'add_task', title: 'x', listId: 'home' }, 'not_found'],
    ['a missing task list', { tool: 'add_task', title: 'x', listId: 'nope' }, 'not_found'],
    ['no title', { tool: 'add_task', title: ' \n ', listId: 'work' }, 'bad_request'],
    ['a long title', { tool: 'add_note', title: 'x'.repeat(201), listId: 'open' }, 'bad_request'],
    ['a long text', { tool: 'add_note', title: 'x', text: 'x'.repeat(20_001), listId: 'open' }, 'bad_request'],
    ['a day that does not exist', { tool: 'add_task', title: 'x', listId: 'work', due: '2027-02-31' }, 'bad_request'],
    ['a due date in words', { tool: 'add_task', title: 'x', listId: 'work', due: 'tomorrow' }, 'bad_request'],
    ['an unknown priority', { tool: 'add_task', title: 'x', listId: 'work', priority: 'critical' as never }, 'bad_request'],
    ['a hidden value', { tool: 'add_note', title: 'x', text: 'key ⟦hidden:api-key#1⟧', listId: 'open' }, 'has_mask'],
    ['a hidden value spelled in markdown', { tool: 'add_task', title: 'x', details: 'key ⟦hidden\\:x⟧ &#10214;hidden:y⟧', listId: 'work' }, 'has_mask'],
    ['a read-only task', { tool: 'set_status', id: 'ro', status: 'done' }, 'read_only'],
    ['a closed task', { tool: 'set_status', id: 'h', status: 'done' }, 'not_found'],
    ['a hidden task', { tool: 'plan', id: 'hid', box: 'schedule' }, 'not_found'],
    ['an archived task', { tool: 'set_status', id: 'arch', status: 'done' }, 'not_found'],
    ['a note’s status', { tool: 'set_status', id: 'n', status: 'done' }, 'not_found'],
    ['an unknown status', { tool: 'set_status', id: 't', status: 'deleted' as never }, 'bad_request'],
    ['an unknown box', { tool: 'plan', id: 't', box: 'do' as never }, 'bad_request'],
    ['an unknown tool', { tool: 'delete', id: 't' } as never, 'bad_request'],
  ])('refuses %s', (_name, request, error) => {
    expect(write(base(), request)).toEqual({ ok: false, error });
  });

  it('refuses every change when nothing is open for writing', () => {
    const { write: _none, ...readOnly } = grants;
    expect(write(base(), { tool: 'add_note', title: 'x', listId: 'open' }, readOnly)).toEqual({ ok: false, error: 'read_only' });
    expect(write(base(), { tool: 'set_status', id: 't', status: 'done' }, readOnly)).toEqual({ ok: false, error: 'read_only' });
  });
});

describe('changing a task and taking it back', () => {
  const reminded = task('t', 'work', { remindAt: AT, remindRepeat: 'daily' as never, body: 'mine', priority: 'low' });
  const key = reminderNotifyKey('t', AT);

  it('sets the status, and undo brings back the reminder that finishing cleared', () => {
    const data = base({ todoItems: [reminded, task('x', 'work')], notifiedReminderIds: [key, 'x'] });
    const o = ok(write(data, { tool: 'set_status', id: 't', status: 'done' }));
    keeps(data, o.data, 't');
    expect(o.data.todoItems[0]).toMatchObject({ status: 'done', done: true, title: 'Task t', body: 'mine' });
    expect(o.data.todoItems[0]!.remindAt).toBeUndefined();
    const undo = parseAgentUndo(JSON.parse(JSON.stringify(o.undo)))!;
    const back = undoForAgent(o.data, undo);
    expect(back.ok && { ...back.data.todoItems[0], updatedAt: AT }).toEqual(reminded);
    expect(back.ok && [...back.data.notifiedReminderIds].sort()).toEqual([key, 'x'].sort());
  });

  it('brings back a reminder only when finishing cleared it, and never puts one on a finished task', () => {
    const o = ok(write(base({ todoItems: [reminded] }), { tool: 'set_status', id: 't', status: 'in_progress' }));
    const removed = { ...o.data, todoItems: o.data.todoItems.map((t) => ({ ...t, remindAt: undefined, remindRepeat: undefined })) };
    const back = undoForAgent(removed, o.undo!);
    expect(back.ok && back.data.todoItems[0]).toMatchObject({ status: 'todo', remindAt: undefined });
    const reopened = ok(write(base({ todoItems: [{ ...reminded, remindAt: undefined, remindRepeat: undefined, status: 'done', done: true, doneAt: AT }] }), { tool: 'set_status', id: 't', status: 'todo' }));
    const later = { ...reopened.data, todoItems: reopened.data.todoItems.map((t) => ({ ...t, remindAt: '2027-01-01T00:00:00.000Z' })) };
    const closed = undoForAgent(later, reopened.undo!);
    expect(closed.ok && closed.data.todoItems[0]).toMatchObject({ status: 'done', done: true, doneAt: AT, remindAt: undefined });
  });

  it('leaves later edits alone, and does not undo a status that moved on', () => {
    const data = base({ todoItems: [reminded] });
    const o = ok(write(data, { tool: 'set_status', id: 't', status: 'done' }));
    const edited = { ...o.data, todoItems: o.data.todoItems.map((t) => ({ ...t, title: 'Renamed', remindAt: '2027-01-01T00:00:00.000Z' })) };
    const back = undoForAgent(edited, o.undo!);
    expect(back.ok && back.data.todoItems[0]).toMatchObject({ title: 'Renamed', status: 'todo', remindAt: '2027-01-01T00:00:00.000Z' });
    const moved = { ...o.data, todoItems: o.data.todoItems.map((t) => ({ ...t, status: 'cancelled' as const })) };
    expect(undoForAgent(moved, o.undo!)).toEqual({ ok: false, error: 'changed' });
    expect(undoForAgent({ ...o.data, todoItems: [] }, o.undo!)).toEqual({ ok: false, error: 'gone' });
  });

  it('puts a task into a box, writes no other task, and takes it out again', () => {
    const data = base({ todoItems: [task('t', 'work'), task('u', 'home', { planInHub: true, planImportant: true, planUrgent: true })] });
    const o = ok(write(data, { tool: 'plan', id: 't', box: 'do_first' }));
    keeps(data, o.data, 't');
    expect(answerAgent(o.data, grants, { tool: 'planning' }).result).toMatchObject({ do_first: [{ id: 't', planning: 'do_first' }], schedule: [], unsorted: [] });
    expect(ok(write(o.data, { tool: 'plan', id: 't', box: 'do_first' })).undo).toBeNull();
    const moved = ok(write(o.data, { tool: 'plan', id: 't', box: 'unsorted' }));
    expect(moved.answer.result).toMatchObject({ task: { planning: 'unsorted' } });
    // The later change first, then the one before it.
    const once = undoForAgent(moved.data, moved.undo!);
    const twice = once.ok ? undoForAgent(once.data, o.undo!) : once;
    expect(twice.ok && twice.data.todoItems[0]!.planInHub).toBeFalsy();
    expect(undoForAgent(moved.data, o.undo!)).toEqual({ ok: false, error: 'changed' });
  });

  it('puts any number of open tasks into Planning, and no closed one', () => {
    const many = Array.from({ length: 60 }, (_, i) => task(`p${i}`, 'home', { planInHub: true }));
    const data = base({ todoItems: [task('t', 'work'), task('d', 'work', { status: 'done', done: true }), ...many] });
    expect(ok(write(data, { tool: 'plan', id: 't', box: 'schedule' })).answer.result).toMatchObject({ task: { planning: 'schedule' } });
    expect(ok(write(data, { tool: 'add_task', title: 'x', listId: 'work', box: 'schedule' })).answer.result).toMatchObject({ task: { planning: 'schedule' } });
    expect(write(data, { tool: 'plan', id: 'd', box: 'schedule' })).toEqual({ ok: false, error: 'task_closed' });
  });

  it('archives what was added, never removes it, and asks when the user worked on it since', () => {
    const o = ok(write(base(), { tool: 'add_note', title: 'New', listId: 'open' }));
    const id = o.data.notes[0]!.id;
    const back = undoForAgent(o.data, o.undo!);
    expect(back.ok && back.data.notes.find((n) => n.id === id)).toMatchObject({ archived: true, title: 'New' });
    const edited = { ...o.data, notes: o.data.notes.map((n) => (n.id === id ? { ...n, body: 'mine now', updatedAt: '2027-01-01T00:00:00.000Z' } : n)) };
    expect(undoForAgent(edited, o.undo!)).toEqual({ ok: false, error: 'changed' });
    const anyway = undoForAgent(edited, o.undo!, { anyway: true });
    expect(anyway.ok && anyway.data.notes.find((n) => n.id === id)).toMatchObject({ archived: true, body: 'mine now' });
    const t = ok(write(base(), { tool: 'add_task', title: 'New', listId: 'work' }));
    const tBack = undoForAgent(t.data, t.undo!);
    expect(tBack.ok && tBack.data.todoItems[0]).toMatchObject({ archived: true, title: 'New' });
  });

  it.each([null, {}, { kind: 'plan', id: 't' }, { kind: 'status', id: 't', before: { status: 'x', notified: [] }, after: { status: 'done' } }, { kind: 'plan', id: 't', before: { planInHub: 'yes' }, after: {} }, { kind: 'delete', id: 't', before: {}, after: {} }] as unknown[])(
    'reads no undo from %j',
    (raw) => expect(parseAgentUndo(raw as AgentUndo)).toBeNull(),
  );
});
