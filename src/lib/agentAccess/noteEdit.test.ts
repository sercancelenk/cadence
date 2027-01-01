import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { emptyData, normalizeData, type AppData, type Note, type NoteGroup } from '../../core/model';
import { registerNoteEditorBusyProbe } from '../noteEditorBusy';
import type { RichTextDoc } from '../richText';
import { plainTextFromBodyFields } from '../richTextBody';
import { createRichTextExtensions } from '../richTextEditorExtensions';
import { hiddenValues } from './mask';
import { agentNoteBody, agentTaskBody } from './noteBody';
import { AGENT_WRITES, parseAgentGrants, type AgentGrants } from './scope';
import { answerAgent } from './view';
import { agentSteps, parseAgentUndo, undoForAgent, undoNeedsWords, writeForAgent, type AgentWriteRequest } from './write';

const AT = '2026-12-20T09:00:00.000Z';
const t = (text: string, marks?: RichTextDoc['marks']): RichTextDoc => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const p = (...content: RichTextDoc[]): RichTextDoc => ({ type: 'paragraph', content });
const h = (text: string): RichTextDoc => ({ type: 'heading', attrs: { level: 1 }, content: [t(text)] });
const rich = (...content: RichTextDoc[]) => ({ body: JSON.stringify({ type: 'doc', content }), bodyFormat: 'prosemirror' as const });
const note = (id: string, extra: Partial<Note> = {}): Note => ({ id, title: 'Plan', ...rich(h('Plan'), p(t('call Dana at five'))), locked: false, groupId: 'open', createdAt: AT, updatedAt: AT, ...extra });
const data = (...notes: Note[]): AppData => ({
  ...emptyData(),
  noteGroups: ['open', 'addOnly', 'closed', 'old'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT, archived: id === 'old' }) as NoteGroup),
  notes,
});
const grants: AgentGrants = {
  noteLists: ['open', 'addOnly', 'old'], unlistedNotes: true, taskLists: [], hiddenNotes: ['hid'], hiddenTasks: [],
  write: { noteLists: ['addOnly'], unlistedNotes: true, taskLists: [], editNoteLists: ['open', 'old'] },
};
const ctx = { now: new Date(), newId: '00000000-0000-4000-8000-000000000001', noteBody: agentNoteBody, taskBody: agentTaskBody };
type Edit = Omit<Extract<AgentWriteRequest, { tool: 'edit_note' }>, 'tool' | 'updatedAt'> & { updatedAt?: string };
const edit = (d: AppData, r: Edit, g = grants, c: object = {}) => writeForAgent(d, g, { tool: 'edit_note', updatedAt: AT, ...r }, { ...ctx, ...c });
const ok = (o: ReturnType<typeof edit>) => {
  if (!o.ok) throw new Error(o.error);
  return o;
};
const after = (o: ReturnType<typeof ok>, id = 'a') => o.data.notes.find((n) => n.id === id)!;
const docOf = (n: Note) => JSON.parse(n.body) as RichTextDoc;
const shown = (d: AppData, id = 'a') => answerAgent(d, grants, { tool: 'read', id }).result as { title: string; text: string; updatedAt: string };

/** Every kind of block an agent must never lose. */
const FULL = [
  h('Plan'),
  p(t('Meet '), t('Dana', [{ type: 'bold' }]), t(' at five, see '), t('the doc', [{ type: 'link', attrs: { href: 'https://docs.test/a' } }])),
  { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('Name'))] }, { type: 'tableHeader', content: [p(t('Room'))] }] }, { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('Ada'))] }, { type: 'tableCell', content: [p(t('B12'))] }] }] },
  { type: 'image', attrs: { src: 'cadence-attachment://img-1', alt: 'whiteboard' } },
  { type: 'image', attrs: { src: 'cadence-attachment://note-x-file-abcdefgh12', alt: 'contract.pdf', title: '2 MB', extra: { kept: [1, 2] } } },
  { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(t('book room'))] }] },
  { type: 'someFutureNode', attrs: { x: 1 } },
] satisfies RichTextDoc[];

describe('editing a note', () => {
  it('changes one phrase and adds at the end; every other block stays as it was', () => {
    const d = data(note('a', rich(...FULL)), note('b'));
    const o = ok(edit(d, { id: 'a', replace: { find: 'Dana', with: 'Ada' }, appendText: '## Next\n\n- [ ] pack' }));
    const doc = docOf(after(o));
    expect(doc.content!.slice(2, 7)).toEqual(FULL.slice(2));
    expect(doc.content![0]).toEqual(FULL[0]);
    expect(doc.content![1]!.content![1]).toEqual(t('Ada', [{ type: 'bold' }]));
    expect(doc.content!.slice(7).map((n) => n.type)).toEqual(['heading', 'taskList']);
    expect(after(o)).toMatchObject({ title: 'Plan', groupId: 'open', locked: false, createdAt: AT });
    expect(after(o).updatedAt).not.toBe(AT);
    expect(after(o).bodyPlainText).toContain('Meet Ada');
    expect(after(o, 'b')).toBe(d.notes[1]);
    expect(o.answer).toMatchObject({ recordIds: ['a'], result: { note: { id: 'a', title: 'Plan', listId: 'open', updatedAt: after(o).updatedAt } } });
    // The editor's schema takes it, and it survives being saved and loaded.
    const known = { ...doc, content: doc.content!.filter((n) => n.type !== 'someFutureNode') };
    expect(() => getSchema(createRichTextExtensions('') as never).nodeFromJSON(known).check()).not.toThrow();
    expect(normalizeData(JSON.parse(JSON.stringify(o.data))).notes[0]!.body).toBe(after(o).body);
  });

  it('changes the title on the first line, its marks and the rest of the text untouched', () => {
    const body = rich({ type: 'heading', attrs: { level: 2, id: 'x' }, content: [t('Plan', [{ type: 'italic' }])] }, p(t('Plan of the day')));
    const o = ok(edit(data(note('a', body)), { id: 'a', title: ' Week  plan ' }));
    expect(after(o).title).toBe('Week plan');
    expect(docOf(after(o)).content).toEqual([
      { type: 'heading', attrs: { level: 2, id: 'x' }, content: [t('Week plan', [{ type: 'italic' }])] },
      p(t('Plan of the day')),
    ]);
    expect(shown(o.data)).toMatchObject({ title: 'Week plan', text: '## Week plan\nPlan of the day' });
    expect(ok(edit(data(note('a')), { id: 'a', title: 'Plan' }))).toMatchObject({ undo: null, answer: { result: { unchanged: true } } });
  });

  it('keeps the title the first line when a phrase in that line changes', () => {
    const o = ok(edit(data(note('a')), { id: 'a', replace: { find: 'Plan', with: 'Agenda' } }));
    expect(after(o).title).toBe('Agenda');
    expect(after(o).bodyPlainText!.split('\n')[0]).toBe('Agenda');
  });

  it('leaves a title that is not the first line alone, and renames it without touching the text', () => {
    const d = data(note('a', { title: 'Old name' }));
    const text = d.notes[0]!.body;
    expect(after(ok(edit(d, { id: 'a', appendText: 'more' }))).title).toBe('Old name');
    expect(after(ok(edit(d, { id: 'a', title: 'New' })))).toMatchObject({ title: 'New', body: text });
  });

  it.each([
    ['a picture', { type: 'image', attrs: { src: 'cadence-attachment://i', alt: 'Plan' } }],
    ['a list', { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('Plan'))] }] }],
    ['code', { type: 'codeBlock', content: [t('Plan')] }],
    ['a date', p({ type: 'dateChip', attrs: { label: 'Plan' } })],
  ])('does not rename a note that starts with %s', (_n, first) => {
    const made = rich(first, p(t('text')));
    const title = plainTextFromBodyFields(made).split('\n')[0]!.trim();
    expect(edit(data(note('a', { ...made, title })), { id: 'a', title: 'New' })).toEqual({ ok: false, error: 'title_not_plain' });
  });

  it('puts the title above the first text of an empty note, unless it has none', () => {
    const empty = (title: string) => data(note('a', { title, body: '', bodyFormat: undefined }));
    expect(after(ok(edit(empty('Groceries'), { id: 'a', appendText: 'milk' }))).bodyPlainText).toBe('Groceries\nmilk');
    expect(after(ok(edit(empty('Groceries'), { id: 'a', title: 'Shop' })))).toMatchObject({ title: 'Shop', body: '' });
    expect(after(ok(edit(empty('New note'), { id: 'a', appendText: 'milk' })))).toMatchObject({ title: 'milk', bodyPlainText: 'milk' });
    expect(after(ok(edit(empty('Groceries'), { id: 'a', title: 'Shop', appendText: 'milk' })))).toMatchObject({ title: 'Shop', bodyPlainText: 'Shop\nmilk' });
  });

  it('works on a note from before the rich editor without converting it, and does not rename it', () => {
    const d = data(note('a', { title: '# Plan', body: '# Plan\n\ncall *Dana*\n\n1. x', bodyFormat: undefined }));
    const o = ok(edit(d, { id: 'a', replace: { find: 'Dana', with: 'Ada' }, appendText: '- [ ] pack' }));
    expect(after(o)).toMatchObject({ body: '# Plan\n\ncall *Ada*\n\n1. x\n\n- [ ] pack', title: '# Plan' });
    expect(after(o).bodyFormat).toBeUndefined();
    expect(edit(d, { id: 'a', title: 'New' })).toEqual({ ok: false, error: 'note_unreadable' });
  });

  it('never empties a note', () => {
    expect(edit(data(note('a', { title: 'x', ...rich(p(t('x'))) })), { id: 'a', replace: { find: 'x', with: '' } })).toEqual({ ok: false, error: 'bad_request' });
  });

  it.each([
    ['nothing to change', {}, 'bad_request'],
    ['an empty title', { title: ' ' }, 'bad_request'],
    ['an empty addition', { appendText: ' ' }, 'bad_request'],
    ['half a replacement', { replace: { find: 'x' } as never }, 'bad_request'],
    ['text that is not there', { replace: { find: 'nope', with: 'x' } }, 'not_found'],
    ['text that is there twice', { replace: { find: 'a', with: 'x' } }, 'not_unique'],
    ['an older reading', { title: 'x', updatedAt: '2026-01-01T00:00:00.000Z' }, 'note_changed_since'],
    ['a copied mask', { appendText: 'key ⟦hidden:token#1⟧' }, 'has_mask'],
  ])('refuses %s', (_n, r, error) => {
    expect(edit(data(note('a')), { id: 'a', ...r })).toEqual({ ok: false, error });
  });

  it('brings in no picture, HTML or odd link', () => {
    const o = ok(edit(data(note('a')), { id: 'a', appendText: '![x](cadence-attachment://secret) <img src=x onerror=y> [a](javascript:b)' }));
    expect(after(o).body).not.toMatch(/cadence-attachment|"image"|"link"/);
  });
});

describe('which notes an agent may change', () => {
  const closed = [
    note('shut', { groupId: 'closed' }), note('locked', { locked: true, body: '' }), note('arch', { archived: true }), note('inOld', { groupId: 'old' }), note('hid'),
    note('gone', { groupId: 'no-such-list' }),
  ];
  it('is not said for one it cannot see: closed, locked, archived and hidden answer like missing', () => {
    const d = data(...closed);
    for (const id of [...closed.map((n) => n.id), 'missing']) expect(edit(d, { id, title: 'x' })).toEqual({ ok: false, error: 'not_found' });
  });

  it('needs its own permission: adding notes does not give it, and it does not give adding', () => {
    const d = data(note('a', { groupId: 'addOnly' }), note('u', { groupId: undefined }), note('b'));
    expect(edit(d, { id: 'a', title: 'x' })).toEqual({ ok: false, error: 'read_only' });
    expect(edit(d, { id: 'u', title: 'x' })).toEqual({ ok: false, error: 'read_only' });
    expect(edit(d, { id: 'u', title: 'x' }, { ...grants, write: { ...grants.write!, editUnlistedNotes: true } }).ok).toBe(true);
    expect(writeForAgent(d, grants, { tool: 'add_note', title: 'n', listId: 'open' }, ctx)).toEqual({ ok: false, error: 'read_only' });
    expect(edit(d, { id: 'b', title: 'x' }, { ...grants, write: undefined })).toEqual({ ok: false, error: 'read_only' });
  });

  it('is said in the lists', () => {
    const r = answerAgent(data(), { ...grants, write: { ...grants.write!, editUnlistedNotes: true } }, { tool: 'lists' }).result as { noteLists: object[] };
    expect(r).toMatchObject({ canEditNotesInNoList: true });
    expect(r.noteLists).toEqual([{ id: 'addOnly', name: 'addOnly', notes: 0, canWrite: true }, { id: 'open', name: 'open', notes: 0, canEditNotes: true }]);
  });

  it('comes from the settings only within what is open, and never from older or malformed ones', () => {
    const raw = { ...grants, write: { noteLists: [], unlistedNotes: false, taskLists: [], editNoteLists: ['open', 'closed'], editUnlistedNotes: true } };
    expect(parseAgentGrants(raw).write).toEqual({ noteLists: [], unlistedNotes: false, taskLists: [], editNoteLists: ['open'], editUnlistedNotes: true });
    expect(parseAgentGrants({ ...raw, unlistedNotes: false }).write?.editUnlistedNotes).toBeUndefined();
    expect(parseAgentGrants({ ...grants, write: { noteLists: ['open'], unlistedNotes: false, taskLists: [] } }).write?.editNoteLists).toBeUndefined();
    expect(parseAgentGrants({ ...raw, write: { ...raw.write, editNoteLists: 'open' } }).noteLists).toEqual([]);
    expect(AGENT_WRITES).toContain('edit_note');
  });

  it('is refused while the note is open in the editor or on the desktop', () => {
    const d = data(note('a'));
    const close = registerNoteEditorBusyProbe('a', () => false);
    expect(edit(d, { id: 'a', title: 'x' })).toEqual({ ok: false, error: 'note_in_use' });
    close();
    expect(edit(d, { id: 'a', title: 'x' }, grants, { noteOnDesktop: (id: string) => id === 'a' })).toEqual({ ok: false, error: 'note_in_use' });
    expect(edit(d, { id: 'a', title: 'x' }).ok).toBe(true);
  });
});

describe('hidden values in a note', () => {
  const secret = data(note('a', rich(h('Plan'), p(t('call Dana')), p(t('Password: hunter2')), p(t('bye')))));
  it('are not changed, renamed over or uncovered, and adding stays possible', () => {
    expect(edit(secret, { id: 'a', title: 'New' })).toEqual({ ok: false, error: 'hidden_value' });
    for (const find of ['Password', 'call', 'Plan']) expect(edit(secret, { id: 'a', replace: { find, with: 'x' } })).toEqual({ ok: false, error: 'hidden_value' });
    expect(edit(secret, { id: 'a', replace: { find: 'hunter2', with: 'x' } })).toEqual({ ok: false, error: 'not_found' });
    const o = ok(edit(secret, { id: 'a', appendText: 'more' }));
    expect(JSON.stringify(o.answer)).not.toContain('hunter2');
    expect(hiddenValues(after(o).bodyPlainText!)).toEqual(['hunter2']);
  });
  it('a title that holds one does not come back in the answer', () => {
    const d = data(note('a', { title: 'Password: hunter2', ...rich(h('Password: hunter2'), p(t('x'))) }));
    expect(JSON.stringify(ok(edit(d, { id: 'a', appendText: 'more' })).answer)).not.toContain('hunter2');
  });
});

describe('taking a note edit back', () => {
  const d = data(note('a', rich(...FULL)));
  const o = ok(edit(d, { id: 'a', title: 'New', appendText: 'more' }));
  const undo = parseAgentUndo(JSON.parse(JSON.stringify(o.undo)))!;
  it('puts title and text back exactly, and names no word in the record', () => {
    expect(undoNeedsWords(undo)).toBe(true);
    expect(JSON.stringify(undo)).not.toMatch(/New|more|Plan/);
    const back = undoForAgent(o.data, undo, { words: o.words });
    if (!back.ok) throw new Error(back.error);
    const { updatedAt: _a, ...was } = d.notes[0]!;
    const { updatedAt: _b, ...is } = back.data.notes[0]!;
    expect(is).toEqual(was);
    expect(back.step).toEqual({ from: after(o).updatedAt, to: back.data.notes[0]!.updatedAt });
    // Also after a save and load.
    expect(undoForAgent(normalizeData(JSON.parse(JSON.stringify(o.data))), undo, { words: o.words }).ok).toBe(true);
  });
  it('never replaces what the user wrote since, nor a locked, archived or open note', () => {
    const now = (extra: Partial<Note>) => ({ ...o.data, notes: [{ ...after(o), ...extra }] });
    expect(undoForAgent(now({ title: 'Mine' }), undo, { words: o.words })).toEqual({ ok: false, error: 'changed' });
    expect(undoForAgent(now({ body: 'mine' }), undo, { words: o.words, anyway: true })).toEqual({ ok: false, error: 'changed' });
    expect(undoForAgent(now({ locked: true }), undo, { words: o.words })).toEqual({ ok: false, error: 'changed' });
    expect(undoForAgent(now({ archived: true }), undo, { words: o.words })).toEqual({ ok: false, error: 'gone' });
    expect(undoForAgent(data(), undo, { words: o.words })).toEqual({ ok: false, error: 'gone' });
    expect(undoForAgent(o.data, undo, { words: null })).toEqual({ ok: false, error: 'missing' });
    // Moved or pinned meanwhile: the text is still the agent's, and where it is stays.
    expect(undoForAgent(now({ groupId: 'addOnly', pinned: true }), undo, { words: o.words })).toMatchObject({ ok: true, data: { notes: [{ title: 'Plan', groupId: 'addOnly', pinned: true }] } });
    const close = registerNoteEditorBusyProbe('a', () => false);
    expect(undoForAgent(o.data, undo, { words: o.words })).toEqual({ ok: false, error: 'in_use' });
    close();
  });
  it('an added note the agent edited since is still its own; one the user edited is not', () => {
    const added = { kind: 'added_note', id: 'a', updatedAt: AT } as const;
    const steps = agentSteps([{ undo }], 'a');
    expect(undoForAgent(o.data, added, { steps }).ok).toBe(true);
    expect(undoForAgent({ ...o.data, notes: [{ ...after(o), updatedAt: '2030-01-01T00:00:00.000Z' }] }, added, { steps })).toEqual({ ok: false, error: 'changed' });
  });
  it.each([[{ kind: 'edit_note', id: 'a' }], [{ kind: 'edit_note', id: 1, step: undo && { from: 'a', to: 'b' } }]])('reads no other shape: %j', (raw) => {
    expect(parseAgentUndo(raw)).toBeNull();
  });
});
