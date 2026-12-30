import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../../core/model';
import type { AppData } from '../../model';

const session = { phase: 'open' as string };
const persist = { ready: true };
const flags = { features: { agentAccess: true } };
const store = { data: normalizeData(null) as AppData, unreadable: false, blocked: false, updates: 0, beforeUpdate: () => {} };
vi.mock('../../providers/AuthContext', () => ({ useSession: () => session }));
vi.mock('../../lib/features', () => ({ useFeatures: () => flags }));
vi.mock('../../providers/AppDataContext', () => ({
  usePersistStatus: () => persist,
  useAppDataActions: () => ({
    getLatestSnapshot: () => store.data,
    isWorkspaceUnreadable: () => store.unreadable,
    isPersistBlocked: () => store.blocked,
    flushPendingSave: flush,
    update: (fn: (d: AppData) => AppData) => {
      if (store.blocked) return false;
      store.updates += 1;
      store.beforeUpdate();
      store.data = fn(store.data);
      return true;
    },
    setAgentAccessStamp: (stamp: string) => void (store.data = { ...store.data, agentAccessStamp: stamp }),
  }),
}));

import { registerNoteEditorBusyProbe } from '../../lib/noteEditorBusy';
import { withoutAgentWrites } from '../../lib/agentAccess/hold';
import { AgentAccessBridge } from './AgentAccessBridge';

const AT = '2026-12-20T09:00:00.000Z';
const grants = { noteLists: ['open'], unlistedNotes: false, taskLists: [], hiddenNotes: [], hiddenTasks: [] };
let ask: ((p: unknown) => void) | null;
let answers: any[];
const flush = vi.fn(async () => {});
let restamp: (p: { from: string[]; to: string }) => void;

beforeEach(() => {
  Object.assign(session, { phase: 'open' });
  persist.ready = true;
  flags.features.agentAccess = true;
  store.unreadable = false;
  store.blocked = false;
  store.updates = 0;
  store.beforeUpdate = () => {};
  flush.mockReset().mockResolvedValue(undefined);
  store.data = {
    ...normalizeData(null),
    agentAccessStamp: 's1',
    noteGroups: [{ id: 'open', name: 'Open', sortOrder: 0, createdAt: AT, updatedAt: AT }],
    notes: [
      { id: 'n1', title: 'Seen', body: 'x', locked: false, groupId: 'open', createdAt: AT, updatedAt: AT },
      { id: 'n2', title: 'Unseen', body: 'x', locked: false, createdAt: AT, updatedAt: AT },
    ],
  } as unknown as AppData;
  ask = null;
  answers = [];
  window.cadence = {
    agentAccess: {
      onRequest: (cb: (p: unknown) => void) => {
        ask = cb;
        return () => (ask = null);
      },
      onRestamped: (cb: typeof restamp) => {
        restamp = cb;
        return () => {};
      },
      answer: (a: unknown) => answers.push(a),
    },
  } as unknown as typeof window.cadence;
});
afterEach(() => {
  cleanup();
  delete window.cadence;
});

const send = async (over: object = {}) => {
  ask!({ requestId: 'r', request: { tool: 'read', id: 'n1' }, grants, stamp: 's1', ...over });
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  return answers.pop();
};

describe('AgentAccessBridge', () => {
  it('answers from the live workspace, open lists only', async () => {
    render(<AgentAccessBridge />);
    expect(await send()).toMatchObject({ requestId: 'r', ok: true, answer: { result: { title: 'Seen' }, recordIds: ['n1'] } });
    expect((await send({ request: { tool: 'read', id: 'n2' } })).answer.result).toEqual({ error: 'not_found' });
    store.data = { ...store.data, notes: [] };
    expect((await send()).answer.result).toEqual({ error: 'not_found' });
  });

  it.each([['another stamp', { stamp: 'old' }], ['no stamp', { stamp: undefined }], ['an empty stamp', { stamp: '' }]])(
    'gives nothing for %s',
    async (_n, over) => {
      if (over.stamp === '') store.data = { ...store.data, agentAccessStamp: '' };
      if (over.stamp === undefined) store.data = { ...store.data, agentAccessStamp: undefined };
      render(<AgentAccessBridge />);
      expect(await send(over)).toEqual({ requestId: 'r', ok: false, error: 'confirm_again' });
    },
  );

  it('opens nothing for malformed lists or a workspace that did not load, and survives a bad request', async () => {
    render(<AgentAccessBridge />);
    expect((await send({ grants: { ...grants, hiddenNotes: undefined } })).answer.result).toEqual({ error: 'not_found' });
    expect(await send({ request: null })).toMatchObject({ ok: false, error: 'failed' });
    store.unreadable = true;
    expect(await send()).toMatchObject({ ok: false, error: 'not_ready' });
  });

  it('takes a new stamp over only from the one it held, and not while nothing is saved', () => {
    render(<AgentAccessBridge />);
    restamp({ from: ['older'], to: 's9' });
    expect(store.data.agentAccessStamp).toBe('s1');
    store.blocked = true;
    restamp({ from: ['s1'], to: 's2' });
    expect(store.data.agentAccessStamp).toBe('s1');
    store.blocked = false;
    restamp({ from: ['s1'], to: 's2' });
    expect(store.data.agentAccessStamp).toBe('s2');
    expect(flush).toHaveBeenCalledTimes(1);
    // One it missed counts too; one it already took over is told again.
    restamp({ from: ['s1', 's2'], to: 's3' });
    restamp({ from: ['s1', 's2'], to: 's3' });
    expect(store.data.agentAccessStamp).toBe('s3');
    expect(flush).toHaveBeenCalledTimes(2);
  });

  describe('changes', () => {
    const write = { ...grants, write: { noteLists: ['open'], unlistedNotes: false, taskLists: [] } };
    const add = { request: { tool: 'add_note', title: 'New', text: '- [ ] one', listId: 'open' }, grants: write, newId: '00000000-0000-4000-8000-000000000001' };

    it('writes once, saves, and says how to undo it', async () => {
      render(<AgentAccessBridge />);
      const mine = store.data.notes;
      const sent = await send(add);
      expect(sent).toMatchObject({ ok: true, answer: { result: { note: { id: add.newId, listId: 'open' } } }, undo: { kind: 'added_note' } });
      expect(sent.answer.result.saved).toBeUndefined();
      expect(store.data.notes).toHaveLength(3);
      for (const note of mine) expect(store.data.notes).toContain(note);
      expect([store.updates, flush.mock.calls.length]).toEqual([1, 1]);
      // A retry finds it and writes nothing.
      expect(await send(add)).toMatchObject({ ok: true, answer: { result: { alreadyThere: true } } });
      expect([store.updates, store.data.notes.length]).toEqual([1, 3]);
    });

    it.each<[string, () => object, string]>([
      ['a list open for reading only', () => ({ grants }), 'read_only'],
      ['another stamp', () => ({ stamp: 'old' }), 'confirm_again'],
      ['a workspace that is not being saved', () => ((store.blocked = true), {}), 'not_writable'],
      ['a workspace that did not load', () => ((store.unreadable = true), {}), 'not_ready'],
      ['malformed lists', () => ({ grants: { ...write, write: {} } }), 'not_found'],
    ])('writes nothing with %s', async (_name, prepare, error) => {
      render(<AgentAccessBridge />);
      const over = prepare();
      expect(await send({ ...add, ...over })).toMatchObject({ ok: false, error });
      expect([store.updates, flush.mock.calls.length]).toEqual([0, 0]);
    });

    it('writes nothing while the password is being changed, and works again afterwards', async () => {
      render(<AgentAccessBridge />);
      await withoutAgentWrites(async () => {
        expect(await send(add)).toMatchObject({ ok: false, error: 'not_ready' });
        expect([store.updates, store.data.notes.length]).toEqual([0, 2]);
        // Reading goes on.
        expect(await send()).toMatchObject({ ok: true });
      });
      await expect(withoutAgentWrites(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
      expect(await send(add)).toMatchObject({ ok: true, undo: { kind: 'added_note' } });
    });

    it('checks again on the workspace it writes to', async () => {
      render(<AgentAccessBridge />);
      // The first look sees the list; the user deletes it before the write.
      store.beforeUpdate = () => (store.data = { ...store.data, noteGroups: [] });
      expect(await send(add)).toMatchObject({ ok: false, error: 'not_found' });
      expect(store.data.notes).toHaveLength(2);
      expect(flush).not.toHaveBeenCalled();
    });

    describe('that replace words', () => {
      const taskGrants = { ...grants, taskLists: ['work'], write: { noteLists: [], unlistedNotes: false, taskLists: ['work'] } };
      const edit = { request: { tool: 'edit_task', id: 't', updatedAt: AT, title: 'New' }, grants: taskGrants, newId: add.newId, key: '11111111-1111-4111-8111-111111111111' };
      let kept: unknown[];
      let keep: () => Promise<{ ok: boolean; reason?: string }>;
      beforeEach(() => {
        store.data = {
          ...store.data,
          todoGroups: [{ id: 'work', name: 'Work', sortOrder: 0, createdAt: AT }],
          todoItems: [{ id: 't', groupId: 'work', title: 'Old', status: 'todo', done: false, createdAt: AT, updatedAt: AT }],
        } as unknown as AppData;
        kept = [];
        keep = async () => ({ ok: true });
        Object.assign(window.cadence!.agentAccess!, { keepWords: (p: unknown) => (kept.push(p), keep()) });
      });

      it('keep them in main before the change is made', async () => {
        render(<AgentAccessBridge />);
        store.beforeUpdate = () => expect(kept).toHaveLength(1);
        expect(await send(edit)).toMatchObject({ ok: true, undo: { kind: 'edit', fields: ['title'] } });
        expect(kept).toEqual([{ key: edit.key, words: { title: { before: 'Old', after: 'New' } } }]);
        expect(store.data.todoItems[0]!.title).toBe('New');
      });

      describe('of a note', () => {
        const editGrants = { ...grants, write: { noteLists: [], unlistedNotes: false, taskLists: [], editNoteLists: ['open'] } };
        const change = { ...edit, request: { tool: 'edit_note', id: 'n1', updatedAt: AT, appendText: 'more' }, grants: editGrants };

        it('keep title and text whole, then change it', async () => {
          render(<AgentAccessBridge />);
          expect(await send(change)).toMatchObject({ ok: true, undo: { kind: 'edit_note', id: 'n1' } });
          expect(kept).toEqual([{ key: edit.key, words: { title: { before: 'Seen', after: 'Seen' }, details: { before: { body: 'x' }, after: { body: 'x\n\nmore' } } } }]);
          expect(store.data.notes[0]).toMatchObject({ title: 'Seen', body: 'x\n\nmore' });
        });

        it('change nothing without the version, with an open editor, or when the user typed meanwhile', async () => {
          const before = store.data.notes[0];
          keep = async () => ({ ok: false, reason: 'history' });
          render(<AgentAccessBridge />);
          expect(await send(change)).toMatchObject({ ok: false, error: 'no_history' });
          // Opened while main kept the words.
          let close = () => {};
          keep = async () => ((close = registerNoteEditorBusyProbe('n1', () => false)), { ok: true });
          expect(await send(change)).toMatchObject({ ok: false, error: 'note_in_use' });
          close();
          expect(store.data.notes[0]).toBe(before);
          keep = async () => ((store.data = { ...store.data, notes: store.data.notes.map((n) => ({ ...n, body: 'mine' })) }), { ok: true });
          expect(await send(change)).toMatchObject({ ok: false, error: 'note_changed_since' });
          expect(store.data.notes[0]!.body).toBe('mine');
          expect(flush).not.toHaveBeenCalled();
        });
      });

      it('change nothing when main cannot keep them', async () => {
        keep = async () => ({ ok: false });
        render(<AgentAccessBridge />);
        expect(await send(edit)).toMatchObject({ ok: false, error: 'not_writable' });
        expect([store.updates, store.data.todoItems[0]!.title]).toEqual([0, 'Old']);
      });

      it('change nothing when the task changed while they were kept', async () => {
        keep = async () => {
          store.data = { ...store.data, todoItems: store.data.todoItems.map((t) => ({ ...t, title: 'Mine' })) };
          return { ok: true };
        };
        render(<AgentAccessBridge />);
        expect(await send(edit)).toMatchObject({ ok: false, error: 'changed_since' });
        expect(store.data.todoItems[0]!.title).toBe('Mine');
      });
    });

    it('makes a list main opened under a new stamp, and takes that stamp over with it', async () => {
      const id = '00000000-0000-4000-8000-0000000000aa';
      const opened = { ...grants, taskLists: [id], write: { noteLists: [], unlistedNotes: false, taskLists: [id], createTaskLists: true, madeTaskLists: [id] } };
      const list = { request: { tool: 'add_task_list', name: 'Payments' }, grants: opened, newId: id, stamp: 's2', previousStamp: 's1' };
      render(<AgentAccessBridge />);
      expect(await send(list)).toMatchObject({ ok: true, undo: { kind: 'added_list', id } });
      expect(store.data.agentAccessStamp).toBe('s2');
      expect(store.data.todoGroups.at(-1)).toMatchObject({ id, name: 'Payments' });
      // Only from the stamp it held.
      store.data = { ...store.data, agentAccessStamp: 'other' };
      expect(await send({ ...list, newId: '00000000-0000-4000-8000-0000000000bb' })).toMatchObject({ ok: false, error: 'confirm_again' });
      // Any other change keeps to its own stamp.
      expect(await send({ ...add, stamp: 's2', previousStamp: 'other' })).toMatchObject({ ok: false, error: 'confirm_again' });
    });

    it('says when the change is there but not on disk', async () => {
      flush.mockRejectedValueOnce(new Error('disk full'));
      render(<AgentAccessBridge />);
      expect(await send(add)).toMatchObject({ ok: true, answer: { result: { saved: false, warning: expect.stringContaining('Do not make it again') } }, undo: {} });
      expect(store.data.notes).toHaveLength(3);
    });
  });

  it('listens only while unlocked, loaded and allowed; a lock in between wins', async () => {
    const view = render(<AgentAccessBridge />);
    const early = ask!;
    session.phase = 'locked';
    view.rerender(<AgentAccessBridge />);
    expect(ask).toBeNull();
    await act(async () => early({ requestId: 'r', request: { tool: 'lists' }, grants, stamp: 's1' }));
    await vi.waitFor(() => expect(answers).toEqual([{ requestId: 'r', ok: false, error: 'locked' }]));
    session.phase = 'open';
    persist.ready = false;
    view.rerender(<AgentAccessBridge />);
    expect(ask).toBeNull();
    persist.ready = true;
    flags.features.agentAccess = false;
    view.rerender(<AgentAccessBridge />);
    expect(ask).toBeNull();
  });
});
