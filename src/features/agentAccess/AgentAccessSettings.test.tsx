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
    setGrants: vi.fn(async ({ grants, pin }) => (pin === undefined && grants.noteLists.length ? { ok: false, needsPin: true, error: 'x' } : pin === '1234' ? changed({ grants }) : { ok: false, error: 'Incorrect PIN.' })),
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
  await screen.findByText(/Let AI agents on this Mac/);
}
const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
async function enterPin(confirm: string, pin = '1234') {
  const dialog = await screen.findByRole('dialog');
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

  it('opens a list with its sub-lists after the PIN, then ties the workspace to the new settings and saves', async () => {
    await show();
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
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save lists' })).toBeNull());
  });

  it('closing a list closes what is inside it', async () => {
    status = { ...status, grants: { ...EMPTY, noteLists: ['Work', 'Kafka'] } };
    await show();
    fireEvent.click(box('Work'));
    expect(box('Kafka').checked).toBe(false);
  });

  it('previews a closed list masked, and hides one note from there', async () => {
    await show();
    press('Preview Work as an agent');
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('⟦hidden:password#1⟧');
    expect(dialog.textContent).not.toContain('hunter');
    expect(dialog.textContent).toContain('1 hidden value');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Hide from agents', hidden: true }));
    expect(dialog.textContent).toContain('0 notes');
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }));
    press('Save lists');
    await waitFor(() => expect(api.setGrants).toHaveBeenCalledWith({ grants: { ...EMPTY, hiddenNotes: ['n1'] } }));
  });

  it('asks for a new confirmation when the workspace carries another stamp', async () => {
    store.data = { ...store.data, agentAccessStamp: 'other' };
    await show();
    expect(screen.getByText('Needs you')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Connect an agent' }) as HTMLButtonElement).disabled).toBe(true);
    press('Confirm');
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
    press('Disconnect');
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
      press('Connect an agent');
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
      press('Connect an agent');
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
      expect(await screen.findByText('Cadence is set up for Codex')).toBeTruthy();
      expect(screen.queryByText('Codex is connected')).toBeNull();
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
      await click('Use “cadence-notes”');
      await screen.findByText('[mcp_servers.cadence-notes]');
      await click('Connect');
      await waitFor(() => expect(api.addEntry).toHaveBeenCalledWith({ clientId: 'c1', entryName: 'cadence-notes' }));
    });

    it('a failure says what happened, and the manual way always works', async () => {
      api.addEntry!.mockResolvedValueOnce({ ok: false, error: 'its own words', reason: 'failed', status: null });
      await show();
      await toReview();
      await click('Connect');
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('Cadence could not be added to Codex');
      expect(alert.textContent).toContain('its own words');
      await click('Try again');
      await screen.findByText('[mcp_servers.cadence]');
      await click('Add it yourself instead');
      expect(await screen.findByText('claude mcp add cadence')).toBeTruthy();
      await click('I added it');
      await screen.findByText(/is set up for Codex/);
      expect(api.addedByHand).toHaveBeenCalledWith({ clientId: 'c1' });
    });

    it('settings Cadence does not change, and agents it does not know, go the manual way', async () => {
      api.plan!.mockResolvedValueOnce({ ok: true, entryName: 'cadence', otherName: 'cadence-notes', state: 'unknown', where: '', text: '' });
      await show();
      await toLists();
      fireEvent.click(within(await dialog()).getByRole('checkbox', { name: 'Home' }));
      await type('PIN', '1234');
      await click('Open lists and continue');
      expect((await screen.findByRole('alert')).textContent).toContain('does not change these Codex settings');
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
      expect((await dialog()).textContent).toContain('asked Codex to connect');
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

    it('says where a connection works, and that an extension in the Claude app is uninstalled there', async () => {
      await show();
      press('Connect an agent');
      expect((await within(await dialog()).findByRole('button', { name: /^Codex/ })).textContent).toContain('ChatGPT app');
      await click(/^Claude Desktop/);
      fireEvent.click(within(await dialog()).getByRole('checkbox', { name: 'Home' }));
      await type('PIN', '1234');
      await click('Open lists and continue');
      await screen.findByText(/The Claude app opens and asks you/);
      await click('Connect');
      await screen.findByText('Cadence is set up for Claude Desktop');
      await click('Done');
      api.revoke!.mockImplementationOnce(async () => ({ ...changed({ clients: [] }), byHand: [{ agent: 'Claude Desktop', where: 'Uninstall Cadence in its Settings, under Extensions', text: '' }] }));
      press('Disconnect');
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Disconnect' }));
      expect(await screen.findByText('Claude Desktop: Uninstall Cadence in its Settings, under Extensions')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    });

    it('one left unfinished can be finished later, and stays listed when the window is closed', async () => {
      status = { ...status, clients: [client({ entry: 'pending', entryName: 'cadence' })] };
      await show();
      expect(screen.getByText(/Not finished/)).toBeTruthy();
      press('Finish');
      await screen.findByText('[mcp_servers.cadence]');
      await click('Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.revoke).not.toHaveBeenCalled();
      expect(api.connect).not.toHaveBeenCalled();
    });
  });

  it('keeps unsaved list edits, and names what a disconnect could not take out', async () => {
    status = { ...status, clients: [client({ entry: 'added', entryName: 'cadence' })] };
    api.revoke!.mockImplementationOnce(async () => ({ ...changed({ clients: [] }), byHand: [{ agent: 'Codex', where: 'Delete from it', text: '[mcp_servers.cadence]' }] }));
    await show();
    fireEvent.click(box('Home'));
    press('Disconnect');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('[mcp_servers.cadence]')).toBeTruthy();
    expect(screen.getByText('Codex: Delete from it')).toBeTruthy();
    expect(box('Home').checked).toBe(true);
  });

  it('is not offered from a disk image, and changes nothing while the workspace is not being saved', async () => {
    status = { ...status, enabled: false, misplaced: true };
    await show();
    expect(screen.getByText(/Applications folder/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Connect an agent' }) as HTMLButtonElement).disabled).toBe(true);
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
    press('Show what agents read');
    const [read, note] = await screen.findAllByRole('listitem');
    expect(read!.textContent).toContain('Claude Code: Read · Broker · 1 hidden value · 3 times');
    expect(note!.textContent).toContain('4 older lines were removed');
  });
});
