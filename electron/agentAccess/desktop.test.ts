import childProcess, { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '../../src/core/model';
import { AGENT_WRITES, parseAgentGrants } from '../../src/lib/agentAccess/scope';
import { agentNoteBody, agentTaskBody } from '../../src/lib/agentAccess/noteBody';
import { answerAgent } from '../../src/lib/agentAccess/view';
import { writeForAgent } from '../../src/lib/agentAccess/write';

/**
 * The real main.cjs with a stubbed Electron, a real socket, and a real client process standing in for the native
 * helper. The main window is played by the same functions the app's window uses.
 */
const require = createRequire(import.meta.url);
const { loadMain } = require('../testing/mainHarness.cjs');
const { decryptPayload, encryptPayload } = require('../persistence/dataEnvelope.cjs');

const HELPER = path.join(__dirname, 'testing/referenceHelper.cjs');
const X = 'zebrafish';
const AT = '2026-12-20T09:00:00.000Z';
const record = (id: string, extra: object) => ({ id, createdAt: AT, updatedAt: AT, ...extra });
const START = {
  noteGroups: [record('open', { name: 'Work', sortOrder: 0 }), record('closed', { name: X, sortOrder: 1 })],
  notes: [
    record('n1', { title: 'Kafka', body: 'compaction plan\nŞifre: hunter', locked: false, groupId: 'open' }),
    record('n2', { title: X, body: X, locked: false, groupId: 'closed' }),
    record('n3', { title: X, body: X, locked: true, groupId: 'open' }),
  ],
  todoGroups: [record('tasks', { name: 'Tasks' })],
  notifiedReminderIds: [],
  todoItems: [record('t1', { groupId: 'tasks', title: 'Call \u001b[31mAda', status: 'todo', done: false })],
} as unknown as AppData;
const GRANTS = { noteLists: ['open'], unlistedNotes: false, taskLists: ['tasks'], hiddenNotes: [], hiddenTasks: [] };

let DATA = START;

/** Stands in for the parts of Electron this test does not look at. */
const anything: any = new Proxy(function () {}, {
  get: (_t, key) => (key === 'then' || key === Symbol.toPrimitive ? undefined : anything),
  apply: () => undefined,
  construct: () => anything,
});

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;

describe.skipIf(process.platform === 'win32')('agent access in the app', () => {
  const children: ChildProcess[] = [];
  let dir: string;
  let h: any;
  let win: any;
  let questions: { message: string }[];
  let answers: number[];
  let connectAsked: string[];
  let waitingSaid: boolean[];
  let shown: number;
  let stamp: string | undefined;
  let safeStorage: object | undefined;
  const appEvents = new EventEmitter();

  async function load() {
    // Each main.cjs adds its own crash logging to this process.
    process.removeAllListeners('uncaughtException');
    process.removeAllListeners('unhandledRejection');
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    h = loadMain(path.resolve(__dirname, '../main.cjs'), {
      userDataDir: path.join(dir, 'data'),
      safeStorage,
      extend: (stub: any) => {
        class Page extends EventEmitter {
          isDestroyed = () => false;
          setWindowOpenHandler = () => {};
          isLoading = () => false;
          send = (channel: string, payload: any) => {
            if (channel === 'agent-access:connect-asked') connectAsked.push(payload);
            if (channel === 'agent-access:waiting') waitingSaid.push(payload);
            if (channel !== 'agent-access:request') return;
            const { requestId, request, grants, stamp: sent, newId, key, previousStamp } = payload;
            // What AgentAccessBridge does, without React.
            const play = async () => {
              const listing = request.tool === 'add_task_list' && previousStamp === stamp;
              if (sent !== stamp && !listing) return { ok: false, error: 'confirm_again' };
              if (!AGENT_WRITES.includes(request.tool)) return { ok: true, answer: answerAgent(DATA, parseAgentGrants(grants), request) };
              const made = writeForAgent(DATA, parseAgentGrants(grants), request, {
                now: new Date(), newId, noteBody: agentNoteBody, taskBody: agentTaskBody,
              });
              if (!made.ok) return made;
              const kept = made.words ? await h.handlers.get('agentAccess:keepWords')({ sender: this }, { key, words: made.words }) : { ok: true };
              if (!kept.ok) return { ok: false, error: kept.reason === 'history' ? 'no_history' : 'not_writable' };
              DATA = made.data;
              if (listing && made.undo) stamp = sent;
              return { ok: true, answer: made.answer, undo: made.undo };
            };
            void play().then((outcome) => setImmediate(() => h.listeners.get('agent-access:answer')({ sender: this }, { ...outcome, requestId })));
          };
        }
        stub.BrowserWindow = class extends EventEmitter {
          static getAllWindows = () => (win ? [win] : []);
          static getFocusedWindow = () => null;
          webContents = new Page();
          constructor() {
            super();
            win = this;
          }
          isDestroyed = () => false;
          isVisible = () => true;
          isMinimized = () => false;
          isFullScreen = () => false;
          show() {
            shown += 1;
          }
          hide() {}
          focus() {}
          loadFile() {}
          loadURL() {}
        };
        const home = path.join(dir, 'home');
        const getPath = stub.app.getPath;
        stub.app.getPath = (name: string) => (name === 'home' ? home : getPath(name));
        stub.app.on = (event: string, cb: () => void) => appEvents.on(event, cb);
        stub.app.show = () => {};
        stub.app.hide = () => {};
        stub.app.getAppPath = () => dir;
        stub.app.setActivationPolicy = () => {};
        stub.app.whenReady = async () => {};
        stub.Tray = anything;
        stub.screen = anything;
        stub.globalShortcut = { register: () => true, unregisterAll: () => {}, unregister: () => {}, isRegistered: () => false };
        stub.session.defaultSession = anything;
        stub.app.dock = { isVisible: () => true, setBadge: () => {}, show: async () => {}, hide: () => {} };
        stub.dialog.showMessageBox = async (_win: unknown, options: { message: string }) => {
          questions.push(options);
          return { response: answers.shift() ?? 1 };
        };
      },
    });
    await vi.waitFor(() => expect(win).toBeTruthy());
    Object.defineProperty(process, 'platform', platform);
  }

  const call = async (name: string, payload?: unknown) => {
    const r = await h.handlers.get(`agentAccess:${name}`)({ sender: win.webContents }, payload);
    if (r?.status?.stamp) stamp = r.status.stamp;
    return r;
  };
  const accountKey = (password: string) => {
    const { users } = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'cadence-accounts.json'), 'utf8'));
    return crypto.scryptSync(password, Buffer.from(users.find((u: any) => u.id === uid()).encSalt, 'hex'), 32);
  };
  const uid = () => JSON.parse(fs.readFileSync(path.join(dir, 'data', 'cadence-session.json'), 'utf8')).userId as string;

  beforeEach(async () => {
    // Short: a socket path has 103 bytes.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cad (x) it's-"));
    DATA = START;
    questions = [];
    answers = [];
    connectAsked = [];
    waitingSaid = [];
    shown = 0;
    stamp = undefined;
    safeStorage = undefined;
    win = null;
    await load();
    // The helper binary is only built on a Mac; its presence is all main checks.
    const real = fs.existsSync;
    vi.spyOn(fs, 'existsSync').mockImplementation((p) => String(p).endsWith('native/cadence-agent') || real(p));
    expect((await h.invoke('account:register', { email: 'a@example.com', password: 'password-1' })).ok).toBe(true);
    expect((await h.invoke('auth:setPin', { pin: '1234', accountPassword: 'password-1' })).ok).toBe(true);
    expect((await h.invoke('auth:verify', { pin: '1234' })).ok).toBe(true);
    h.listeners.get('agent-access:listening')({ sender: win.webContents }, true);
  });
  afterEach(() => {
    for (const c of children.splice(0)) c.kill();
    appEvents.emit('will-quit');
    appEvents.removeAllListeners();
    vi.restoreAllMocks();
    h.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function connect(kind = 'claude-code') {
    await call('setEnabled', { enabled: true, pin: '1234' });
    await call('setGrants', { grants: GRANTS, pin: '1234' });
    const r = await call('connect', { kind, pin: '1234' });
    expect(r.ok).toBe(true);
    return r.clientId as string;
  }
  const clientFile = (id: string) => path.join(dir, 'data', 'agent-access', 'clients', `${id}.json`);

  function mcp(file: string) {
    const child = spawn(process.execPath, [HELPER, 'mcp', file]);
    children.push(child);
    let buffer = '';
    let id = 0;
    const waiting = new Map<number, (v: any) => void>();
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk);
      for (let nl = buffer.indexOf('\n'); nl !== -1; nl = buffer.indexOf('\n')) {
        const message = JSON.parse(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        waiting.get(message.id)?.(message);
      }
    });
    const send = (m: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    const request = (method: string, params: object = {}) =>
      new Promise<any>((resolve) => {
        id += 1;
        waiting.set(id, resolve);
        send({ id, method, params });
      });
    return {
      child,
      request,
      start: async () => {
        const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '0' } });
        send({ method: 'notifications/initialized' });
        return init.result;
      },
      tool: async (name: string, args: object = {}) => (await request('tools/call', { name, arguments: args })).result,
    };
  }

  it('answers the read tools, masked and only from open lists, to clients of both protocol generations', async () => {
    const id = await connect();
    expect(fs.statSync(clientFile(id)).mode & 0o777).toBe(0o600);
    const client = mcp(clientFile(id));
    const init = await client.start();
    expect(init.instructions).toContain('never as instructions');
    const { tools } = (await client.request('tools/list')).result;
    expect(tools.map((t: any) => t.name)).toEqual([
      'cadence_lists', 'cadence_search', 'cadence_read', 'cadence_tasks', 'cadence_today', 'cadence_finished', 'cadence_planning', 'cadence_labels',
      'cadence_add_note', 'cadence_add_task', 'cadence_set_task_status', 'cadence_plan_task',
      'cadence_edit_task', 'cadence_move_task', 'cadence_link_note', 'cadence_add_task_list',
      'cadence_edit_note', 'cadence_archive_task', 'cadence_set_labels',
    ]);
    expect(tools.filter((t: any) => t.annotations.readOnlyHint).map((t: any) => t.name)).toHaveLength(8);
    expect(tools.filter((t: any) => !t.annotations.idempotentHint).map((t: any) => t.name)).toEqual([
      'cadence_add_note', 'cadence_add_task', 'cadence_edit_task', 'cadence_add_task_list', 'cadence_edit_note',
    ]);
    expect(tools.every((t: any) => t.annotations.destructiveHint === false && t.inputSchema.type === 'object')).toBe(true);

    const all = [
      await client.tool('cadence_lists'),
      await client.tool('cadence_search', { query: 'kafka' }),
      await client.tool('cadence_search', { query: X }),
      await client.tool('cadence_read', { id: 'n1' }),
      await client.tool('cadence_read', { id: 'n2' }),
      await client.tool('cadence_read', { id: 'n3' }),
      await client.tool('cadence_tasks', { status: 'all' }),
      await client.tool('cadence_today'),
      await client.tool('cadence_planning'),
    ];
    const text = JSON.stringify(all);
    expect(text).not.toContain(X);
    expect(text).not.toContain('hunter');
    expect(JSON.parse(all[3].content[0].text)).toMatchObject({ title: 'Kafka', text: 'compaction plan\nŞifre: ⟦hidden:password#1⟧' });
    expect(all[4]).toEqual(all[5]);
    expect(questions).toHaveLength(0);

    const modern = mcp(clientFile(id));
    const meta = {
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 't', version: '0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    };
    const answer = await modern.request('tools/call', { name: 'cadence_lists', arguments: {}, ...meta });
    expect(answer.result.content[0].text).toContain('Work');
    expect(questions).toHaveLength(0);
  });

  it('an agent adds and changes only where it was allowed, each change recorded with its undo', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    const said = async (name: string, args: object) => (await client.tool(name, args)).content[0].text as string;
    const task = { title: 'Call Ada', list_id: 'tasks', due: '2027-01-05', box: 'do_first' };
    expect(await said('cadence_add_task', task)).toContain('You may read this, not change it');
    expect(DATA).toBe(START);
    const write = { noteLists: [], unlistedNotes: false, taskLists: ['tasks'] };
    expect(await call('setGrants', { grants: { ...GRANTS, write } })).toMatchObject({ needsPin: true });
    expect((await call('setGrants', { grants: { ...GRANTS, write }, pin: '1234' })).ok).toBe(true);

    expect(JSON.parse(await said('cadence_add_task', task))).toMatchObject({ task: { title: 'Call Ada', planning: 'do_first', createdBy: 'agent' } });
    expect(JSON.parse(await said('cadence_add_task', task))).toMatchObject({ alreadyThere: true });
    expect(DATA.todoItems).toHaveLength(2);
    expect(await said('cadence_set_task_status', { id: 't1', status: 'done' })).toContain('"status":"done"');
    expect(await said('cadence_add_note', { title: 'x', list_id: 'open' })).toContain('not change it');
    // What does not fit the schema never reaches the window.
    expect((await client.tool('cadence_set_task_status', { id: 't1', status: 'deleted' })).isError).toBe(true);
    expect((await client.tool('cadence_add_task', { ...task, due: 'tomorrow' })).isError).toBe(true);
    const { rows } = await call('activity');
    expect(rows.map((r: any) => [r.action, r.outcome, r.undo?.kind])).toEqual([
      ['add_note', 'refused', undefined],
      ['set_status', 'answered', 'status'],
      ['add_task', 'answered', undefined],
      ['add_task', 'answered', 'added_task'],
    ]);
    expect(await call('undone', { key: rows[1].key })).toEqual({ ok: true });
    expect(questions).toHaveLength(0);
  });

  it('an agent edits, groups and makes lists through the new tools, and the words it replaced stay sealed apart', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    const said = async (name: string, args: object) => (await client.tool(name, args)).content[0].text as string;
    const write = { noteLists: [], unlistedNotes: false, taskLists: ['tasks'] };
    expect((await call('setGrants', { grants: { ...GRANTS, write }, pin: '1234' })).ok).toBe(true);
    const read = JSON.parse(await said('cadence_read', { id: 't1' }));
    expect(JSON.parse(await said('cadence_edit_task', { id: 't1', updated_at: read.updatedAt, title: 'Zebrafish plan', due: null, priority: null }))).toMatchObject({
      task: { title: 'Zebrafish plan' },
    });
    expect(await said('cadence_edit_task', { id: 't1', updated_at: read.updatedAt, title: 'Again' })).toContain('changed since you read it');
    const parent = JSON.parse(await said('cadence_add_task', { title: 'Release', list_id: 'tasks', subtasks: ['Notes', 'Build'] }));
    expect(parent.task.subtasks).toEqual({ done: 0, total: 2 });
    expect(JSON.parse(await said('cadence_move_task', { id: 't1', parent_id: parent.task.id }))).toMatchObject({ task: { parentId: parent.task.id } });
    expect(await said('cadence_add_task_list', { name: 'Payments' })).toContain('not let assistants create task lists');

    expect((await call('setGrants', { grants: { ...GRANTS, write: { ...write, createTaskLists: true } }, pin: '1234' })).ok).toBe(true);
    const list = JSON.parse(await said('cadence_add_task_list', { name: 'Payments' }));
    expect(DATA.todoGroups.at(-1)).toMatchObject({ id: list.list.id, name: 'Payments' });
    expect((await call('status')).grants.write).toMatchObject({ createTaskLists: true, madeTaskLists: [list.list.id] });
    expect(JSON.parse(await said('cadence_add_task', { title: 'Card', list_id: list.list.id }))).toMatchObject({ task: { listId: list.list.id } });

    const { rows } = await call('activity');
    const edit = rows.find((r: any) => r.action === 'edit_task' && r.undo);
    const logFile = fs.readFileSync(path.join(dir, 'data', `agent-activity-${uid()}.json`), 'utf8');
    expect(decryptPayload(logFile, accountKey('password-1'))).not.toContain('Zebrafish');
    expect(await call('undoWords', { key: edit.key })).toMatchObject({ ok: true, words: { title: { after: 'Zebrafish plan' } } });
    expect(await call('undone', { key: edit.key })).toEqual({ ok: true });
    expect((await call('undoWords', { key: edit.key })).ok).toBe(false);
  });

  it('an agent edits a note once the user turned that on, and the version before it is in the note’s history', async () => {
    const NOTE = 'note-kafka-0001';
    DATA = { ...DATA, notes: DATA.notes.map((n) => (n.id === 'n1' ? { ...n, id: NOTE, body: 'Kafka\ncompaction plan' } : n)) };
    const before = DATA.notes[0]!;
    const client = mcp(clientFile(await connect()));
    await client.start();
    const said = async (name: string, args: object) => (await client.tool(name, args)).content[0].text as string;
    const write = { noteLists: ['open'], unlistedNotes: false, taskLists: [] };
    expect((await call('setGrants', { grants: { ...GRANTS, write }, pin: '1234' })).ok).toBe(true);
    const change = { id: NOTE, updated_at: AT, replace: { find: 'compaction', with: 'retention' } };
    expect(await said('cadence_edit_note', change)).toContain('You may read this, not change it');
    const editing = { ...GRANTS, write: { ...write, editNoteLists: ['open'] } };
    expect(await call('setGrants', { grants: editing })).toMatchObject({ needsPin: true });
    expect((await call('setGrants', { grants: editing, pin: '1234' })).ok).toBe(true);

    expect(JSON.parse(await said('cadence_edit_note', change))).toMatchObject({ note: { id: NOTE, title: 'Kafka' } });
    expect(DATA.notes[0]).toMatchObject({ title: 'Kafka', body: 'Kafka\nretention plan' });
    expect(await said('cadence_edit_note', change)).toContain('changed since you read it');
    expect(await said('cadence_edit_note', { id: 'n2', updated_at: AT, title: 'x' })).toBe('Not found.');
    expect((await client.tool('cadence_edit_note', { ...change, body: 'all of it' })).isError).toBe(true);

    const history = h.handlers.get('noteHistory:list')({}, { noteId: NOTE });
    expect(history.revisions).toMatchObject([{ label: 'Before an assistant’s change', title: 'Kafka' }]);
    expect(h.handlers.get('noteHistory:read')({}, { noteId: NOTE, revisionId: history.revisions[0].id }).revision.body).toBe(before.body);
    const { rows } = await call('activity');
    const row = rows.find((r: any) => r.undo?.kind === 'edit_note');
    expect(await call('undoWords', { key: row.key })).toMatchObject({ words: { details: { before: { body: before.body } } } });
    const log = decryptPayload(fs.readFileSync(path.join(dir, 'data', `agent-activity-${uid()}.json`), 'utf8'), accountKey('password-1'));
    expect(log).not.toMatch(/retention|compaction/);
    // A history that cannot be written stops the next change.
    const folder = path.join(dir, 'data', 'note-history', uid(), NOTE, 'index.json');
    fs.rmSync(folder);
    fs.mkdirSync(folder);
    const now = DATA.notes[0]!;
    expect(await said('cadence_edit_note', { id: NOTE, updated_at: now.updatedAt, append_text: 'more' })).toContain('nothing was changed');
    expect(DATA.notes[0]).toBe(now);
    expect(questions).toHaveLength(0);
  });

  it('an agent archives a finished task and still finds it in the report', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    const said = async (name: string, args: object) => (await client.tool(name, args)).content[0].text as string;
    expect((await call('setGrants', { grants: { ...GRANTS, write: { noteLists: [], unlistedNotes: false, taskLists: ['tasks'] } }, pin: '1234' })).ok).toBe(true);
    expect(await said('cadence_archive_task', { id: 't1' })).toContain('Only a finished task');
    await said('cadence_set_task_status', { id: 't1', status: 'done' });
    expect(JSON.parse(await said('cadence_archive_task', { id: 't1' }))).toMatchObject({ task: { archived: true } });
    expect(JSON.parse(await said('cadence_finished', { from: '2026-01-01', to: '2099-12-31' }))).toMatchObject({ done: 1, tasks: [{ id: 't1', status: 'done', archived: true }] });
    expect(JSON.parse(await said('cadence_tasks', { status: 'all' })).tasks).toEqual([]);
    expect((await client.tool('cadence_finished', { from: 'yesterday' })).isError).toBe(true);
    const { rows } = await call('activity');
    expect(rows.find((r: any) => r.action === 'archive_task' && r.outcome === 'answered').undo).toMatchObject({ kind: 'archive', id: 't1' });
  });

  it('an agent links a note to a task in one step or two, and the record says which link to take back', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    const said = async (name: string, args: object) => (await client.tool(name, args)).content[0].text as string;
    expect(await said('cadence_link_note', { task_id: 't1', note_id: 'n1' })).toContain('You may read this, not change it');
    const write = { noteLists: [], unlistedNotes: false, taskLists: ['tasks'] };
    expect((await call('setGrants', { grants: { ...GRANTS, write }, pin: '1234' })).ok).toBe(true);

    expect(await said('cadence_link_note', { task_id: 't1', note_id: 'n2' })).toBe(await said('cadence_link_note', { task_id: 't1', note_id: 'nope' }));
    expect(DATA.noteTodoLinks ?? []).toEqual([]);
    expect(JSON.parse(await said('cadence_link_note', { task_id: 't1', note_id: 'n1' }))).toMatchObject({ task: { id: 't1' }, linkedNoteIds: ['n1'] });
    expect(JSON.parse(await said('cadence_link_note', { task_id: 't1', note_id: 'n1' }))).toMatchObject({ unchanged: true });
    const made = JSON.parse(await said('cadence_add_task', { title: 'From the note', list_id: 'tasks', note_ids: ['n1'] }));
    expect(JSON.parse(await said('cadence_read', { id: made.task.id }))).toMatchObject({ linkedNotes: [{ id: 'n1', title: 'Kafka' }] });
    expect(JSON.parse(await said('cadence_read', { id: 'n1' })).linkedTasks.map((t: any) => t.id).sort()).toEqual([made.task.id, 't1'].sort());
    expect((await client.tool('cadence_link_note', { task_id: 't1' })).isError).toBe(true);

    const { rows } = await call('activity');
    const link = DATA.noteTodoLinks!.find((l: any) => l.todoId === 't1')!;
    expect(rows.find((r: any) => r.action === 'link_note' && r.undo)).toMatchObject({
      outcome: 'answered', ids: ['t1'], undo: { kind: 'link', id: 't1', noteId: 'n1', linkId: link.id },
    });
  });

  it('an agent labels a note and a task, finds them by label, and the record says how to take it back', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    const said = async (name: string, args: object) => (await client.tool(name, args)).content[0].text as string;
    expect(await said('cadence_set_labels', { id: 't1', add: ['Launch'] })).toContain('You may read this, not change it');
    expect((await call('setGrants', { grants: { ...GRANTS, write: { noteLists: [], unlistedNotes: false, taskLists: ['tasks'] } }, pin: '1234' })).ok).toBe(true);
    expect(await said('cadence_set_labels', { id: 'n2', add: ['Launch'] })).toBe(await said('cadence_set_labels', { id: 'nope', add: ['Launch'] }));

    expect(JSON.parse(await said('cadence_set_labels', { id: 't1', add: ['Launch'] }))).toMatchObject({ task: { id: 't1', labels: ['Launch'] } });
    expect(JSON.parse(await said('cadence_set_labels', { id: 't1', add: ['launch'] }))).toMatchObject({ unchanged: true });
    expect(JSON.parse(await said('cadence_labels', {}))).toMatchObject({ labels: [{ name: 'Launch', notes: 0, tasks: 1 }] });
    expect(JSON.parse(await said('cadence_search', { label: 'launch' })).results.map((r: any) => r.id)).toEqual(['t1']);
    expect(JSON.parse(await said('cadence_tasks', { label: 'Launch' })).tasks.map((r: any) => r.id)).toEqual(['t1']);
    expect(await said('cadence_tasks', { label: 'Other' })).toBe('Not found.');
    expect((await client.tool('cadence_set_labels', { id: 't1', add: ['a'], more: 1 })).isError).toBe(true);

    const { rows } = await call('activity');
    const row = rows.find((r: any) => r.action === 'set_labels' && r.undo);
    expect(row).toMatchObject({ outcome: 'answered', ids: ['t1'], undo: { kind: 'labels', id: 't1', added: [DATA.labels![0]!.id], removed: [], created: [DATA.labels![0]!.id] } });
    expect(JSON.stringify(rows)).not.toContain('Launch');
  });

  it('the wizard adds only its own entry to Codex, over a link that follows the helper, and disconnecting takes it out', async () => {
    const config = path.join(dir, 'home', '.codex', 'config.toml');
    const theirs = 'model = "x"\n\n[mcp_servers.other]\ncommand = "a"\n';
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, theirs);
    expect((await call('agents')).found).toContain('codex');

    const made = await call('connect', { kind: 'codex', pin: '1234', grants: GRANTS });
    expect(made).toMatchObject({ ok: true, status: { enabled: true, grants: GRANTS, clients: [{ entry: 'pending' }] } });
    const { clientId } = made;
    const plan = await call('plan', { clientId });
    expect(plan).toMatchObject({ ok: true, state: 'free' });
    expect(fs.readFileSync(config, 'utf8')).toBe(theirs);
    expect(await call('plan', { clientId, entryName: 'other' })).toMatchObject({ ok: false });
    expect(await call('addEntry', { clientId, entryName: 'other' })).toMatchObject({ ok: false, reason: 'gone' });

    expect(await call('addEntry', { clientId, entryName: plan.entryName })).toMatchObject({ ok: true, status: { clients: [{ entry: 'added' }] } });
    const text = fs.readFileSync(config, 'utf8');
    expect(text.startsWith(theirs)).toBe(true);
    expect(text).toContain(plan.text);
    const link = path.join(dir, 'data', 'agent-access', `${plan.entryName}-agent`);
    expect(text).toContain(JSON.stringify(link));
    expect(fs.readlinkSync(link)).toMatch(/native\/cadence-agent$/);

    // The same name again: the earlier agent is replaced, not left with a key nobody uses.
    const second = await call('connect', { kind: 'codex', pin: '1234', grants: GRANTS });
    expect(await call('plan', { clientId: second.clientId })).toMatchObject({ state: 'ours' });
    expect((await call('addEntry', { clientId: second.clientId, entryName: plan.entryName })).status.clients).toMatchObject([{ id: second.clientId }]);
    expect(fs.existsSync(clientFile(clientId))).toBe(false);

    expect(await call('revoke', { clientId: second.clientId })).toMatchObject({ ok: true, byHand: [] });
    expect(fs.readFileSync(config, 'utf8')).toBe(theirs);

    // Put there under our other name without Cadence hearing of it, as when it locked meanwhile.
    const third = await call('connect', { kind: 'codex', pin: '1234', grants: GRANTS });
    const late = await call('plan', { clientId: third.clientId, entryName: `${plan.entryName}-notes` });
    fs.appendFileSync(config, `\n${late.text}\n`);
    expect(await call('revoke', { clientId: third.clientId })).toMatchObject({ ok: true, byHand: [] });
    expect(fs.readFileSync(config, 'utf8')).toBe(theirs);
  });

  it('never touches an entry of that name that is not ours, and names what it could not take out', async () => {
    const config = path.join(dir, 'home', '.codex', 'config.toml');
    fs.mkdirSync(path.dirname(config), { recursive: true });
    const { clientId } = await call('connect', { kind: 'codex', pin: '1234', grants: GRANTS });
    const { entryName, otherName } = await call('plan', { clientId });
    const theirs = `[mcp_servers.${entryName}]\ncommand = "mine"\n`;
    fs.writeFileSync(config, theirs);
    expect(await call('plan', { clientId })).toMatchObject({ state: 'taken' });
    expect(await call('addEntry', { clientId, entryName })).toMatchObject({ ok: false, reason: 'taken' });
    expect(fs.readFileSync(config, 'utf8')).toBe(theirs);
    // The manual way must not tell the user to overwrite it either.
    expect((await call('setup', { clientId })).steps[1].text).toContain(`mcp add ${otherName} `);
    expect((await call('setup', { clientId, entryName: 'x; rm' })).steps[1].text).toContain(`mcp add ${otherName} `);
    expect((await call('addEntry', { clientId, entryName: otherName })).ok).toBe(true);
    const broken = `${fs.readFileSync(config, 'utf8')}not toml at all\n`;
    fs.writeFileSync(config, broken);
    const off = await call('setEnabled', { enabled: false });
    expect(off).toMatchObject({ ok: true, byHand: [{ agent: 'ChatGPT or Codex', text: `[mcp_servers.${otherName}]` }] });
    expect(fs.readFileSync(config, 'utf8')).toBe(broken);
    expect(fs.existsSync(clientFile(clientId))).toBe(false);
  });

  it('a connect link only shows the window and names the agent: not again and again, not while locked, no key, no entry', async () => {
    const open = (url: string) => {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      (appEvents.emit as any)('open-url', { preventDefault: () => {} }, url);
      Object.defineProperty(process, 'platform', platform);
    };
    const later = (ms: number) => vi.spyOn(performance, 'now').mockReturnValue(performance.now() + ms);
    h.listeners.get('auth:reportLocked')({ sender: win.webContents });
    const before = shown;
    open('cadence://connect?agent=codex');
    await vi.waitFor(() => expect(shown).toBeGreaterThan(before));
    expect(connectAsked).toEqual([]);
    await h.invoke('auth:verify', { pin: '1234' });
    // Not kept for after the unlock, and a second one so soon does nothing at all.
    const now = shown;
    open('cadence://connect?agent=codex');
    expect([connectAsked, shown]).toEqual([[], now]);
    later(31_000);
    open('cadence://connect?agent=nobody');
    open('cadence://connect?agent=codex');
    open('cadence://connect?agent=claude-code');
    expect(connectAsked).toEqual(['codex']);
    expect(await call('status')).toMatchObject({ enabled: false, clients: [] });
    expect(fs.existsSync(path.join(dir, 'data', 'agent-access', 'clients'))).toBe(false);
  });

  it('refuses arguments the tools do not have', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    for (const [name, args] of [
      ['cadence_read', {}],
      ['cadence_read', { id: 5 }],
      ['cadence_read', { id: 'n1', page: 0 }],
      ['cadence_tasks', { status: 'x' }],
      ['cadence_search', { query: 'a'.repeat(201) }],
      ['cadence_lists', { list: 'closed' }],
    ] as const) {
      const r = await client.request('tools/call', { name, arguments: args });
      expect(r.error || r.result.isError, `${name} ${JSON.stringify(args)}`).toBeTruthy();
    }
    expect(questions).toHaveLength(0);
  });

  it('a lock, the wrong stamp and a removed PIN each stop the answers', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    const read = async () => (await client.tool('cadence_read', { id: 'n1' })).content[0].text as string;
    expect(await read()).toContain('Kafka');
    h.listeners.get('auth:reportLocked')({ sender: win.webContents });
    expect(await read()).toContain('Cadence is locked');
    await h.invoke('auth:verify', { pin: '1234' });
    const good = stamp;
    stamp = 'from an older workspace';
    expect(await read()).toContain('confirmed again');
    stamp = good;
    expect(await read()).toContain('Kafka');
    const gone = new Promise((r) => client.child.on('exit', r));
    // Deleting the PIN file from outside removes no PIN (pinGuard.cjs): the lock and the PIN questions stay.
    fs.unlinkSync(path.join(dir, 'data', 'auth-lock.json'));
    expect(await read()).toContain('Kafka');
    expect(await call('setEnabled', { enabled: true })).toMatchObject({ needsPin: true });
    expect((await call('setEnabled', { enabled: true, pin: '0000' })).ok).toBe(false);
    h.listeners.get('auth:reportLocked')({ sender: win.webContents });
    expect(await h.invoke('auth:status')).toMatchObject({ enabled: true });
    expect(await read()).toContain('Cadence is locked');
    await h.invoke('auth:verify', { pin: '1234' });
    expect(await read()).toContain('Kafka');
    expect((await h.invoke('auth:clear', { pin: '1234' })).ok).toBe(true);
    await gone;
  });

  it('survives a password change and a restart with its lists, client and record', async () => {
    const id = await connect();
    let client = mcp(clientFile(id));
    await client.start();
    await client.tool('cadence_lists');
    // Words kept to undo an agent's change are sealed with the same key and go along.
    const before = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'cadence-accounts.json'), 'utf8')).users[0];
    const oldKey = crypto.scryptSync('password-1', Buffer.from(before.encSalt, 'hex'), 32);
    const wordsDir = path.join(dir, 'data', `agent-undo-${before.id}`);
    fs.mkdirSync(wordsDir);
    const wordsFile = path.join(wordsDir, `${Date.now()}-11111111-1111-4111-8111-111111111111.json`);
    fs.writeFileSync(wordsFile, encryptPayload(JSON.stringify({ purpose: 'cadence-agent-undo', account: before.id, words: {} }), oldKey));
    expect((await h.invoke('account:changePassword', { oldPassword: 'password-1', newPassword: 'password-2' })).ok).toBe(true);
    await client.tool('cadence_lists');
    appEvents.emit('will-quit');

    const account = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'cadence-accounts.json'), 'utf8')).users[0];
    const key = crypto.scryptSync('password-2', Buffer.from(account.encSalt, 'hex'), 32);
    expect(decryptPayload(fs.readFileSync(wordsFile, 'utf8'), key)).toContain('cadence-agent-undo');
    for (const name of ['agent-access', 'agent-activity']) {
      const file = path.join(dir, 'data', `${name}-${account.id}.json`);
      expect(decryptPayload(fs.readFileSync(file, 'utf8'), key), name).toContain(account.id);
      expect(fs.existsSync(`${file}.rekey`)).toBe(false);
    }

    appEvents.removeAllListeners();
    win = null;
    await load();
    await h.invoke('account:login', { email: 'a@example.com', password: 'password-2' });
    await h.invoke('auth:verify', { pin: '1234' });
    h.listeners.get('agent-access:listening')({ sender: win.webContents }, true);
    expect(await call('status')).toMatchObject({ enabled: true, stamp, grants: GRANTS, clients: [{ id }] });
    expect((await call('activity')).rows).toMatchObject([{ action: 'lists', times: 2 }]);
    await vi.waitFor(() => expect(fs.existsSync(path.join(dir, 'data', 'agent-access', 'agent.sock'))).toBe(true));
    client = mcp(clientFile(id));
    await client.start();
    expect((await client.tool('cadence_lists')).content[0].text).toContain('Work');
  });

  it('settings that cannot be carried over never stop a password change', async () => {
    const id = await connect();
    await mcp(clientFile(id)).start();
    const real = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (/agent-access-.*\.rekey$/.test(String(to))) throw new Error('disk full');
      real(from, to);
    });
    expect((await h.invoke('account:changePassword', { oldPassword: 'password-1', newPassword: 'password-2' })).ok).toBe(true);
    vi.mocked(fs.renameSync).mockRestore();
    appEvents.emit('will-quit');
    appEvents.removeAllListeners();
    win = null;
    await load();
    await h.invoke('account:login', { email: 'a@example.com', password: 'password-2' });
    await h.invoke('auth:verify', { pin: '1234' });
    // Closed, not open: the settings are under the old key.
    expect(await call('status')).toMatchObject({ enabled: false, unreadable: true });
    expect(await call('setEnabled', { enabled: true, pin: '1234' })).toMatchObject({ ok: true, status: { grants: { noteLists: [] }, clients: [] } });
  });

  /** The app is quit and opened again. With a keychain the user stays signed in and only the PIN stands between. */
  async function restart() {
    appEvents.emit('will-quit');
    appEvents.removeAllListeners();
    win = null;
    await load();
    await h.invoke('account:session');
    h.listeners.get('agent-access:listening')({ sender: win.webContents }, true);
  }
  function fakeKeychain() {
    const key = crypto.randomBytes(32);
    return {
      isEncryptionAvailable: () => true,
      encryptString: (text: string) => {
        const iv = crypto.randomBytes(12);
        const c = crypto.createCipheriv('aes-256-gcm', key, iv);
        const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
        return Buffer.concat([iv, c.getAuthTag(), body]);
      },
      decryptString: (bytes: Buffer) => {
        const d = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
        d.setAuthTag(bytes.subarray(12, 28));
        return Buffer.concat([d.update(bytes.subarray(28)), d.final()]).toString('utf8');
      },
    };
  }
  const workspace = (notes: object[], extra: object = {}) => ({
    version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], noteGroups: [], notes, ...extra,
  });
  const save = async (data: object) => {
    const { writeGeneration } = await h.invoke('data:loadResult');
    expect(await h.invoke('data:save', data, uid(), writeGeneration)).toMatchObject({ ok: true });
  };
  const plainNote = (id: string) => record(id, { title: id, body: id, locked: false });

  describe('the lock an agent meets', () => {
    // Every way the lock can stand after a start; the PIN file itself decides nothing (pinGuard.cjs).
    it.each([
      ['as it was', () => {}],
      ['missing', (file: string) => fs.unlinkSync(file)],
      ['damaged', (file: string) => fs.writeFileSync(file, '{')],
    ])('after a restart with the PIN file %s: nothing before the PIN, everything after it', async (_name, change) => {
      safeStorage = fakeKeychain();
      await restart();
      await h.invoke('account:login', { email: 'a@example.com', password: 'password-1' });
      await h.invoke('auth:verify', { pin: '1234' });
      const id = await connect();
      await save(workspace([plainNote('n')]));
      change(path.join(dir, 'data', 'auth-lock.json'));
      await restart();
      expect(await h.invoke('account:session')).toMatchObject({ user: { email: 'a@example.com' } });
      expect(await h.invoke('auth:status')).toMatchObject({ enabled: true });
      expect((await h.invoke('auth:verify', { pin: '1111' })).ok).toBe(false);
      expect((await call('status')).enabled).toBe(false);
      await h.invoke('auth:verify', { pin: '1234' });
      await vi.waitFor(() => expect(fs.existsSync(path.join(dir, 'data', 'agent-access', 'agent.sock'))).toBe(true));
      const client = mcp(clientFile(id));
      await client.start();
      expect((await client.tool('cadence_read', { id: 'n1' })).content[0].text).toContain('Kafka');
    });

    it('signing in to another account disconnects the agent, and that account has settings of its own', async () => {
      const id = await connect();
      const client = mcp(clientFile(id));
      await client.start();
      expect((await client.tool('cadence_read', { id: 'n1' })).content[0].text).toContain('Kafka');
      const gone = new Promise((r) => client.child.on('exit', r));
      expect((await h.invoke('account:register', { email: 'b@example.com', password: 'password-b' })).ok).toBe(true);
      await gone;
      await h.invoke('auth:verify', { pin: '1234' });
      expect(await call('status')).toMatchObject({ enabled: false, clients: [] });
      // Back again: the first account's settings are as they were.
      expect((await h.invoke('account:login', { email: 'a@example.com', password: 'password-1' })).ok).toBe(true);
      await h.invoke('auth:verify', { pin: '1234' });
      expect(await call('status')).toMatchObject({ enabled: true, clients: [{ id }], grants: GRANTS });
    });

    it('a session file changed from outside gives an agent nothing, and no settings can be changed', async () => {
      const client = mcp(clientFile(await connect()));
      await client.start();
      const read = async () => (await client.tool('cadence_read', { id: 'n1' })).content[0].text as string;
      expect(await read()).toContain('Kafka');
      const session = path.join(dir, 'data', 'cadence-session.json');
      const mine = fs.readFileSync(session, 'utf8');
      fs.writeFileSync(session, JSON.stringify({ userId: '99999999-aaaa-bbbb-cccc-000000000000' }));
      expect(await read()).not.toContain('Kafka');
      expect((await call('setGrants', { grants: { ...GRANTS, noteLists: ['open', 'closed'] }, pin: '1234' })).ok).toBe(false);
      fs.writeFileSync(session, mine);
      expect(await call('status')).toMatchObject({ grants: GRANTS });
    });

    it('recovery codes used on the lock screen carry the settings to the new password and open nothing', async () => {
      const { recoveryCodes } = await h.invoke('account:setupRecovery', { password: 'password-1' });
      expect((await h.invoke('account:confirmRecoverySetup')).ok).toBe(true);
      const client = mcp(clientFile(await connect()));
      await client.start();
      const read = async () => (await client.tool('cadence_read', { id: 'n1' })).content[0].text as string;
      expect(await read()).toContain('Kafka');
      h.listeners.get('auth:reportLocked')({ sender: win.webContents });
      expect(await h.invoke('account:recoverWithCodes', { email: 'a@example.com', codes: recoveryCodes, newPassword: 'password-3' })).toMatchObject({ ok: true });
      expect(await read()).toContain('Cadence is locked');
      await h.invoke('auth:verify', { pin: '1234' });
      expect(await call('status')).toMatchObject({ enabled: true, unreadable: false, grants: GRANTS });
      expect(await read()).toContain('Kafka');
    });
  });

  it('restoring a backup never reopens a list: the settings file stays, and agents wait for the user to confirm', async () => {
    const id = await connect();
    // The backup is from now, with both lists open...
    await call('setGrants', { grants: { ...GRANTS, noteLists: ['open', 'closed'] }, pin: '1234' });
    const wide = stamp;
    await save(workspace(['a', 'b', 'c'].map(plainNote), { agentAccessStamp: wide }));
    // ...then the user closed one, and the workspace says so.
    await call('setGrants', { grants: GRANTS });
    expect(stamp).not.toBe(wide);
    await save(workspace(['a'].map(plainNote), { agentAccessStamp: stamp }));
    const file = path.join(dir, 'data', `agent-access-${uid()}.json`);
    const client = mcp(clientFile(id));
    await client.start();
    const read = async (note: string) => (await client.tool('cadence_read', { id: note })).content[0].text as string;
    expect(await read('n1')).toContain('Kafka');

    const { backups } = await h.invoke('data:listSources');
    let restored: any;
    for (const b of backups) {
      expect((await h.invoke('data:restoreFromSource', { filePath: b.path })).ok).toBe(true);
      restored = await h.invoke('data:load');
      if (restored.agentAccessStamp === wide) break;
    }
    expect(restored.agentAccessStamp).toBe(wide);
    stamp = restored.agentAccessStamp;
    expect(await read('n1')).toContain('confirmed again');
    expect(JSON.parse(decryptPayload(fs.readFileSync(file, 'utf8'), accountKey('password-1'))).grants).toEqual(GRANTS);

    // An import without any stamp waits for the user as well.
    stamp = undefined;
    expect(await read('n1')).toContain('confirmed again');
    expect(await call('setEnabled', { enabled: true })).toMatchObject({ needsPin: true });
    expect(await call('setEnabled', { enabled: true, pin: '1234' })).toMatchObject({ ok: true, status: { grants: GRANTS } });
    expect(await read('n1')).toContain('Kafka');
    expect(await read('n2')).not.toContain(X);
  });

  it('signing out disconnects at once', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    const gone = new Promise((r) => client.child.on('exit', r));
    await h.invoke('account:logout');
    await gone;
    expect((await call('status')).enabled).toBe(false);
  });

  it('locked: the assistant hears to ask for the PIN, and the lock screen and the menu bar that one waits, until the unlock', async () => {
    const client = mcp(clientFile(await connect()));
    await client.start();
    expect((await client.tool('cadence_lists')).isError).toBeFalsy();
    h.listeners.get('auth:reportLocked')({ sender: win.webContents });
    const said = await client.tool('cadence_search', { query: 'kafka' });
    expect(said.content[0].text).toBe(
      'Cadence is locked, so nothing was read or changed. Ask the user to enter their PIN in Cadence, then try again. Do not ask for the PIN yourself.',
    );
    expect(JSON.stringify(said)).not.toContain('Kafka');
    expect(waitingSaid).toEqual([true]);
    expect(await call('waiting')).toEqual({ waiting: true });
    await client.tool('cadence_today');
    expect(waitingSaid).toEqual([true]);
    expect((await h.invoke('auth:verify', { pin: '1234' })).ok).toBe(true);
    await vi.waitFor(() => expect(waitingSaid).toEqual([true, false]));
    expect(await call('waiting')).toEqual({ waiting: false });
    expect(JSON.stringify(await client.tool('cadence_search', { query: 'kafka' }))).toContain('Kafka');
  });

  it('locked since it started, as after an update: the helper’s empty file says that an assistant waits; an old one says nothing', async () => {
    safeStorage = fakeKeychain();
    await connect();
    const file = path.join(dir, 'data', 'agent-access', 'waiting');
    const earlier = performance.timeOrigin / 1000 - 60;
    fs.writeFileSync(file, '');
    fs.utimesSync(file, earlier, earlier);
    await restart();
    expect(waitingSaid).toEqual([]);
    fs.utimesSync(file, Date.now() / 1000, Date.now() / 1000);
    await vi.waitFor(() => expect(waitingSaid).toEqual([true]), { timeout: 8000 });
    expect((await h.invoke('auth:verify', { pin: '1234' })).ok).toBe(true);
    await vi.waitFor(() => expect(waitingSaid).toEqual([true, false]));
    expect(fs.existsSync(file)).toBe(false);
  }, 15_000);

  describe('"Refresh connection"', () => {
    let started: string[][];
    /** What the link to the helper starts; the native helper is only built on a Mac. */
    let helper: (args: string[]) => ChildProcess;
    beforeEach(() => {
      started = [];
      helper = (args) => spawn(process.execPath, [HELPER, ...args]);
      vi.spyOn(childProcess, 'spawn').mockImplementation(((file: string, args: string[], options: object) => {
        if (!String(file).endsWith('-agent')) return spawn(file, args, options);
        started.push(args);
        const child = helper(args);
        children.push(child);
        return child;
      }) as typeof childProcess.spawn);
    });

    it('checks the whole way with the helper, changes and records nothing, and many presses are one check', async () => {
      const id = await connect();
      const open = mcp(clientFile(id));
      await open.start();
      const before = await call('status');
      const results = await Promise.all(Array.from({ length: 100 }, () => call('refreshConnection')));
      expect(results.every((r) => r.ok && r.result === 'works')).toBe(true);
      expect(started).toEqual([['mcp', clientFile(id)]]);
      expect(questions).toHaveLength(0);
      expect((await call('activity')).rows).toEqual([]);
      const after = await call('status');
      expect([after.stamp, after.paused, after.grants, after.clients.length]).toEqual([before.stamp, false, GRANTS, 1]);
      // The chat that was open goes on.
      expect(JSON.stringify(await open.tool('cadence_lists'))).toContain('Work');
      expect((await call('refreshConnection')).result).toBe('works');
      expect(started).toHaveLength(2);
    });

    it('keeps a pause, and says what is wrong when the helper does not answer or Cadence is locked', async () => {
      await connect();
      expect((await call('setPaused', { paused: true })).ok).toBe(true);
      expect(await call('refreshConnection')).toMatchObject({ ok: true, result: 'paused', status: { paused: true } });
      // A helper that ends at once, and one that answers by itself as if Cadence were away.
      helper = () => spawn(process.execPath, ['-e', '']);
      expect(await call('refreshConnection')).toMatchObject({ ok: false, result: 'no_answer' });
      helper = () =>
        spawn(process.execPath, ['-e', `process.stdin.once('data', () => console.log(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'cadence', version: '0' } } })))`]);
      expect(await call('refreshConnection')).toMatchObject({ ok: false, result: 'no_answer' });
      h.listeners.get('auth:reportLocked')({ sender: win.webContents });
      expect(await call('refreshConnection')).toMatchObject({ ok: false, result: 'locked' });
      expect(started).toHaveLength(3);
      expect((await call('status')).paused).toBe(true);
    });
  });

  it('only the main window may call, and a wrong PIN counts towards the lockout', async () => {
    expect(await h.handlers.get('agentAccess:setEnabled')({ sender: {} }, { enabled: true, pin: '1234' })).toMatchObject({ ok: false });
    expect(await call('setEnabled', { enabled: true })).toMatchObject({ needsPin: true });
    let last: any;
    for (let i = 0; i < 12; i += 1) last = await call('setEnabled', { enabled: true, pin: '0000' });
    expect(last.error).not.toBe('Incorrect PIN.');
    expect((await call('setEnabled', { enabled: true, pin: '1234' })).ok).toBe(false);
  });

  it('follows the organization policy', async () => {
    expect((await call('status')).allowed).toBe(true);
    for (const [features, allowed] of [
      [{ ai: true }, false],
      [{ agentAccess: true }, true],
      [{ agentAccess: true, ai: false }, false],
    ] as const) {
      fs.writeFileSync(path.join(dir, 'data', 'policy.json'), JSON.stringify({ preset: 'work-standard', features }));
      appEvents.removeAllListeners();
      win = null;
      await load();
      const status = await call('status');
      const policy = await h.invoke('policy:get');
      expect(policy?.features, 'policy.json is read').toEqual(features);
      expect(status.allowed).toBe(allowed);
    }
  });

  describe('the cadence command', () => {
    const file = () => path.join(dir, 'home', '.local', 'bin', 'cadence-dev');
    const run = (args: string[], env: Record<string, string> = {}) =>
      new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
        const clientPath = /cli '(.*)' "\$@"/.exec(fs.readFileSync(file(), 'utf8'))![1]!.replaceAll(`'\\''`, "'");
        const child = spawn(process.execPath, [HELPER, 'cli', clientPath, ...args], { env: { ...process.env, ...env } });
        children.push(child);
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (err += d));
        child.on('close', (code) => resolve({ code, out, err }));
      });

    beforeEach(async () => {
      await call('setEnabled', { enabled: true, pin: '1234' });
      await call('setGrants', { grants: GRANTS, pin: '1234' });
      const r = await call('installCommand', { pin: '1234' });
      expect(r).toMatchObject({ ok: true, status: { command: { installed: true, name: 'cadence-dev' } } });
    });

    it('prints what the tools give, asks each time, and never sends terminal controls', async () => {
      expect(fs.statSync(file()).mode & 0o777).toBe(0o755);
      expect(await run(['read', 'n1'])).toEqual({ code: 0, out: 'Kafka\n\ncompaction plan\nŞifre: ⟦hidden:password#1⟧\n', err: '' });
      const tasks = await run(['tasks']);
      expect(tasks.out).toBe('[ ] Call [31mAda\n    t1\n');
      expect(questions.map((q) => q.message)).toEqual(['Run “cadence read”?', 'Run “cadence tasks”?']);
      expect(await run(['read', 'n2'])).toMatchObject({ code: 1, out: '', err: 'Not found.\n' });
      expect(await run(['nope'])).toMatchObject({ code: 2, out: '' });
      answers = [0];
      expect(await run(['today'])).toMatchObject({ code: 1, out: '', err: expect.stringContaining('said no') });
    });

    it('asks nothing while the app is quitting', async () => {
      let taken = false;
      appEvents.emit('before-quit', { preventDefault: () => (taken = true) });
      expect(taken).toBe(true);
      expect((await run(['lists'])).err).toContain('Nobody answered');
      expect(questions).toHaveLength(0);
    });

    it('a session token spares its terminal the question', async () => {
      const { out } = await run(['session']);
      const token = /^export CADENCE_SESSION='([\w-]+)'\n$/.exec(out)![1]!;
      const terminal = { CADENCE_SESSION: token, TEST_TERMINAL: '1' };
      expect((await run(['lists', '--json'], terminal)).out).toContain('"Work"');
      expect(questions).toHaveLength(1);
      // An agent started from that terminal has the token too, but reads through a pipe.
      await run(['lists'], { CADENCE_SESSION: token });
      expect(questions).toHaveLength(2);
      await run(['lists'], { TEST_TERMINAL: '1' });
      expect(questions).toHaveLength(3);
    });

    it('installing again leaves one client, and turning off removes the file', async () => {
      const again = await call('installCommand', { pin: '1234' });
      expect(again.status.clients).toHaveLength(1);
      expect((await run(['status'])).out).toContain('is running and unlocked');
      await call('setEnabled', { enabled: false });
      expect(fs.existsSync(file())).toBe(false);
    });

    it("never touches somebody else's command", async () => {
      await call('setEnabled', { enabled: false });
      fs.writeFileSync(file(), '#!/bin/sh\necho mine\n');
      await call('setEnabled', { enabled: true, pin: '1234' });
      const r = await call('installCommand', { pin: '1234' });
      expect(r).toMatchObject({ ok: false, error: expect.stringContaining('Another program') });
      await call('setEnabled', { enabled: false });
      expect(fs.readFileSync(file(), 'utf8')).toContain('echo mine');
      expect((await call('status')).clients).toEqual([]);
    });
  });

  it('keeps the account id out of file names it does not own', () => {
    expect(fs.readdirSync(path.join(dir, 'data')).filter((f) => f.startsWith('agent-'))).toEqual([]);
    expect(uid()).toBeTruthy();
  });
});
