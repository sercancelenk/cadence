import { describe, expect, it } from 'vitest';
import { reorderNoteGroup } from '../../core/actions';
import { emptyData, type Note, type NoteGroup, type TodoGroup, type TodoItem } from '../../core/model';
import { agentPlainText } from './plainText';
import { NO_GRANTS, parseAgentGrants, type AgentGrants, type AgentScopeData } from './scope';
import { AGENT_PAGE_CHARS, AGENT_SEARCH_MAX, answerAgent, type AgentRequest } from './view';

const AT = '2026-12-20T09:00:00.000Z';
const NOW = new Date(2026, 11, 24, 12, 0, 0);
const list = (id: string, extra: Partial<NoteGroup> = {}) => ({ id, name: `List ${id}`, sortOrder: 0, createdAt: AT, updatedAt: AT, ...extra }) as NoteGroup;
const note = (id: string, groupId: string | undefined, body: string, extra: Partial<Note> = {}): Note => ({
  id, title: `Note ${id}`, body, bodyFormat: 'markdown', locked: false, groupId, createdAt: AT, updatedAt: AT, ...extra,
});
const task = (id: string, groupId: string, extra: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId, title: `Task ${id}`, status: 'todo', done: false, createdAt: AT, updatedAt: AT, ...extra,
});

/** Every closed record carries this word, so one check covers every way out. */
const X = 'zebrafish';
const data: AgentScopeData = {
  noteGroups: [
    list('parent', { name: X }),
    list('open', { parentId: 'parent' } as Partial<NoteGroup>),
    list('closedChild', { name: X, parentId: 'open' } as Partial<NoteGroup>),
    list('shelf', { name: X, archived: true }),
    list('shelfChild', { name: X, parentId: 'shelf' } as Partial<NoteGroup>),
  ],
  notes: [
    note('n1', 'open', 'kafka compaction\nŞifre: hunter'),
    note('locked', 'open', X, { title: X, locked: true }),
    note('cipher', 'open', X, { title: X, cipher: { ivB64: 'a', cipherB64: 'b' } }),
    note('archived', 'open', X, { title: X, archived: true }),
    note('hiddenNote', 'open', X, { title: X }),
    note('inParent', 'parent', X, { title: X }),
    note('inChild', 'closedChild', X, { title: X }),
    note('inShelf', 'shelfChild', X, { title: X }),
    note('loose', undefined, X, { title: X }),
    note('orphan', 'gone', X, { title: X }),
  ],
  todoGroups: [
    { id: 'work', name: 'Work', createdAt: AT } as unknown as TodoGroup,
    { id: 'home', name: X, createdAt: AT } as unknown as TodoGroup,
    { id: 'old', name: X, archived: true, createdAt: AT } as unknown as TodoGroup,
  ],
  todoItems: [
    task('t1', 'work', { dueAt: new Date(2026, 11, 24, 18).toISOString(), sourceNoteId: X }),
    task('t2', 'work', { dueAt: new Date(2026, 11, 20).toISOString(), planInHub: true, planFocusToday: true }),
    task('t3', 'work', { status: 'done', done: true }),
    task('hiddenTask', 'work', { title: X, dueAt: AT, planInHub: true, planFocusToday: true }),
    task('archivedTask', 'work', { title: X, dueAt: AT, archived: true }),
    task('homeTask', 'home', { title: X, dueAt: AT, planInHub: true, planFocusToday: true }),
    task('oldTask', 'old', { title: X, dueAt: AT }),
  ],
};
const grants: AgentGrants = {
  noteLists: ['open', 'shelfChild', 'gone'],
  unlistedNotes: false,
  taskLists: ['work', 'old'],
  hiddenNotes: ['hiddenNote'],
  hiddenTasks: ['hiddenTask'],
};
const ask = (request: AgentRequest, g = grants, d = data) => answerAgent(d, g, request, NOW);
const ids = (rows: unknown) => (rows as { id: string }[]).map((r) => r.id);

describe('what an agent can reach', () => {
  const closed = [...data.notes.map((n) => n.id), ...data.todoItems.map((t) => t.id)].filter((id) => !['n1', 't1', 't2', 't3'].includes(id));

  it('never shows a word of a closed record, through any tool', () => {
    const requests: AgentRequest[] = [
      { tool: 'lists' }, { tool: 'today' }, { tool: 'tasks', status: 'all' }, { tool: 'search', query: 'n' }, { tool: 'search', query: X },
      ...['n1', 't1', 't2', 't3', ...closed].map((id) => ({ tool: 'read', id }) as const),
    ];
    for (const request of requests) expect(JSON.stringify(ask(request))).not.toContain(X);
    expect(ask({ tool: 'search', query: X }).result).toEqual({ results: [], more: false });
  });

  it('answers a closed record exactly like a missing one', () => {
    const missing = ask({ tool: 'read', id: 'no-such-id' });
    expect(missing.result).toEqual({ error: 'not_found' });
    for (const id of closed) expect(ask({ tool: 'read', id })).toEqual(missing);
    expect(ask({ tool: 'tasks', listId: 'home' })).toEqual(ask({ tool: 'tasks', listId: 'nope' }));
  });

  it('shows nothing without grants, and opens notes in no list only when asked to', () => {
    expect(ask({ tool: 'lists' }, NO_GRANTS).result).toEqual({ noteLists: [], taskLists: [] });
    expect(ask({ tool: 'read', id: 'n1' }, NO_GRANTS).result).toEqual({ error: 'not_found' });
    const loose = { ...grants, unlistedNotes: true };
    expect(ask({ tool: 'read', id: 'loose' }, loose).result).toMatchObject({ id: 'loose', listId: null });
    expect(ask({ tool: 'read', id: 'orphan' }, loose).result).toEqual({ error: 'not_found' });
  });

  it('closes everything when the saved grants are malformed', () => {
    expect(parseAgentGrants(grants)).toEqual(grants);
    for (const bad of [null, 'x', {}, { ...grants, hiddenNotes: undefined }, { ...grants, noteLists: [1] }, { ...grants, unlistedNotes: 1 }]) {
      expect(parseAgentGrants(bad)).toBe(NO_GRANTS);
    }
  });
});

describe('answers', () => {
  it('masks, numbers from 1 in each answer and counts', () => {
    const first = ask({ tool: 'read', id: 'n1' });
    expect(first.result.text).toBe('kafka compaction\nŞifre: ⟦hidden:password#1⟧');
    expect(first).toMatchObject({ hidden: 1, recordIds: ['n1'] });
    expect(ask({ tool: 'read', id: 'n1' })).toEqual(first);
  });

  it('masks title and body together', () => {
    const d = { ...data, notes: [note('w', 'open', 'kahvealtı', { title: 'Wifi şifresi' })] };
    expect(ask({ tool: 'read', id: 'w' }, grants, d).result).toMatchObject({ title: 'Wifi şifresi', text: '⟦hidden:password#1⟧' });
  });

  it('cannot be used to guess a hidden value or to list notes that hide one', () => {
    for (const query of ['hunter', 'hun', 'password', 'hidden']) expect(ask({ tool: 'search', query }).result.results).toEqual([]);
  });

  it('without a query gives the notes changed last, masked and only from open lists; a list narrows it', () => {
    const d = { ...data, notes: [...data.notes, note('n0', 'open', 'older', { updatedAt: '2026-12-01T00:00:00.000Z' })] };
    const latest = ask({ tool: 'search' }, grants, d);
    expect(ids(latest.result.results)).toEqual(['n1', 'n0']);
    expect(latest.recordIds).toEqual(['n1', 'n0']);
    expect(JSON.stringify(latest.result)).not.toMatch(/hunter|zebrafish/);
    expect(ids(ask({ tool: 'search', listId: 'open' }, grants, d).result.results)).toEqual(['n1', 'n0']);
    expect(ids(ask({ tool: 'search', listId: 'work' }, grants, d).result.results).sort()).toEqual(['t1', 't2', 't3']);
    expect(ids(ask({ tool: 'search', listId: 'work', query: 'kafka' }, grants, d).result.results)).toEqual([]);
    for (const listId of ['parent', 'home', 'gone', '']) expect(ask({ tool: 'search', listId }, grants, d).result).toEqual({ error: 'not_found' });
  });

  it('finds Turkish text in either case, newest first, up to the limit', () => {
    const many = Array.from({ length: AGENT_SEARCH_MAX + 1 }, (_, i) => note(`m${i}`, 'open', 'IŞIK İZİ', { updatedAt: `2026-12-${String(i + 1).padStart(2, '0')}` }));
    const { result } = ask({ tool: 'search', query: 'ışık izi' }, grants, { ...data, notes: many });
    expect(ids(result.results)).toHaveLength(AGENT_SEARCH_MAX);
    expect(ids(result.results)[0]).toBe(`m${AGENT_SEARCH_MAX}`);
    expect(result.more).toBe(true);
  });

  it('pages long text without losing any or cutting a mask', () => {
    const body = `${'a '.repeat(AGENT_PAGE_CHARS / 2 - 5)}şifre: kedi\n${'b '.repeat(5_000)}son`;
    const d = { ...data, notes: [note('long', 'open', body)] };
    let text = '';
    let page = 1;
    for (; ; page += 1) {
      const { result } = ask({ tool: 'read', id: 'long', page }, grants, d);
      text += String(result.text);
      expect(String(result.text).split('⟦').length).toBe(String(result.text).split('⟧').length);
      if (!result.more) break;
    }
    expect(page).toBe(3);
    expect(text).toBe(body.replace('kedi', '⟦hidden:password#1⟧'));
    expect(ask({ tool: 'read', id: 'long', page: 9 }, grants, d).result).toEqual({ error: 'bad_request' });
  });

  it('gives tasks by status and date, and today', () => {
    expect(ids(ask({ tool: 'tasks' }).result.tasks)).toEqual(['t1', 't2']);
    expect(ids(ask({ tool: 'tasks', status: 'done', listId: 'work' }).result.tasks)).toEqual(['t3']);
    expect(ids(ask({ tool: 'tasks', dueWithinDays: 0 }).result.tasks)).toEqual(['t1', 't2']);
    const { result, recordIds } = ask({ tool: 'today' });
    expect([ids(result.focus), ids(result.overdue), ids(result.dueToday)]).toEqual([['t2'], ['t2'], ['t1']]);
    expect(recordIds.sort()).toEqual(['t1', 't2']);
  });

  it('refuses malformed requests', () => {
    const bad = [{ tool: 'delete' }, { tool: 'search', query: 1 }, { tool: 'search', listId: 1 }, { tool: 'search', query: ' ' }, { tool: 'read', id: 1 }, { tool: 'read', id: 'n1', page: 0 }, { tool: 'tasks', status: 'x' }, { tool: 'tasks', dueWithinDays: -1 }];
    for (const request of bad) expect(ask(request as unknown as AgentRequest).result).toEqual({ error: 'bad_request' });
  });
});

describe('agentPlainText', () => {
  const p = (text: string, marks?: unknown) => ({ type: 'paragraph', content: [{ type: 'text', text, marks }] });
  const cell = (type: string, text: string) => ({ type, content: [p(text)] });
  const text = (...content: unknown[]) => agentPlainText({ body: JSON.stringify({ type: 'doc', content }), bodyFormat: 'prosemirror' });

  it('keeps cells, code, boxes and link addresses apart, and drops pictures', () => {
    expect(
      text(
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] },
        p('docs', [{ type: 'link', attrs: { href: 'https://x.test/?token=abc' } }]),
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p('ship')] }] },
        { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', 'User'), cell('tableHeader', 'Password')] }, { type: 'tableRow', content: [cell('tableCell', 'a'), cell('tableCell', 'b|c')] }] },
        { type: 'codeBlock', content: [{ type: 'text', text: 'x=1' }] },
        { type: 'image', attrs: { src: 'attachment:1', alt: 'secret alt' } },
      ),
    ).toBe('## Plan\ndocs (https://x.test/?token=abc)\n- [x] ship\n| User | Password |\n| --- | --- |\n| a | b/c |\n```\nx=1\n```\n[image]');
  });

  it('drops pictures from markdown too', () => {
    expect(agentPlainText({ body: 'a ![x](data:image/png;base64,AAAA) b', bodyFormat: 'markdown' })).toBe('a [image] b');
  });
});

describe('list order', () => {
  it('follows the order the user gave the lists, sub-lists under their own list, like the sidebar', () => {
    const groups = [
      list('b', { sortOrder: 1 }),
      list('a', { sortOrder: 0 }),
      list('b2', { sortOrder: 1, parentId: 'b' }),
      list('b1', { sortOrder: 0, parentId: 'b' }),
      list('c', { sortOrder: 2 }),
    ];
    const ordered = (noteGroups: NoteGroup[]) => {
      const all = { noteGroups, notes: [], todoGroups: [], todoItems: [] };
      const open = { ...NO_GRANTS, noteLists: ['a', 'b', 'b1', 'b2', 'c'] };
      return (answerAgent(all, open, { tool: 'lists' }, NOW).result.noteLists as { id: string }[]).map((l) => l.id);
    };
    expect(ordered(groups)).toEqual(['a', 'b', 'b1', 'b2', 'c']);
    const moved = reorderNoteGroup({ ...emptyData(), noteGroups: groups }, 'c', 'a', 'before').noteGroups;
    expect(ordered(moved)).toEqual(['c', 'a', 'b', 'b1', 'b2']);
    // Two lists that name each other as parent are both still there.
    const loop = [list('a', { parentId: 'b' }), list('b', { sortOrder: 1, parentId: 'a' })];
    expect(ordered(loop)).toEqual(['a', 'b']);
    expect(ordered([...groups, ...groups])).toEqual(['a', 'b', 'b1', 'b2', 'c']);
  });
});
