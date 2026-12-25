import { createRequire } from 'node:module';
import { PassThrough, Duplex } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { parseCommand, printable, runCommand, serveCli } = require('./cli.cjs');
const { connectSteps } = require('./setup.cjs');

const app = (over = {}) => ({
  handle: vi.fn(async () => ({ ok: true, result: { noteLists: [], taskLists: [] } })),
  startTerminal: vi.fn(async () => ({ ok: true, token: 'tok' })),
  status: () => 'up',
  ...over,
});
const run = (args: string[], a = app(), terminal = false, token?: string) => runCommand({ args, terminal, token }, a);

describe('cadence command', () => {
  it.each([
    [['today'], { tool: 'today' }],
    [['lists'], { tool: 'lists' }],
    [['search', 'kafka', 'plan'], { tool: 'search', query: 'kafka plan' }],
    [['read', 'id1', '--page', '2'], { tool: 'read', id: 'id1', page: 2 }],
    [['tasks', '--due', '0', '--status', 'done', '--list', 'L'], { tool: 'tasks', dueWithinDays: 0, status: 'done', listId: 'L' }],
  ])('%j', (args, request) => {
    expect(parseCommand(args)).toMatchObject({ request, json: false });
    expect(parseCommand([...args, '--json'])).toMatchObject({ request, json: true });
  });

  it.each([
    [['nope']], [['search']], [['search', ' ']], [['search', 'a'.repeat(201)]], [['read']], [['read', 'a', 'b']],
    [['read', 'a', '--page']], [['read', 'a', '--page', '0']], [['read', 'a', '--page', '1e3']], [['read', 'a', '--status', 'open']],
    [['tasks', 'x']], [['tasks', '--status', 'later']], [['tasks', '--due', '-1']], [['tasks', '--constructor', 'x']], [['today', 'x']],
  ])('refuses %j without asking the app', async (args) => {
    const a = app();
    expect(await run(args, a)).toMatchObject({ exit: 2, out: '' });
    expect(a.handle).not.toHaveBeenCalled();
  });

  it('shows help without a question, and says what went wrong on a refusal', async () => {
    const a = app({ handle: async () => ({ ok: false, error: 'locked' }) });
    expect((await run([], a)).out).toContain('cadence today');
    expect(await run(['today'], a)).toMatchObject({ exit: 1, out: '', err: expect.stringContaining('locked') });
  });

  it('strips terminal controls from text, titles, errors and JSON', async () => {
    const evil = '\u001b]0;own\u0007a\u009b31mb\rc\u2028d';
    const a = app({ handle: async () => ({ ok: true, result: { title: evil, text: evil, more: false, page: 1 } }) });
    for (const r of [await run(['read', 'x'], a), await run(['read', 'x', '--json'], a), await run(['read', evil, evil], a), await run([evil], a)]) {
      expect(r.out + r.err).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028]/);
    }
    const handle = vi.fn(async () => ({ ok: true, result: { results: [], more: false } }));
    await run(['search', evil], app({ handle }));
    expect((handle.mock.calls[0] as any)[1].command).not.toMatch(/[\u0000-\u001f]/);
  });

  it('gives a session token only to a pipe, never to the screen', async () => {
    const a = app();
    expect((await run(['session'], a, true)).out).toBe('');
    expect(a.startTerminal).not.toHaveBeenCalled();
    expect((await run(['session'], a)).out).toBe("export CADENCE_SESSION='tok'\n");
  });

  it('formats every answer', async () => {
    const out = async (args: string[], result: object) => (await run(args, app({ handle: async () => ({ ok: true, result }) }))).out;
    const task = { id: 't1', title: 'Pay', status: 'todo', dueAt: new Date(2026, 11, 24, 18).toISOString(), priority: 'high' };
    expect(await out(['lists'], { noteLists: [{ id: 'n', name: 'Work', notes: 2 }], notesInNoList: 1, taskLists: [] })).toBe('Note lists\n  Work  (2)\n    n\n\nNotes in no list  (1)\n');
    expect(await out(['lists'], { noteLists: [], taskLists: [] })).toBe('No list is open for agents.\n');
    expect(await out(['today'], { focus: [task], overdue: [], dueToday: [], more: false })).toBe('Focus\n[ ] Pay  (due 2026-12-24, high)\n    t1\n');
    expect(await out(['today'], { focus: [], overdue: [], dueToday: [], more: false })).toBe('Nothing for today.\n');
    expect(await out(['tasks'], { tasks: [task], page: 1, more: true })).toContain('--page 2');
    expect(await out(['search', 'a'], { results: [{ type: 'note', id: 'n1', title: '', snippet: 'a\nb', updatedAt: '' }], more: true })).toBe('Note: Untitled\n    n1\n    a b\n\nThere is more.\n');
  });

  function connection() {
    const toApp = new PassThrough();
    const fromApp = new PassThrough();
    const stream = Duplex.from({ readable: toApp, writable: fromApp });
    let out = '';
    fromApp.on('data', (d) => (out += d));
    return { toApp, stream, answer: () => vi.waitFor(() => (expect(out).toContain('\n'), JSON.parse(out))) };
  }

  it('takes one command per connection, in pieces, and ignores what follows', async () => {
    const c = connection();
    const a = app();
    serveCli({ stream: c.stream, app: a });
    c.toApp.write('{"v":1,"args":["li');
    c.toApp.write('sts"],"session":"abc","terminal":true}\n{"v":1,"args":["today"]}\n');
    expect(await c.answer()).toMatchObject({ exit: 0 });
    expect(a.handle).toHaveBeenCalledTimes(1);
    expect(a.handle).toHaveBeenCalledWith({ tool: 'lists' }, { command: 'lists', terminalToken: 'abc' });
  });

  it('ignores a session token when the output does not go to a screen, and puts no words of the caller in a question', async () => {
    const a = { ...app(), handle: vi.fn(async () => ({ ok: true, result: { results: [] } })) };
    await runCommand({ args: ['search', 'ada'], token: 'abc', terminal: false }, a);
    expect(a.handle).toHaveBeenCalledWith({ tool: 'search', query: 'ada' }, { command: 'search', terminalToken: undefined });
    expect(printable('a\u202eb\u2066c\u2028')).toBe('abc');
  });

  it.each(['x\n', '{"v":2,"args":[]}\n', '{"v":1,"args":[1]}\n', 'a'.repeat(70_000)])('refuses what is not a command', async (line) => {
    const c = connection();
    serveCli({ stream: c.stream, app: app() });
    c.toApp.write(line);
    expect(await c.answer()).toMatchObject({ exit: 2 });
  });

  it('drops a connection that sends nothing', async () => {
    const c = connection();
    serveCli({ stream: c.stream, app: app(), timeoutMs: 20 });
    await vi.waitFor(() => expect(c.stream.destroyed).toBe(true));
  });
});

describe('connectSteps', () => {
  const base = { name: 'cadence', helperPath: "/A pp's/h", clientFile: '/d/c.json', dataDir: '/Users/x/Library/Cadence' };
  it('quotes paths for the shell and uses JSON where a client wants it', () => {
    const text = (kind: string, step = 0) => connectSteps({ ...base, kind }).steps[step].text;
    const run = `'/A pp'\\''s/h' mcp '/d/c.json'`;
    expect(text('claude-code')).toBe(`claude mcp add --scope user cadence -- ${run}`);
    expect(text('codex')).toContain('[mcp_servers.cadence]\ncommand = "');
    expect(text('codex', 1)).toBe(`codex mcp add cadence -- ${run}`);
    expect(text('opencode')).toBe(`opencode mcp add cadence --global -- ${run}`);
    expect(JSON.parse(text('cursor'))).toEqual({ mcpServers: { cadence: { command: base.helperPath, args: ['mcp', '/d/c.json'] } } });
    expect(JSON.parse(connectSteps({ ...base, kind: 'claude-code' }).steps[1].text).permissions.deny[0]).toBe('Read(//Users/x/Library/Cadence/**)');
  });
});
