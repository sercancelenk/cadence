/**
 * `isWorkspaceUnreadable()`: true after a load that left an empty scaffold in memory (so exports refuse), false
 * otherwise, and cleared by whatever replaces that scaffold.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData, type AppData } from '../core/model';

const account = vi.hoisted(() => ({ user: { id: 'user-1' } as { id: string } | null }));
vi.mock('./AccountContext', () => ({ useAccount: () => ({ user: account.user }) }));

import { AppDataProvider, useAppData } from './AppDataContext';

let api: ReturnType<typeof useAppData>;
function Probe() {
  api = useAppData();
  return null;
}

type Load = Record<string, unknown>;
const healthy = (): Load => ({ ok: true, data: normalizeData(null) as AppData, writeGeneration: 1 });
const failed = (reason: string): Load => ({ ok: false, reason, error: `load failed: ${reason}`, writeGeneration: 3 });

let nextLoad: Load;
function install() {
  (window as unknown as { cadence: unknown }).cadence = {
    loadDataResult: vi.fn(async () => nextLoad),
    saveData: vi.fn(async () => ({ ok: true, writeGeneration: 9 })),
    importWorkspace: vi.fn(async () => ({ ok: true, writeGeneration: 8 })),
  };
}

function mount() {
  return render(
    <AppDataProvider>
      <Probe />
    </AppDataProvider>,
  );
}

beforeEach(() => {
  account.user = { id: 'user-1' };
  localStorage.clear();
  install();
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('isWorkspaceUnreadable', () => {
  it.each(['unsupported-version', 'bad-key', 'no-key', 'parse', 'io'])('is true when the load failed with %s', async (reason) => {
    nextLoad = failed(reason);
    mount();
    await waitFor(() => expect(api.ready).toBe(true));
    expect(api.isWorkspaceUnreadable()).toBe(true);
    expect(api.isPersistBlocked()).toBe(true);
  });

  it('is false after a healthy load', async () => {
    nextLoad = healthy();
    mount();
    await waitFor(() => expect(api.ready).toBe(true));
    expect(api.isWorkspaceUnreadable()).toBe(false);
  });

  it('is false for a write conflict, which blocks writes but leaves real data in memory', async () => {
    nextLoad = healthy();
    mount();
    await waitFor(() => expect(api.ready).toBe(true));
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    cadence.saveData = vi.fn(async () => ({ ok: false, reason: 'write-conflict', writeGeneration: 9 }));
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'x' }), 'typing');
      await api.flushPendingSave().catch(() => undefined);
    });
    expect(api.isPersistBlocked()).toBe(true);
    expect(api.isWorkspaceUnreadable()).toBe(false);
  });

  async function mountUnreadable() {
    nextLoad = failed('bad-key');
    const view = mount();
    await waitFor(() => expect(api.ready).toBe(true));
    expect(api.isWorkspaceUnreadable()).toBe(true);
    return view;
  }

  it('is cleared by a reload that opens the workspace', async () => {
    await mountUnreadable();
    nextLoad = healthy();
    await act(async () => {
      await api.reload({ afterExternalReplace: true });
    });
    expect(api.isWorkspaceUnreadable()).toBe(false);
  });

  it('stays set when the reload cannot open it either', async () => {
    await mountUnreadable();
    nextLoad = failed('io');
    await act(async () => {
      await api.reload({ afterExternalReplace: true });
    });
    expect(api.isWorkspaceUnreadable()).toBe(true);
  });

  it('is cleared by an import that opens', async () => {
    await mountUnreadable();
    nextLoad = healthy();
    await act(async () => {
      await api.importWorkspace(normalizeData(null) as AppData);
    });
    expect(api.isWorkspaceUnreadable()).toBe(false);
  });

  it('is cleared by replaceAll', async () => {
    await mountUnreadable();
    await act(async () => {
      api.replaceAll(normalizeData(null) as AppData);
    });
    expect(api.isWorkspaceUnreadable()).toBe(false);
  });

  it('is cleared when the account signs out, and follows the next account\'s load', async () => {
    const view = await mountUnreadable();
    account.user = null;
    view.rerender(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(false));
    expect(api.isWorkspaceUnreadable()).toBe(false);

    nextLoad = healthy();
    account.user = { id: 'user-2' };
    view.rerender(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));
    expect(api.isWorkspaceUnreadable()).toBe(false);
  });
});
