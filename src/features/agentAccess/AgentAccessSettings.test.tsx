import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../../core/model';
import type { AppData } from '../../model';
import type { AgentAccessStatus } from '../../vite-env';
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

import { AgentAccessSettings, agentAccessAvailable } from './AgentAccessSettings';

const AT = '2026-12-20T09:00:00.000Z';
const group = (id: string, parentId?: string, extra = {}) => ({ id, name: id, sortOrder: 0, createdAt: AT, updatedAt: AT, parentId, ...extra });
const EMPTY = { noteLists: [], unlistedNotes: false, taskLists: [], hiddenNotes: [], hiddenTasks: [] };
let status: AgentAccessStatus;
let api: Record<string, ReturnType<typeof vi.fn>>;
let n = 0;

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
    grants: EMPTY, problem: null, clients: [], helperMissing: false, command: { name: 'cadence', installed: false, path: '/h/.local/bin/cadence' },
  };
  api = {
    status: vi.fn(async () => status),
    setEnabled: vi.fn(async ({ enabled }) => changed({ enabled, grants: EMPTY, clients: enabled ? status.clients : [] })),
    setGrants: vi.fn(async ({ grants, pin }) => (pin === undefined ? { ok: false, needsPin: true, error: 'x' } : pin === '1234' ? changed({ grants }) : { ok: false, error: 'Incorrect PIN.' })),
    connect: vi.fn(async ({ kind }) => ({
      ...changed({ clients: [{ id: 'c1', kind, name: 'Claude Code', createdAt: AT, paused: false, connected: false }] }),
      clientId: 'c1',
    })),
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
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(true);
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
      clients: [{ id: 'c1', kind: 'codex', name: 'Codex', createdAt: AT, paused: false, connected: false }],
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

  it('connects an agent, shows what to run, keeps unsaved list edits, and disconnects', async () => {
    await show();
    fireEvent.click(box('Home'));
    press('Connect');
    await enterPin('Connect');
    expect(await screen.findByText('claude mcp add cadence')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));
    expect(box('Home').checked).toBe(true);
    press('Disconnect');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith({ clientId: 'c1' }));
  });

  it('needs a PIN first, and changes nothing while the workspace is not being saved', async () => {
    status = { ...status, enabled: false, pinSet: false, grants: null, stamp: null };
    await show();
    expect(screen.getByText(/Set a PIN first/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Turn on agent access' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    status = { ...status, pinSet: true };
    store.blocked = true;
    await show();
    press('Turn on agent access');
    await enterPin('Turn on');
    expect((await screen.findByRole('alert')).textContent).toContain('not being saved');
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
