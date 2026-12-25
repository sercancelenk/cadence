import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../../core/model';
import type { AppData } from '../../model';

const session = { phase: 'open' as string };
const persist = { ready: true };
const flags = { features: { agentAccess: true } };
const store = { data: normalizeData(null) as AppData, unreadable: false, blocked: false };
vi.mock('../../providers/AuthContext', () => ({ useSession: () => session }));
vi.mock('../../lib/features', () => ({ useFeatures: () => flags }));
vi.mock('../../providers/AppDataContext', () => ({
  usePersistStatus: () => persist,
  useAppDataActions: () => ({
    getLatestSnapshot: () => store.data,
    isWorkspaceUnreadable: () => store.unreadable,
    isPersistBlocked: () => store.blocked,
    flushPendingSave: flush,
    setAgentAccessStamp: (stamp: string) => void (store.data = { ...store.data, agentAccessStamp: stamp }),
  }),
}));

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
