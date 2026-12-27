import { describe, expect, it } from 'vitest';
import { emptyData, type AppData, type TodoGroup, type TodoItem } from '../../core/model';
import type { RichTextDoc } from '../richText';
import { registerTodoEditorBusy } from '../todoEditorBusy';
import { replaceInBody } from './bodyEdit';
import { hiddenValues } from './mask';
import { agentNoteBody, agentTaskBody } from './noteBody';
import type { AgentGrants } from './scope';
import { answerAgent } from './view';
import { undoForAgent, writeForAgent, type AgentWriteRequest } from './write';

const AT = '2026-12-20T09:00:00.000Z';
const task = (id: string, groupId: string, extra: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId, title: `Task ${id}`, status: 'todo', done: false, createdAt: AT, updatedAt: AT, ...extra,
});
const data = (...items: TodoItem[]): AppData => ({
  ...emptyData(),
  todoGroups: ['work', 'readOnly', 'closed'].map((id) => ({ id, name: id, sortOrder: 0, createdAt: AT }) as unknown as TodoGroup),
  todoItems: items,
});
const grants: AgentGrants = {
  noteLists: [], unlistedNotes: false, taskLists: ['work', 'readOnly'], hiddenNotes: [], hiddenTasks: ['hid'],
  write: { noteLists: [], unlistedNotes: false, taskLists: ['work'] },
};
const ctx = { now: new Date(), newId: '00000000-0000-4000-8000-000000000001', noteBody: agentNoteBody, taskBody: agentTaskBody };
type Edit = Omit<Extract<AgentWriteRequest, { tool: 'edit_task' }>, 'tool' | 'updatedAt'> & { updatedAt?: string };
const edit = (d: AppData, r: Edit) => writeForAgent(d, grants, { tool: 'edit_task', updatedAt: AT, ...r }, ctx);
const ok = (o: ReturnType<typeof edit>) => {
  if (!o.ok) throw new Error(o.error);
  return o;
};
const rich = (...content: RichTextDoc[]) => ({ body: JSON.stringify({ type: 'doc', content }), bodyFormat: 'prosemirror' as const });
const p = (...content: RichTextDoc[]): RichTextDoc => ({ type: 'paragraph', content });
const t = (text: string, marks?: RichTextDoc['marks']): RichTextDoc => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const docOf = (item: TodoItem | undefined) => JSON.parse(item!.body!) as RichTextDoc;
const after = (o: ReturnType<typeof ok>, id = 'a') => o.data.todoItems.find((x) => x.id === id)!;
const shown = (d: AppData, id = 'a') => answerAgent(d, grants, { tool: 'read', id }).result as { title: string; text: string; updatedAt: string };

/** A body with every kind of node an agent must never lose. */
const FULL = [
  { type: 'heading', attrs: { level: 2 }, content: [t('Plan')] },
  p(t('Meet '), t('Dana', [{ type: 'bold' }]), t(' at five, see '), t('the doc', [{ type: 'link', attrs: { href: 'https://docs.test/a' } }])),
  { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('Name'))] }, { type: 'tableHeader', content: [p(t('Room'))] }] }, { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('Ada'))] }, { type: 'tableCell', content: [p(t('B12'))] }] }] },
  { type: 'image', attrs: { src: 'cadence-attachment://img-1', alt: 'whiteboard' } },
  { type: 'image', attrs: { src: 'cadence-attachment://note-x-file-abcdefgh12', alt: 'contract.pdf', title: '2 MB', extra: { kept: [1, 2] } } },
  { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(t('book room'))] }] },
  { type: 'someFutureNode', attrs: { x: 1 } },
] satisfies RichTextDoc[];

describe('editing a task', () => {
  it('changes title, due date and priority, and clears them with null', () => {
    const d = data(task('a', 'work', { dueAt: '2026-12-21T11:00:00.000Z', priority: 'high' }));
    const o = ok(edit(d, { id: 'a', title: '  New  title ', due: '2026-12-24', priority: 'low' }));
    expect(after(o)).toMatchObject({ title: 'New title', priority: 'low' });
    expect(after(o).dueAt).not.toBe('2026-12-21T11:00:00.000Z');
    expect(o.undo).toMatchObject({ kind: 'edit', fields: ['title', 'due', 'priority'], before: { priority: 'high' }, after: { priority: 'low' } });
    expect(o.words).toEqual({ title: { before: 'Task a', after: 'New title' } });
    const cleared = ok(edit(d, { id: 'a', due: null, priority: null }));
    expect(after(cleared).dueAt).toBeUndefined();
    expect(after(cleared).priority).toBeUndefined();
    expect(cleared.words).toBeUndefined();
    // Nothing that is not the task moved.
    expect(o.data.todoGroups).toBe(d.todoGroups);
  });

  it('needs a change, a known task and the updatedAt it read', () => {
    const d = data(task('a', 'work'), task('r', 'readOnly'), task('c', 'closed'), task('hid', 'work'));
    expect(edit(d, { id: 'a' })).toEqual({ ok: false, error: 'bad_request' });
    expect(edit(d, { id: 'a', title: 'x', updatedAt: '2026-12-20T09:00:01.000Z' })).toEqual({ ok: false, error: 'changed_since' });
    expect(edit(d, { id: 'r', title: 'x' })).toEqual({ ok: false, error: 'read_only' });
    for (const id of ['c', 'hid', 'gone']) expect(edit(d, { id, title: 'x' })).toEqual({ ok: false, error: 'not_found' });
    expect(edit(d, { id: 'a', title: 'Task a' })).toMatchObject({ ok: true, undo: null, answer: { result: { unchanged: true } } });
    expect(shown(d).updatedAt).toBe(AT);
  });

  it('waits while the task is open for editing', () => {
    const d = data(task('a', 'work'));
    const done = registerTodoEditorBusy('a');
    expect(edit(d, { id: 'a', title: 'x' })).toEqual({ ok: false, error: 'in_use' });
    done();
    expect(edit(d, { id: 'a', title: 'x' }).ok).toBe(true);
  });

  it('refuses masks in what it is given, and leaves a title that holds a hidden value', () => {
    const d = data(task('a', 'work', { title: 'Router password: hunter2abc' }), task('b', 'work'));
    expect(edit(d, { id: 'b', title: 'x ⟦hidden:password#1⟧' })).toEqual({ ok: false, error: 'has_mask' });
    expect(edit(d, { id: 'b', appendDetails: 'pw ⟦hidden:password#1⟧' })).toEqual({ ok: false, error: 'has_mask' });
    expect(edit(d, { id: 'a', title: 'Router' })).toEqual({ ok: false, error: 'hidden_value' });
    // Its date can still change.
    expect(edit(d, { id: 'a', due: '2026-12-24' }).ok).toBe(true);
  });

  it('does not show a hidden value by renaming the title over it', () => {
    const d = data(task('a', 'work', { title: 'Wifi şifresi', ...agentTaskBody('kahve1923') }));
    expect(shown(d).text).toContain('⟦hidden:password');
    expect(edit(d, { id: 'a', title: 'Ofis internet bilgisi' })).toEqual({ ok: false, error: 'hidden_value' });
    // Not even when the value would stay hidden: which names do that says something about it.
    expect(edit(d, { id: 'a', title: 'Wifi şifresi (ofis)' })).toEqual({ ok: false, error: 'hidden_value' });
    expect(edit(d, { id: 'a', priority: 'low', appendDetails: 'Ask Ada' }).ok).toBe(true);
  });

  it('does not show a hidden value by changing the phrase above it', () => {
    const d = data(task('a', 'work', { ...rich(p(t('Wifi şifresi')), p(t('kahve1923')), p(t('Ask Ada'))) }));
    expect(edit(d, { id: 'a', replace: { find: 'Wifi şifresi', with: 'Ofis bilgisi' } })).toEqual({ ok: false, error: 'hidden_value' });
    expect(edit(d, { id: 'a', replace: { find: 'Ask Ada', with: 'Ask Bo' } }).ok).toBe(true);
  });

  it('gives one answer for every change over or beside a mask, whatever the hidden value is', () => {
    const titles = ['api key:', 'password -', 'password', 'x', 'Password now:'];
    for (const secret of ['hunter2', 'two words', 'abc,def1', 'kahvekahve', 'abc']) {
      for (const bodyFormat of ['markdown', 'prosemirror'] as const) {
        const line = `note, password: ${secret}`;
        const body = bodyFormat === 'markdown' ? { body: `Intro\n\n${line}\n\nBelow it`, bodyFormat } : rich(p(t('Intro')), p(t(line)), p(t('Below it')));
        const d = data(task('a', 'work', { title: 'Router', ...body }));
        expect(shown(d).text).not.toContain(secret);
        for (const by of titles) {
          expect(edit(d, { id: 'a', replace: { find: 'password:', with: by } }), `${secret} ${by}`).toEqual({ ok: false, error: 'hidden_value' });
          expect(edit(d, { id: 'a', replace: { find: 'Intro', with: by } }), `${secret} ${by}`).toEqual({ ok: false, error: 'hidden_value' });
          expect(edit(d, { id: 'a', title: by }), `${secret} ${by}`).toEqual({ ok: false, error: 'hidden_value' });
        }
        expect(edit(d, { id: 'a', replace: { find: 'Below it', with: 'After it' } }).ok).toBe(true);
      }
    }
  });

  it('cannot be used to guess a hidden value', () => {
    const d = data(task('a', 'work', { ...rich(p(t('password: kahve1923')), p(t('see you'))) }));
    const guess = (find: string) => edit(d, { id: 'a', replace: { find, with: 'x' } });
    expect(guess('kahve1923')).toEqual(guess('kahve1924'));
    expect(guess('kahve1923')).toEqual({ ok: false, error: 'not_found' });
    expect(guess('kahve')).toEqual(guess('nothere'));
    // A phrase seen once, below the hidden value, is changed where it is seen, whether or not the hidden value has it too.
    const twice = data(task('a', 'work', { ...rich(p(t('password: abc123xyz')), p(t('code abc'))) }));
    const changed = ok(edit(twice, { id: 'a', replace: { find: 'abc', with: 'def' } }));
    expect(docOf(after(changed))).toEqual({ type: 'doc', content: [p(t('password: abc123xyz')), p(t('code def'))] });
    const once = data(task('a', 'work', { ...rich(p(t('password: zzz123xyz')), p(t('code abc'))) }));
    expect(edit(once, { id: 'a', replace: { find: 'abc', with: 'def' } }).ok).toBe(true);
  });

  it('changes one phrase and keeps every other node exactly, marks included', () => {
    const d = data(task('a', 'work', rich(...FULL)));
    const o = ok(edit(d, { id: 'a', replace: { find: 'Dana at', with: 'Ali by' } }));
    const doc = docOf(after(o));
    expect(doc.content!.filter((_n, i) => i !== 1)).toEqual(FULL.filter((_n, i) => i !== 1));
    expect(doc.content![1]).toEqual(p(t('Meet '), t('Ali by', [{ type: 'bold' }]), t(' five, see '), t('the doc', [{ type: 'link', attrs: { href: 'https://docs.test/a' } }])));
    expect(after(o).bodyFormat).toBe('prosemirror');
    expect(o.words?.details?.before).toEqual({ body: d.todoItems[0]!.body, bodyFormat: 'prosemirror', bodyPlainText: undefined });
    // Inside a table cell too.
    const table = FULL[2] as RichTextDoc;
    const [head, row] = table.content as [RichTextDoc, RichTextDoc];
    expect(docOf(after(ok(edit(d, { id: 'a', replace: { find: 'B12', with: 'C3' } })))).content![2]).toEqual({
      ...table,
      content: [head, { type: 'tableRow', content: [row.content![0], { type: 'tableCell', content: [p(t('C3'))] }] }],
    });
  });

  it('never touches a link address, a picture, a file or what is shown only as a mark', () => {
    const d = data(task('a', 'work', rich(...FULL)));
    for (const find of ['https://docs.test/a', '[image]', '[file]', 'contract', '| Name', '- [x]', 'docs.test']) {
      expect(edit(d, { id: 'a', replace: { find, with: 'x' } }), find).toEqual({ ok: false, error: 'not_found' });
    }
    expect(edit(d, { id: 'a', replace: { find: 'a', with: 'x' } })).toEqual({ ok: false, error: 'not_unique' });
    expect(edit(d, { id: 'a', replace: { find: 'line\nbreak', with: 'x' } })).toEqual({ ok: false, error: 'bad_request' });
  });

  it('adds at the end and keeps what was there, object for object', () => {
    const d = data(task('a', 'work', rich(...FULL)));
    const o = ok(edit(d, { id: 'a', appendDetails: '## Next\n\n- [ ] call Dana\n\n![x](cadence-attachment://other)' }));
    const doc = docOf(after(o));
    expect(doc.content!.slice(0, FULL.length)).toEqual(FULL);
    expect(JSON.stringify(doc.content!.slice(FULL.length))).not.toContain('cadence-attachment');
    expect(shown(o.data).text).toContain('## Next');
    // On a task without details.
    const empty = ok(edit(data(task('a', 'work')), { id: 'a', appendDetails: 'hello' }));
    expect(after(empty)).toMatchObject({ bodyFormat: 'prosemirror', bodyPlainText: 'hello' });
  });

  it('edits legacy markdown as text, without converting it', () => {
    const md = '## Old\n\nCall **Dana** about [the doc](https://docs.test/a)\n\n![pic](cadence-attachment://img-1)\n\n| a | b |\n|---|---|\n| 1 | 2 |';
    const d = data(task('a', 'work', { body: md }));
    const o = ok(edit(d, { id: 'a', replace: { find: 'Dana', with: 'Ali' } }));
    expect(after(o).body).toBe(md.replace('Dana', 'Ali'));
    expect(after(o).bodyFormat).toBeUndefined();
    expect(edit(d, { id: 'a', replace: { find: 'docs.test', with: 'evil.test' } })).toEqual({ ok: false, error: 'not_found' });
    const added = ok(edit(d, { id: 'a', appendDetails: 'More <b>x</b> ![p](cadence-attachment://z) [l](file:///etc)' }));
    expect(after(added).body).toBe(`${md}\n\nMore x p [l]`);
  });

  it('a changed phrase in legacy markdown adds no picture, HTML, unsafe link or fence, also not in two steps', () => {
    const md = 'Call Dana about it\n\n| a | b |\n|---|---|\n| one | 2 |\n\nsee ](cadence-attachment://img-9) and [x](https://a.test) end';
    const d = data(task('a', 'work', { body: md }));
    for (const by of ['![p](cadence-attachment://z)', '<b>x', '<!-- ', '</div', '[l](javascript:alert(1))', '[l]( file:///etc)', '![p']) {
      expect(edit(d, { id: 'a', replace: { find: 'about', with: by } }), by).toEqual({ ok: false, error: 'bad_request' });
    }
    for (const by of ['```', '~~~ x', '[ref]: https://a.test']) {
      expect(edit(d, { id: 'a', replace: { find: 'Call', with: by } }), by).toEqual({ ok: false, error: 'bad_request' });
    }
    expect(edit(d, { id: 'a', replace: { find: 'one', with: 'x | y' } })).toEqual({ ok: false, error: 'bad_request' });
    expect(edit(d, { id: 'a', replace: { find: 'see', with: '![x' } })).toEqual({ ok: false, error: 'bad_request' });
    // Characters nobody sees are left out; ordinary text and a safe link go in as they are.
    const o = ok(edit(d, { id: 'a', replace: { find: 'about', with: 'a\u202eb < 5 [doc](https://b.test)' } }));
    expect(after(o).body).toBe(md.replace('about', 'ab < 5 [doc](https://b.test)'));
    expect(after(ok(edit(d, { id: 'a', appendDetails: 'x <!-- y' }))).body).toBe(`${md}\n\nx &lt;!-- y`);
  });

  it('refuses details it cannot read as the agent did, but still changes the title', () => {
    const d = data(task('a', 'work', { body: 'not json', bodyFormat: 'prosemirror' }));
    expect(edit(d, { id: 'a', appendDetails: 'x' })).toEqual({ ok: false, error: 'unreadable' });
    expect(edit(d, { id: 'a', replace: { find: 'not', with: 'x' } })).toEqual({ ok: false, error: 'unreadable' });
    expect(edit(d, { id: 'a', title: 'y' }).ok).toBe(true);
    const stale = data(task('a', 'work', { body: 'raw text', bodyPlainText: 'something else' }));
    expect(edit(stale, { id: 'a', appendDetails: 'x' })).toEqual({ ok: false, error: 'unreadable' });
  });

  it('is undone exactly, only while it is as the agent left it, and only with its words', () => {
    const d = data(task('a', 'work', { ...rich(...FULL), priority: 'high' }));
    const o = ok(edit(d, { id: 'a', title: 'Renamed', priority: 'low', replace: { find: 'Dana', with: 'Ali' } }));
    const back = undoForAgent(o.data, o.undo!, { words: o.words });
    if (!back.ok) throw new Error(back.error);
    const restored = back.data.todoItems[0]!;
    expect(restored).toMatchObject({ title: 'Task a', priority: 'high', body: d.todoItems[0]!.body, bodyFormat: 'prosemirror' });
    expect(undoForAgent(o.data, o.undo!, { words: null })).toEqual({ ok: false, error: 'missing' });
    const touched = { ...o.data, todoItems: o.data.todoItems.map((x) => ({ ...x, title: 'User renamed' })) };
    expect(undoForAgent(touched, o.undo!, { words: o.words })).toEqual({ ok: false, error: 'changed' });
    const priority = ok(edit(d, { id: 'a', priority: 'low' }));
    expect(undoForAgent(priority.data, priority.undo!).ok).toBe(true);
  });
});

describe('the place a phrase is found', () => {
  it('is the same answer for a phrase that is not there and one only inside something hidden', () => {
    const record = { title: 'x', ...rich(p(t('token: ghp_abcdefghijklmnopqrstuvwxyz0123'))) };
    expect(replaceInBody(record, 'ghp_abc', 'y')).toEqual(replaceInBody(record, 'nope', 'y'));
  });
  it('hidden values are compared as written', () => {
    expect(hiddenValues('Wifi şifresi\nkahve1923')).toEqual(['kahve1923']);
    expect(hiddenValues('Ofis bilgisi\nkahve1923')).toEqual([]);
  });
});
