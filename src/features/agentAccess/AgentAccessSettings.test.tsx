import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../../core/model';
import type { AppData } from '../../model';
import type { AgentAccessClient, AgentAccessStatus } from '../../vite-env';
import { ConfirmProvider } from '../../components/ui/ConfirmProvider';
import { ToastProvider } from '../../components/ui/Toast';

const store = { data: normalizeData(null) as AppData, blocked: false };
const listeners = new Set<() => void>();
const order: string[] = [];
const actions = {
  getLatestSnapshot: () => store.data,
  isPersistBlocked: () => store.blocked,
  setAgentAccessStamp: (stamp: string) => {
    order.push(`stamp ${stamp}`);
    store.data = { ...store.data, agentAccessStamp: stamp };
    for (const l of listeners) l();
  },
  flushPendingSave: vi.fn(async () => void order.push('flush')),
  update: (fn: (d: AppData) => AppData) => {
    if (store.blocked) return false;
    store.data = fn(store.data);
    return true;
  },
};
vi.mock('../../providers/AppDataContext', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useAppDataActions: () => actions,
    useAppDataSelector: <T,>(sel: (d: AppData) => T) =>
      useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => sel(store.data)),
  };
});

const session = { refresh: vi.fn(async () => {}) };
vi.mock('../../providers/AuthContext', () => ({ useSession: () => session }));

import { AgentAccessSettings, agentAccessAvailable } from './AgentAccessSettings';
import { registerNoteEditorBusyProbe } from '../../lib/noteEditorBusy';
import { askToConnect } from './connectRequest';

const AT = '2026-12-20T09:00:00.000Z';
const group = (id: string, parentId?: string, extra = {}) => ({ id, name: id, sortOrder: 0, createdAt: AT, updatedAt: AT, parentId, ...extra });
const EMPTY = { noteLists: [], unlistedNotes: false, taskLists: [], hiddenNotes: [], hiddenTasks: [] };
let status: AgentAccessStatus;
let api: Record<string, ReturnType<typeof vi.fn>>;
let n = 0;

const client = (over: Partial<AgentAccessClient> = {}): AgentAccessClient => ({
  id: 'c1', kind: 'codex', name: 'Codex', createdAt: AT, paused: false, connected: false, entry: null, entryName: null, ...over,
});

/** What main would answer: a new stamp with every change. */
const changed = (over: Partial<AgentAccessStatus>) => {
  status = { ...status, ...over, stamp: `s${(n += 1)}` };
  return { ok: true, status };
};

beforeEach(() => {
  window.localStorage.setItem('cadence:settings:section:agent-access', '1');
  n = 0;
  order.length = 0;
  store.blocked = false;
  store.data = {
    ...normalizeData(null),
    agentAccessStamp: 's0',
    noteGroups: [group('Work'), group('Kafka', 'Work'), group('Old', undefined, { archived: true }), group('Home')],
    notes: [{ id: 'n1', title: 'Broker', body: 'Şifre: hunter', locked: false, groupId: 'Work', createdAt: AT, updatedAt: AT }],
    todoGroups: [{ id: 'Tasks', name: 'Tasks', createdAt: AT }],
  } as unknown as AppData;
  status = {
    supported: true, allowed: true, pinSet: true, unreadable: false, noKey: false, enabled: true, paused: false, stamp: 's0',
    grants: EMPTY, problem: null, clients: [], helperMissing: false, misplaced: false, command: { name: 'cadence', installed: false, path: '/h/.local/bin/cadence' },
  };
  api = {
    status: vi.fn(async () => status),
    setEnabled: vi.fn(async ({ enabled }) => changed({ enabled, grants: EMPTY, clients: enabled ? status.clients : [] })),
    setGrants: vi.fn(async ({ grants, pin }) => (pin === undefined && (grants.noteLists.length || grants.write) ? { ok: false, needsPin: true, error: 'x' } : pin === '1234' ? changed({ grants }) : { ok: false, error: 'Incorrect PIN.' })),
    agents: vi.fn(async () => ({ found: ['codex'], automatic: ['claude-code', 'codex', 'cursor'] })),
    connect: vi.fn(async ({ kind, pin, grants }) =>
      pin === '1234'
        ? { ...changed({ enabled: true, grants, clients: [client({ kind, entry: kind === 'opencode' ? null : 'pending' })] }), clientId: 'c1' }
        : { ok: false, error: 'Incorrect PIN.' },
    ),
    plan: vi.fn(async ({ entryName = 'cadence' }) => ({ ok: true, entryName, otherName: 'cadence-notes', state: 'free', where: '~/.codex/config.toml', text: `[mcp_servers.${entryName}]` })),
    addEntry: vi.fn(async ({ entryName }) => changed({ clients: [client({ entry: 'added', entryName })] })),
    cancelEntry: vi.fn(async () => ({ ok: true })),
    addedByHand: vi.fn(async () => changed({ clients: [client({ kind: 'opencode' })] })),
    setup: vi.fn(async () => ({ ok: true, steps: [{ label: 'Run in a terminal', text: 'claude mcp add cadence' }] })),
    revoke: vi.fn(async () => changed({ clients: [] })),
    activity: vi.fn(async () => ({ rows: [{ at: AT, client: 'c1', kind: 'claude-code', action: 'read', outcome: 'answered', records: 1, hidden: 1, ids: ['n1'], times: 3 }, { at: AT, client: '', kind: '', action: 'shortened', outcome: '', records: 4, hidden: 0, ids: [] }] })),
    undone: vi.fn(async () => ({ ok: true })),
    onChanged: vi.fn(() => () => {}),
  };
  window.cadence = { agentAccess: api, windowChrome: { platform: 'darwin' } } as unknown as typeof window.cadence;
});
afterEach(() => {
  cleanup();
  delete window.cadence;
});

async function show() {
  render(
    <ToastProvider>
      <ConfirmProvider>
        <AgentAccessSettings />
      </ConfirmProvider>
    </ToastProvider>,
  );
  await screen.findByText(/Let an AI assistant on this Mac/);
}
const openLists = async () => {
  press('Change what assistants can see');
  await screen.findByRole('dialog', { name: 'What assistants can see' });
};
/** The "…" menu of a connected assistant. */
const choose = async (item: string, name = 'ChatGPT and Codex') => {
  press(`More for ${name}`);
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};
const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
async function enterPin(confirm: string, pin = '1234') {
  await screen.findByLabelText('PIN');
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('PIN'), { target: { value: pin } });
  fireEvent.click(within(dialog).getByRole('button', { name: confirm }));
}

describe('AgentAccessSettings', () => {
  it('is offered only in the macOS app', () => {
    expect(agentAccessAvailable()).toBe(true);
    (window.cadence as any).windowChrome.platform = 'win32';
    expect(agentAccessAvailable()).toBe(false);
    delete window.cadence;
    expect(agentAccessAvailable()).toBe(false);
  });

  it('"Refresh connection" checks once at a time and says in one line what works or what to do', async () => {
    expect(api.refreshConnection).toBeUndefined();
    await show();
    expect(screen.queryByRole('button', { name: 'Refresh connection' })).toBeNull();
    cleanup();
    status = { ...status, clients: [client({ connected: true })] };
    let finish: (r: object) => void = () => {};
    api.refreshConnection = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    await show();
    const line = screen.getAllByRole('status').find((el) => el.textContent === '')!;
    press('Refresh connection');
    press('Refresh connection');
    expect(api.refreshConnection).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Refresh connection' })).toHaveProperty('disabled', true);
    expect(line.textContent).toBe('Checking the connection…');
    await act(async () => finish({ ok: true, result: 'works', status }));
    expect(line.textContent).toBe('Assistants can reach Cadence. If a chat still cannot, start a new chat there.');
    expect(screen.getByRole('button', { name: 'Refresh connection' })).toHaveProperty('disabled', false);
    for (const [result, said] of [
      ['paused', 'The connection works. Assistants are paused, so they read nothing until you resume them.'],
      ['no_answer', 'The helper program did not answer. Quit Cadence and open it again, then refresh once more.'],
    ]) {
      api.refreshConnection = vi.fn(async () => ({ ok: result === 'paused', result, status }));
      press('Refresh connection');
      await waitFor(() => expect(line.textContent).toBe(said));
    }
    expect(api.setPaused).toBeUndefined();
    expect(api.setGrants).not.toHaveBeenCalled();
  });

  it('"Refresh connection" names who cannot read yet, and waits while the notice above says what to do first', async () => {
    for (const [extra, said] of [
      [{ paused: true }, /^The connection works, but .+ is paused/],
      [{ entry: 'pending' as const }, /^The connection works\. Finish setting up .+ above\.$/],
    ] as const) {
      status = { ...status, clients: [client({ connected: true, ...extra })] };
      api.refreshConnection = vi.fn(async () => ({ ok: true, result: 'works', status }));
      await show();
      press('Refresh connection');
      await waitFor(() => expect(screen.getAllByRole('status').some((el) => said.test(el.textContent!))).toBe(true));
      cleanup();
    }
    status = { ...status, pinSet: false, clients: [client({ connected: true })] };
    await show();
    expect(screen.getByRole('button', { name: 'Refresh connection' })).toHaveProperty('disabled', true);
  });

  it('opens a list with its sub-lists after the PIN, then ties the workspace to the new settings and saves', async () => {
    await show();
    expect(screen.getByText(/Nothing yet/)).toBeTruthy();
    await openLists();
    expect(screen.queryByRole('checkbox', { name: 'Old' })).toBeNull();
    fireEvent.click(box('Work'));
    expect(box('Kafka').checked).toBe(true);
    fireEvent.click(box('Kafka'));
    expect(screen.getByText('1 list inside is closed')).toBeTruthy();
    press('Save lists');
    await enterPin('Open lists', '9');
    expect((await screen.findByRole('alert')).textContent).toBe('Incorrect PIN.');
    expect(order).toEqual([]);
    await enterPin('Open lists');
    await waitFor(() => expect(order).toEqual(['stamp s1', 'flush']));
    expect(api.setGrants).toHaveBeenLastCalledWith({ grants: { ...EMPTY, noteLists: ['Work'] }, pin: '1234' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('1 list open').parentElement!.textContent).toContain('Work');
  });

  it('lets assistants change a list only with a second tick and the PIN, and says who may then do what', async () => {
    status = { ...status, grants: { ...EMPTY, noteLists: ['Work', 'Kafka'], taskLists: ['Tasks'] }, clients: [client(), client({ id: 'c2', kind: 'claude-code' })] };
    await show();
    expect(screen.getByText('They can’t change anything.')).toBeTruthy();
    await openLists();
    expect(screen.queryByRole('checkbox', { name: 'Can add and label notes in Home' })).toBeNull();
    fireEvent.click(box('Can add and label notes in Work'));
    expect(box('Can add and label notes in Kafka').checked).toBe(true);
    fireEvent.click(box('Can add and label notes in Kafka'));
    fireEvent.click(box('Can add and change tasks in Tasks'));
    press('Save lists');
    await screen.findByLabelText('PIN');
    expect(screen.getByRole('dialog').textContent).toMatch(/In Work, Tasks they can also add and change things without asking you \(ChatGPT and Codex, Claude Code\)/);
    await enterPin('Allow');
    await waitFor(() => expect(order).toEqual(['stamp s1', 'flush']));
    expect(status.grants).toMatchObject({ noteLists: ['Work', 'Kafka'], write: { noteLists: ['Work'], unlistedNotes: false, taskLists: ['Tasks'] } });
    expect(await screen.findByText(/They can add and change: Work, Tasks/)).toBeTruthy();
  });

  it('lets assistants edit notes with a tick of its own and one PIN, and says so before and after', async () => {
    status = { ...status, grants: { ...EMPTY, noteLists: ['Work', 'Kafka'] }, clients: [client()] };
    await show();
    await openLists();
    expect(screen.queryByRole('checkbox', { name: 'Can edit notes in no list' })).toBeNull();
    fireEvent.click(box('Can edit notes in Work'));
    expect([box('Can edit notes in Kafka').checked, box('Can add and label notes in Work').checked]).toEqual([true, false]);
    press('Save lists');
    await screen.findByLabelText('PIN');
    const asked = screen.getByRole('dialog').textContent;
    expect(asked).toMatch(/In Work, Kafka they can also change notes that are already there/);
    expect(asked).not.toMatch(/add and change things/);
    await enterPin('Allow');
    await waitFor(() => expect(order).toEqual(['stamp s1', 'flush']));
    expect(status.grants!.write).toEqual({ noteLists: [], unlistedNotes: false, taskLists: [], editNoteLists: ['Work', 'Kafka'] });
    expect(await screen.findByText(/They can edit the notes in: Work, Kafka/)).toBeTruthy();
    expect(screen.queryByText('They can’t change anything.')).toBeNull();
  });

  it('closing a list closes what is inside it', async () => {
    status = { ...status, grants: { ...EMPTY, noteLists: ['Work', 'Kafka'] } };
    await show();
    await openLists();
    fireEvent.click(box('Work'));
    expect(box('Kafka').checked).toBe(false);
  });

  it('previews a closed list masked, and hides one note from there', async () => {
    await show();
    await openLists();
    press('Preview Work as an assistant');
    const dialog = await screen.findByRole('dialog', { name: /as an assistant sees it/ });
    // One dialog at a time: Escape would close both.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(dialog.textContent).toContain('⟦hidden:password#1⟧');
    expect(dialog.textContent).not.toContain('hunter');
    expect(dialog.textContent).toContain('1 hidden value');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Hide from assistants', hidden: true }));
    expect(dialog.textContent).toContain('0 notes');
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }));
    press('Save lists');
    await waitFor(() => expect(api.setGrants).toHaveBeenCalledWith({ grants: { ...EMPTY, hiddenNotes: ['n1'] } }));
  });

  it('previews the finished tasks of the archive by title only, to hide them one by one', async () => {
    const task = { groupId: 'Tasks', status: 'done', done: true, doneAt: AT, createdAt: AT, updatedAt: AT, archived: true, body: 'details' };
    store.data = { ...store.data, todoItems: [{ ...task, id: 't1', title: 'Paid the rent' }, { ...task, id: 't2', title: 'Shelved', status: 'todo', done: false }] } as unknown as AppData;
    await show();
    await openLists();
    press('Preview Tasks as an assistant');
    const dialog = await screen.findByRole('dialog', { name: /as an assistant sees it/ });
    expect(dialog.textContent).toContain('Paid the rent · archived');
    expect(dialog.textContent).toContain('Assistants see only the title and the date it was finished.');
    expect(dialog.textContent).not.toMatch(/details|Shelved/);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Hide from assistants', hidden: true }));
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }));
    press('Save lists');
    await waitFor(() => expect(api.setGrants).toHaveBeenCalledWith({ grants: { ...EMPTY, hiddenTasks: ['t1'] } }));
  });

  it('asks for a new confirmation when the workspace carries another stamp', async () => {
    store.data = { ...store.data, agentAccessStamp: 'other' };
    status = { ...status, grants: { ...EMPTY, noteLists: ['Home'] } };
    await show();
    expect(screen.getByText('Needs you')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Connect an assistant' }) as HTMLButtonElement).disabled).toBe(true);
    press('Confirm');
    // The PIN dialog names what is being accepted.
    expect((await screen.findByRole('dialog')).textContent).toContain('no assistant; Home');
    await enterPin('Confirm');
    await waitFor(() => expect(api.setEnabled).toHaveBeenCalledWith({ enabled: true, pin: '1234' }));
    await waitFor(() => expect(screen.queryByText('Needs you')).toBeNull());
  });

  it('disconnecting an agent does not accept the rest of settings that do not match', async () => {
    // An older settings file was put back: a list and an agent the user had removed are in it again.
    store.data = { ...store.data, agentAccessStamp: 'newer' };
    status = {
      ...status,
      grants: { ...EMPTY, noteLists: ['Work'] },
      clients: [client()],
    };
    await show();
    await choose('Disconnect');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(api.revoke).toHaveBeenCalled());
    await waitFor(() => expect(order).toContain('flush'));
    expect(order).toEqual(['flush']);
    expect(store.data.agentAccessStamp).toBe('newer');
    expect(screen.getByText('Needs you')).toBeTruthy();
  });

  describe('connect wizard', () => {
    const dialog = () => screen.findByRole('dialog');
    const type = async (label: string, value: string) => fireEvent.change(within(await dialog()).getByLabelText(label), { target: { value } });
    const click = async (name: string | RegExp) => fireEvent.click(await within(await dialog()).findByRole('button', { name }));
    async function toLists(agent: RegExp = /Codex/) {
      press(/^Connect (an assistant|another)$/);
      await click(agent);
    }
    async function toReview(agent?: RegExp) {
      await toLists(agent);
      fireEvent.click(within(await dialog()).getByRole('checkbox', { name: 'Home' }));
      await type('PIN', '1234');
      await click('Open lists and continue');
      await screen.findByText('[mcp_servers.cadence]');
    }

    it('chooses lists and takes the PIN before anything is made, shows the entry, adds it, and claims no more than it knows', async () => {
      status = { ...status, enabled: false, grants: null, stamp: null };
      await show();
      press(/^Connect (an assistant|another)$/);
      // What is installed comes first.
      await within(await dialog()).findByRole('button', { name: /^Claude Code/ });
      const names = within(await dialog()).getAllByRole('button').map((b) => b.textContent ?? '');
      expect(names.findIndex((n) => n.includes('Codex'))).toBeLessThan(names.findIndex((n) => n.includes('Claude Code')));
      await click(/Codex/);
      expect((within(await dialog()).getByRole('button', { name: 'Open lists and continue' }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(within(await dialog()).getByRole('checkbox', { name: 'Home' }));
      await type('PIN', '9');
      await click('Open lists and continue');
      expect((await screen.findByRole('alert')).textContent).toBe('Incorrect PIN.');
      expect(order).toEqual([]);
      await type('PIN', '1234');
      await click('Open lists and continue');
      expect(await screen.findByText('[mcp_servers.cadence]')).toBeTruthy();
      expect(api.connect).toHaveBeenLastCalledWith({ kind: 'codex', pin: '1234', grants: { ...EMPTY, noteLists: ['Home'] } });
      expect(order).toEqual(['stamp s1', 'flush']);
      expect(api.addEntry).not.toHaveBeenCalled();
      await click('Connect');
      expect(await screen.findByText('Cadence is set up for ChatGPT and Codex')).toBeTruthy();
      expect(screen.queryByText(/^Connected:/)).toBeNull();
      await click('Done');
      expect(api.revoke).not.toHaveBeenCalled();
      expect(order).toEqual(['stamp s1', 'flush', 'stamp s2', 'flush']);
    });

    it('leaving before the end deletes the key, and turns access off again if the wizard turned it on', async () => {
      await show();
      await toReview();
      await click('Cancel');
      await waitFor(() => expect(api.revoke).toHaveBeenCalledWith({ clientId: 'c1' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // The list opened on the way is closed again, without a PIN.
      expect(api.setGrants).toHaveBeenCalledWith({ grants: EMPTY });
      cleanup();
      status = { ...status, enabled: false, grants: null, clients: [] };
      await show();
      await toReview();
      await click('Cancel');
      await waitFor(() => expect(api.setEnabled).toHaveBeenCalledWith({ enabled: false }));
      expect(api.revoke).toHaveBeenCalledTimes(1);
    });

    it('sets a first PIN with the account password on the way', async () => {
      const authSetPin = vi.fn(async (_p: object): Promise<object> => ({ ok: false, error: 'Incorrect account password.' }));
      Object.assign(window.cadence!, { authSetPin });
      status = { ...status, pinSet: false };
      await show();
      await toLists();
      await type('Account password', 'nope');
      await type('New PIN', '4321');
      await type('Repeat PIN', '432');
      await click('Set PIN');
      expect((await within(await dialog()).findByRole('alert')).textContent).toContain('the same in both fields');
      expect(authSetPin).not.toHaveBeenCalled();
      await type('Repeat PIN', '4321');
      await click('Set PIN');
      await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('Incorrect account password.'));
      authSetPin.mockResolvedValueOnce({ ok: true });
      await type('Account password', 'right');
      await click('Set PIN');
      await screen.findByRole('button', { name: 'Open lists and continue' });
      expect(authSetPin).toHaveBeenLastCalledWith({ pin: '4321', accountPassword: 'right' });
      expect(session.refresh).toHaveBeenCalled();
    });

    it('leaves an entry of another program alone and offers another name', async () => {
      api.plan!.mockResolvedValueOnce({ ok: true, entryName: 'cadence', otherName: 'cadence-notes', state: 'taken', where: '', text: '' });
      await show();
      await toLists();
      fireEvent.click(within(await dialog()).getByRole('checkbox', { name: 'Home' }));
      await type('PIN', '1234');
      await click('Open lists and continue');
      expect(await screen.findByText(/“cadence” that Cadence did not make, so it stays/)).toBeTruthy();
      await click('Use “cadence-notes”');
      await screen.findByText('[mcp_servers.cadence-notes]');
      await click('Connect');
      await waitFor(() => expect(api.addEntry).toHaveBeenCalledWith({ clientId: 'c1', entryName: 'cadence-notes' }));
    });

    it('does not call an entry of another data folder foreign', async () => {
      api.plan!.mockResolvedValueOnce({ ok: true, entryName: 'cadence', otherName: 'cadence-notes', state: 'taken', byCadence: true, where: '', text: '' });
      await show();
      await toLists();
      fireEvent.click(within(await dialog()).getByRole('checkbox', { name: 'Home' }));
      await type('PIN', '1234');
      await click('Open lists and continue');
      expect(await screen.findByText(/from another copy of Cadence or another data folder, so it stays/)).toBeTruthy();
      expect(screen.queryByText(/did not make/)).toBeNull();
    });

    it('a failure says what happened, and the manual way always works', async () => {
      api.addEntry!.mockResolvedValueOnce({ ok: false, error: 'its own words', reason: 'failed', status: null });
      await show();
      await toReview();
      await click('Connect');
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('Cadence could not be added to ChatGPT and Codex');
      expect(alert.textContent).toContain('its own words');
      await click('Try again');
      await screen.findByText('[mcp_servers.cadence]');
      await click('Add it yourself instead');
      expect(await screen.findByText('claude mcp add cadence')).toBeTruthy();
      await click('I added it');
      await screen.findByText(/is set up for ChatGPT and Codex/);
      expect(api.addedByHand).toHaveBeenCalledWith({ clientId: 'c1' });
    });

    it('settings Cadence does not change, and agents it does not know, go the manual way', async () => {
      api.plan!.mockResolvedValueOnce({ ok: true, entryName: 'cadence', otherName: 'cadence-notes', state: 'unknown', where: '', text: '' });
      await show();
      await toLists();
      fireEvent.click(within(await dialog()).getByRole('checkbox', { name: 'Home' }));
      await type('PIN', '1234');
      await click('Open lists and continue');
      expect((await screen.findByRole('alert')).textContent).toContain('does not change these ChatGPT and Codex settings');
      await click('Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await toLists(/OpenCode/);
      // Opened the first time already.
      expect((within(await dialog()).getByRole('checkbox', { name: 'Home' }) as HTMLInputElement).checked).toBe(true);
      await type('PIN', '1234');
      await click('Open lists and continue');
      expect(await screen.findByText('claude mcp add cadence')).toBeTruthy();
      expect(api.addEntry).not.toHaveBeenCalled();
    });

    it('cancelling while Cursor asks goes back a step and keeps the key', async () => {
      let finish: (r: object) => void = () => {};
      api.addEntry!.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      api.cancelEntry!.mockImplementationOnce(async () => finish({ ok: false, error: '', reason: 'cancelled', status }));
      await show();
      await toReview(/Cursor/);
      await click('Connect');
      await screen.findByText('Say yes in Cursor to finish.');
      await click('Cancel');
      await screen.findByText('[mcp_servers.cadence]');
      expect(api.revoke).not.toHaveBeenCalled();
    });

    it('an agent’s link opens the wizard for that agent, says it came from outside, and leaves the rest to the user', async () => {
      askToConnect('nobody');
      askToConnect('codex');
      await show();
      expect((await dialog()).textContent).toContain('A link from outside Cadence opened this window');
      expect(within(await dialog()).getByLabelText('PIN')).toBeTruthy();
      expect(api.connect).not.toHaveBeenCalled();
      // Another one neither replaces nor changes the open wizard.
      act(() => askToConnect('cursor'));
      expect((await dialog()).textContent).toContain('asked ChatGPT and Codex to connect');
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      await click('Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.revoke).not.toHaveBeenCalled();
      cleanup();
      store.data = { ...store.data, agentAccessStamp: 'other' };
      askToConnect('codex');
      await show();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('names ChatGPT, says where it works, and what to do there next', async () => {
      await show();
      press('Connect an assistant');
      expect((await within(await dialog()).findByRole('button', { name: /^ChatGPT and Codex/ })).textContent).toContain('Work on this computer');
      await click('Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await toReview();
      expect((await dialog()).textContent).toContain('the settings ChatGPT and Codex share');
      await click('Connect');
      await screen.findByText(/Quit the ChatGPT app and open it again/);
      expect((await dialog()).textContent).toContain('ask in Work with this computer selected');
    });

    it('one left unfinished can be finished later, and stays listed when the window is closed', async () => {
      status = { ...status, clients: [client({ entry: 'pending', entryName: 'cadence' })] };
      await show();
      expect(screen.getByText('Not finished')).toBeTruthy();
      press('Finish setup');
      await screen.findByText('[mcp_servers.cadence]');
      await click('Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.revoke).not.toHaveBeenCalled();
      expect(api.connect).not.toHaveBeenCalled();
    });
  });

  it('names what a disconnect could not take out', async () => {
    status = { ...status, clients: [client({ entry: 'added', entryName: 'cadence' })] };
    api.revoke!.mockImplementationOnce(async () => ({ ...changed({ clients: [] }), byHand: [{ agent: 'ChatGPT or Codex', where: 'Delete from it', text: '[mcp_servers.cadence]' }] }));
    await show();
    await choose('Disconnect');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('[mcp_servers.cadence]')).toBeTruthy();
    expect(screen.getByText('ChatGPT or Codex: Delete from it')).toBeTruthy();
  });

  it('keeps unsaved list edits when something else changes or Escape is pressed, and drops them on Cancel', async () => {
    let onChanged = () => {};
    api.onChanged!.mockImplementation((cb: () => void) => ((onChanged = cb), () => {}));
    await show();
    await openLists();
    fireEvent.click(box('Home'));
    status = { ...status, clients: [client()] };
    act(() => onChanged());
    await screen.findByText('Connect another');
    expect(box('Home').checked).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect((await screen.findByRole('alert')).textContent).toContain('Save your changes');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.setGrants).not.toHaveBeenCalled();
    await openLists();
    expect(box('Home').checked).toBe(false);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows one sentence and one button until something is connected', async () => {
    api.activity!.mockResolvedValue({ rows: [] });
    status = { ...status, enabled: false, grants: null, stamp: null };
    await show();
    await waitFor(() => expect(api.activity).toHaveBeenCalled());
    const card = screen.getByText(/Let an AI assistant on this Mac/).parentElement!;
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['Connect an assistant']);
    expect(card.textContent).toContain('goes to that assistant’s provider');
    expect(card.querySelector('details')).toBeNull();
    cleanup();
    // What was read before access was turned off stays within reach.
    api.activity!.mockResolvedValue({ rows: [{ at: AT, client: 'c1', kind: 'codex', action: 'today', outcome: 'answered', records: 0, hidden: 0, ids: [] }] });
    await show();
    await screen.findByText('What assistants did before');
    press('Show what assistants did');
    expect((await screen.findByRole('listitem')).textContent).toContain('ChatGPT and Codex: Looked at today');
  });

  it('says the one thing that needs the user first', async () => {
    const alerts = () => screen.queryAllByRole('alert').map((a) => a.textContent);
    store.data = { ...store.data, agentAccessStamp: 'other' };
    status = { ...status, pinSet: false, misplaced: true, problem: 'path-too-long', paused: true };
    await show();
    expect(alerts()).toEqual([expect.stringContaining('PIN was removed')]);
    for (const [over, text] of [
      [{ pinSet: true }, 'check them and confirm'],
      [{ stamp: 'other' }, 'Applications folder'],
      [{ misplaced: false }, 'too deep'],
    ] as const) {
      cleanup();
      status = { ...status, ...over };
      await show();
      expect(alerts()).toEqual([expect.stringContaining(text)]);
    }
    cleanup();
    status = { ...status, problem: null };
    await show();
    expect(screen.getByRole('status', { name: '' }).textContent).toContain('Paused');
  });

  it('keeps every action within reach: setup, resuming, pausing, turning off, and the terminal command', async () => {
    Object.assign(api, { setPaused: vi.fn(async () => changed({ paused: true })), resumeClient: vi.fn(async () => changed({})), installCommand: vi.fn(async () => changed({})) });
    status = { ...status, clients: [client({ paused: true }), client({ id: 'c2', kind: 'cli', name: 'cadence command' })] };
    await show();
    press('Resume');
    await waitFor(() => expect(api.resumeClient).toHaveBeenCalledWith({ clientId: 'c1' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Pause all' }) as HTMLButtonElement).disabled).toBe(false));
    press('Pause all');
    expect(api.setPaused).toHaveBeenCalledWith({ paused: true });
    await choose('Show setup');
    expect(await screen.findByText('claude mcp add cadence')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));
    // The command is not an assistant: it is listed with its own section.
    const more = screen.getByText('More').closest('details')!;
    expect(more.open).toBe(false);
    expect(within(more).getByText('cadence command')).toBeTruthy();
    press('Install the cadence command');
    await enterPin('Install');
    await waitFor(() => expect(api.installCommand).toHaveBeenCalledWith({ pin: '1234' }));
    await choose('Disconnect', 'cadence command');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith({ clientId: 'c2' }));
  });

  it('is not offered from a disk image, and changes nothing while the workspace is not being saved', async () => {
    status = { ...status, enabled: false, misplaced: true };
    await show();
    expect(screen.getByText(/Applications folder/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Connect an assistant' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    status = { ...status, enabled: true, misplaced: false };
    store.blocked = true;
    await show();
    press('Turn off agent access');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByText(/not being saved/)).toBeTruthy();
    expect(api.setEnabled).not.toHaveBeenCalled();
  });

  it('shows what agents read by its title in the workspace', async () => {
    await show();
    press('Show what assistants did');
    const read = (await screen.findByText(/Broker/)).closest('li');
    const note = read!.nextElementSibling;
    expect(read!.textContent).toContain('Claude Code: Read · Broker · 1 hidden value · 3 times');
    expect(note!.textContent).toContain('4 older lines were removed');
  });

  it('shows whether assistants may make task lists: off unless it was turned on, and not at all while access is off', async () => {
    const toggle = () => screen.queryByRole('switch', { name: 'May create task lists' }) as HTMLInputElement | null;
    status = { ...status, grants: { ...EMPTY, taskLists: ['Tasks'], write: { noteLists: [], unlistedNotes: false, taskLists: ['Tasks'] } } };
    await show();
    expect(toggle()!.checked).toBe(false);
    expect(screen.getByText('Off. Turning it on asks for your PIN once.')).toBeTruthy();
    cleanup();

    status = { ...status, grants: { ...status.grants!, write: { ...status.grants!.write!, createTaskLists: true } } };
    await show();
    expect(toggle()!.checked).toBe(true);
    expect(screen.getByText('On. They can write only to lists they made. Each one is marked in To-dos.')).toBeTruthy();
    cleanup();

    status = { ...status, enabled: false, grants: null } as unknown as AgentAccessStatus;
    await show();
    expect(toggle()).toBeNull();
  });

  it('lets assistants make task lists after the PIN, and stops that without one', async () => {
    status = { ...status, grants: { ...EMPTY, taskLists: ['Tasks'] } };
    await show();
    const toggle = screen.getByRole('switch', { name: 'May create task lists' }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.getByText('Off. Turning it on asks for your PIN once.')).toBeTruthy();
    fireEvent.click(toggle);
    expect(await screen.findByRole('dialog', { name: 'Let assistants create task lists?' })).toBeTruthy();
    expect(screen.getByText(/Your other lists stay as they are/)).toBeTruthy();
    await enterPin('Allow');
    await screen.findByText('On. They can write only to lists they made. Each one is marked in To-dos.');
    expect(api.setGrants).toHaveBeenLastCalledWith({ grants: { ...EMPTY, taskLists: ['Tasks'], write: { noteLists: [], unlistedNotes: false, taskLists: [], createTaskLists: true } }, pin: '1234' });
    api.setGrants!.mockImplementation(async ({ grants }) => changed({ grants }));
    fireEvent.click(screen.getByRole('switch', { name: 'May create task lists' }));
    await screen.findByText('Off. Turning it on asks for your PIN once.');
    expect(api.setGrants).toHaveBeenLastCalledWith({ grants: { ...EMPTY, taskLists: ['Tasks'] } });
  });

  describe('undo', () => {
    const done = { client: 'c1', kind: 'codex', outcome: 'answered', records: 1, hidden: 0, at: AT };
    const task = { id: 't1', groupId: 'Tasks', title: 'Call', status: 'done', done: true, doneAt: AT, createdAt: AT, updatedAt: AT };
    const status1 = { ...done, action: 'set_status', ids: ['t1'], key: 'k1', undo: { kind: 'status', id: 't1', before: { status: 'todo', remindAt: '2027-01-01T00:00:00.000Z', notified: [] }, after: { status: 'done', doneAt: AT } } };
    const added = { ...done, action: 'add_note', ids: ['n1'], key: 'k2', undo: { kind: 'added_note', id: 'n1', updatedAt: AT } };
    const open = async (...rows: object[]) => {
      api.activity!.mockResolvedValue({ rows });
      store.data = { ...store.data, todoItems: [task] } as unknown as AppData;
      await show();
      press('Show what assistants did');
      return screen.findAllByRole('button', { name: /^Undo/ });
    };

    it('puts a status back with its reminder, saves, and marks the line', async () => {
      const [button] = await open(status1);
      expect(button!.closest('li')!.textContent).toContain('ChatGPT and Codex: Changed a task’s status · Call');
      fireEvent.click(button!);
      await waitFor(() => expect(api.undone).toHaveBeenCalledWith({ key: 'k1', step: { from: AT, to: store.data.todoItems[0]!.updatedAt } }));
      expect(store.data.todoItems[0]).toMatchObject({ status: 'todo', done: false, remindAt: '2027-01-01T00:00:00.000Z' });
      expect(order).toEqual(['flush']);
    });

    it('keeps the words of the change when the undo could not be written to disk', async () => {
      const [button] = await open(status1);
      actions.flushPendingSave.mockRejectedValueOnce(new Error('disk full'));
      fireEvent.click(button!);
      expect(await screen.findByText('Not saved yet')).toBeTruthy();
      expect(store.data.todoItems[0]).toMatchObject({ status: 'todo' });
      expect(api.undone).not.toHaveBeenCalled();
    });

    it('archives an added note, and asks first when it was changed since', async () => {
      store.data = { ...store.data, notes: store.data.notes.map((n) => ({ ...n, updatedAt: '2027-01-01T00:00:00.000Z' })) };
      const [button] = await open(added);
      fireEvent.click(button!);
      const dialog = await screen.findByRole('dialog');
      expect(store.data.notes[0]!.archived).toBeFalsy();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
      await waitFor(() => expect(api.undone).toHaveBeenCalledWith({ key: 'k2' }));
      expect(store.data.notes[0]).toMatchObject({ archived: true, body: 'Şifre: hunter' });
    });

    describe('of an added task', () => {
      const addTask = { ...done, action: 'add_task', ids: ['t1'], key: 'k5', undo: { kind: 'added_task', id: 't1', updatedAt: '2026-12-01T00:00:00.000Z' } };
      const step = { from: '2026-12-01T00:00:00.000Z', to: AT };

      it('does not ask when only the assistant changed it since', async () => {
        const buttons = await open(addTask, { ...status1, undo: { ...status1.undo, step } });
        fireEvent.click(buttons[0]!);
        await waitFor(() => expect(api.undone).toHaveBeenCalledWith({ key: 'k5' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(store.data.todoItems[0]).toMatchObject({ archived: true, title: 'Call' });
      });

      it('asks when a change since is not in the record', async () => {
        const buttons = await open(addTask, { ...status1, undo: { ...status1.undo, step: { ...step, to: '2026-12-02T00:00:00.000Z' } } });
        fireEvent.click(buttons[0]!);
        expect(await screen.findByText('Archive it anyway?')).toBeTruthy();
        expect(store.data.todoItems[0]).toEqual(task);
      });
    });

    it('puts a title back with the words main kept, and says so when they are gone', async () => {
      const edit = { ...done, action: 'edit_task', ids: ['t1'], key: 'k6', undo: { kind: 'edit', id: 't1', fields: ['title'], before: {}, after: {}, step: { from: 'a', to: AT } } };
      api.undoWords = vi.fn(async () => ({ ok: true, words: { title: { before: 'Old call', after: 'Call' } } }));
      const [button] = await open(edit);
      expect(button!.closest('li')!.textContent).toContain('Changed a task · Call');
      fireEvent.click(button!);
      await waitFor(() => expect(api.undone).toHaveBeenCalledWith({ key: 'k6', step: expect.any(Object) }));
      expect(api.undoWords).toHaveBeenCalledWith({ key: 'k6' });
      expect(store.data.todoItems[0]).toMatchObject({ title: 'Old call' });
      cleanup();
      api.undone!.mockClear();
      api.undoWords = vi.fn(async () => ({ ok: false, error: 'gone' }));
      const [again] = await open(edit);
      fireEvent.click(again!);
      expect(await screen.findByText(/no longer kept/)).toBeTruthy();
      expect(api.undone).not.toHaveBeenCalled();
    });

    it('puts a note back as it was, and not while it is open in the editor', async () => {
      const edit = { ...done, action: 'edit_note', ids: ['n1'], key: 'k7', undo: { kind: 'edit_note', id: 'n1', step: { from: 'a', to: AT } } };
      const now = store.data.notes[0]!;
      api.undoWords = vi.fn(async () => ({ ok: true, words: { title: { before: 'Old', after: now.title }, details: { before: { body: 'old text' }, after: { body: now.body } } } }));
      const close = registerNoteEditorBusyProbe('n1', () => false);
      const [button] = await open(edit);
      expect(button!.closest('li')!.textContent).toContain('Changed a note · Broker');
      fireEvent.click(button!);
      expect(await screen.findByText(/open in the editor/)).toBeTruthy();
      expect(store.data.notes[0]).toBe(now);
      close();
      fireEvent.click(button!);
      await waitFor(() => expect(api.undone).toHaveBeenCalledWith({ key: 'k7', step: expect.any(Object) }));
      expect(store.data.notes[0]).toMatchObject({ title: 'Old', body: 'old text' });
    });

    it('brings an archived task back', async () => {
      const [button] = await open({ ...done, action: 'archive_task', ids: ['t1'], key: 'k7', undo: { kind: 'archive', id: 't1', at: AT, tasks: [{ id: 't1' }], step: { from: 'a', to: AT } } });
      expect(button!.closest('li')!.textContent).toContain('Archived a task · Call');
      store.data = { ...store.data, todoItems: [{ ...task, archived: true, archivedAt: AT }] as never };
      fireEvent.click(button!);
      expect(await screen.findByText('Undone')).toBeTruthy();
      expect(store.data.todoItems[0]).toMatchObject({ archived: undefined, status: 'done' });
    });

    it('names both ends of a link and takes only that link away', async () => {
      const mine = { id: 'mine', noteId: 'other', todoId: 't1', createdAt: AT };
      store.data = { ...store.data, noteTodoLinks: [mine, { id: 'l1', noteId: 'n1', todoId: 't1', createdAt: AT }] };
      const link = { ...done, action: 'link_note', ids: ['t1'], key: 'k8', undo: { kind: 'link', id: 't1', noteId: 'n1', linkId: 'l1' } };
      const [button] = await open(link, { ...done, action: 'read', ids: ['t1', 'n1'], records: 2 }, { ...done, action: 'link_note', ids: ['t1'], key: 'k9' });
      expect(button!.closest('li')!.textContent).toContain('Linked a note to a task · Call · Broker');
      expect(screen.getByText(/Read · Call · 1 linked/)).toBeTruthy();
      expect(screen.getByText(/Linked a note to a task: they were linked already · Call/)).toBeTruthy();
      fireEvent.click(button!);
      await waitFor(() => expect(api.undone).toHaveBeenCalledWith({ key: 'k8' }));
      expect(store.data.noteTodoLinks).toEqual([mine]);
      expect(store.data.todoItems).toEqual([task]);
    });

    it('names the labels an assistant changed and takes the change back', async () => {
      const label = (id: string, name: string) => ({ id, name, color: 'blue', createdAt: AT, updatedAt: AT });
      const tasks = store.data.todoItems;
      store.data = { ...store.data, labels: [label('l1', 'Launch'), label('l2', 'Idea')], todoItems: tasks.map((t) => (t.id === 't1' ? { ...t, labelIds: ['l1'] } : t)) };
      const change = { ...done, action: 'set_labels', ids: ['t1'], key: 'k8', undo: { kind: 'labels', id: 't1', added: ['l1'], removed: [{ id: 'l2', at: 0 }, { id: 'gone', at: 1 }] } };
      const [button] = await open(change, { ...done, action: 'set_labels', ids: ['t1'], key: 'k9' }, { ...done, action: 'labels', ids: [], records: 0 });
      expect(button!.closest('li')!.textContent).toContain('Changed labels · Call · + Launch, − Idea, − a deleted label');
      expect(screen.getByText(/Changed labels: nothing to change · Call/)).toBeTruthy();
      expect(screen.getByText(/Looked at the labels/)).toBeTruthy();
      fireEvent.click(button!);
      await waitFor(() => expect(api.undone).toHaveBeenCalledWith({ key: 'k8' }));
      expect(store.data.todoItems.find((t) => t.id === 't1')!.labelIds).toEqual(['l2']);
    });

    it('says that an added task was linked to notes', async () => {
      const add = { ...done, action: 'add_task', ids: ['t1', 's1'], records: 2, key: 'k5', undo: { kind: 'added_task', id: 't1', updatedAt: AT, links: 2 } };
      const [button] = await open(add);
      expect(button!.closest('li')!.textContent).toContain('Added a task · Call · linked to 2 notes');
    });

    it('archives a list an assistant made and closes it to assistants', async () => {
      const id = 'made';
      status = { ...status, grants: { ...EMPTY, taskLists: ['Tasks', id], write: { noteLists: [], unlistedNotes: false, taskLists: [id], createTaskLists: true, madeTaskLists: [id] } } };
      const list = { ...done, action: 'add_task_list', ids: [id], key: 'k7', undo: { kind: 'added_list', id } };
      api.activity!.mockResolvedValue({ rows: [list] });
      store.data = { ...store.data, todoGroups: [...store.data.todoGroups, { id, name: 'Payments', sortOrder: 1, createdAt: AT }] } as unknown as AppData;
      await show();
      press('Show what assistants did');
      const [button] = await screen.findAllByRole('button', { name: /^Undo/ });
      expect(button!.closest('li')!.textContent).toContain('Made a task list · Payments');
      fireEvent.click(button!);
      await waitFor(() => expect(api.setGrants).toHaveBeenCalled());
      expect(store.data.todoGroups.find((g) => g.id === id)?.archived).toBe(true);
      const sent = api.setGrants!.mock.calls.at(-1)![0].grants;
      expect(sent.taskLists).toEqual(['Tasks']);
      expect(sent.write).toMatchObject({ taskLists: [], createTaskLists: true });
      expect(sent.write.madeTaskLists).toBeUndefined();
    });

    it('changes nothing when the task moved on or nothing is being saved, and offers no undo for the rest', async () => {
      const buttons = await open(
        { ...status1, undo: { ...status1.undo, after: { status: 'cancelled' } } },
        { ...added, undone: true },
        { ...done, action: 'add_task', ids: [], records: 0, outcome: 'refused', key: 'k3' },
        { ...done, action: 'add_task', ids: [], records: 0, outcome: 'started', key: 'k4' },
      );
      expect(buttons).toHaveLength(1);
      expect(screen.getByText(/Added a note · Broker · undone/)).toBeTruthy();
      expect(screen.getByText(/Added a task: not done/)).toBeTruthy();
      expect(screen.getByText(/before this was confirmed/)).toBeTruthy();
      fireEvent.click(buttons[0]!);
      expect(await screen.findByText(/changed again since/)).toBeTruthy();
      store.blocked = true;
      fireEvent.click(buttons[0]!);
      expect(await screen.findByText(/not being saved right now/)).toBeTruthy();
      expect(api.undone).not.toHaveBeenCalled();
      expect(store.data.todoItems[0]).toEqual(task);
    });
  });
});
