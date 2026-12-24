/**
 * The JSON / YAML screen keeps the last keystrokes in a short buffer; the PIN lock takes that screen away, and
 * its link to account recovery replaces the whole workspace. Nothing typed may fall between the two.
 *
 * Real AppDataProvider, AuthProvider and AuthGate, a fake bridge.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, normalizeData, type AppData } from '../core/model';
import { useDebouncedEmit } from '../hooks/useDebouncedEmit';
import { AccountProvider, useAccount } from './AccountContext';
import { AppDataProvider, useAppData } from './AppDataContext';
import { AuthGate, AuthProvider, useSession } from './AuthContext';

const AT = '2026-12-20T09:00:00.000Z';
const TAB = { id: 'tab-1', name: 'Config', content: '{}', language: 'json', createdAt: AT, updatedAt: AT };
let failSaves = false;
const saved: string[] = [];

/** Stands for the JSON / YAML editor: same buffer hook, same store action. */
function BufferedEditor() {
  const { data, patchStructuredTab } = useAppData();
  const { lockSession } = useSession();
  const tab = data.utilityStructuredTabs?.[0];
  const { schedule } = useDebouncedEmit(60_000, (text) => patchStructuredTab(tab!.id, { content: text }));
  if (!tab) return null;
  return (
    <>
      <textarea aria-label="json" defaultValue={tab.content} onChange={(e) => schedule(e.target.value)} />
      <button onClick={lockSession}>Lock now</button>
    </>
  );
}

function Shell() {
  const { user } = useAccount();
  if (!user) return null;
  return (
    <AppDataProvider key={user.id}>
      <AuthProvider>
        <AuthGate>
          <BufferedEditor />
        </AuthGate>
      </AuthProvider>
    </AppDataProvider>
  );
}

beforeEach(() => {
  failSaves = false;
  saved.length = 0;
  window.location.hash = '';
  let generation = 1;
  (window as unknown as { cadence: unknown }).cadence = {
    accountSession: async () => ({ user: { id: 'u1', email: 'ok@cadence.app' } }),
    accountHasLegacyData: async () => ({ has: false }),
    loadDataResult: async () => ({ ok: true, data: normalizeData({ ...emptyData(), utilityStructuredTabs: [TAB] }) as AppData, writeGeneration: 1 }),
    onSaveError: () => () => undefined,
    saveData: async (payload: { utilityStructuredTabs?: { content: string }[] }) => {
      if (failSaves) return { ok: false, reason: 'io', error: 'disk full' };
      saved.push(payload.utilityStructuredTabs?.[0]?.content ?? '');
      generation += 1;
      return { ok: true, writeGeneration: generation };
    },
    authStatus: async () => ({ enabled: true }),
    authVerify: async ({ pin }: { pin: string }) => ({ ok: pin === '1234' }),
  };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
  delete (window as unknown as { cadence?: unknown }).cadence;
  vi.restoreAllMocks();
});

const unlock = async () => {
  fireEvent.change(await screen.findByPlaceholderText('PIN'), { target: { value: '1234' } });
  fireEvent.click(screen.getByRole('button', { name: /unlock/i }));
  return screen.findByLabelText('json');
};
const typeAndLock = async (text: string) => {
  fireEvent.change(await unlock(), { target: { value: text } });
  fireEvent.click(screen.getByText('Lock now'));
  await screen.findByPlaceholderText('PIN');
};
const openRecovery = async () => {
  fireEvent.click(screen.getByRole('button', { name: /forgot pin/i }));
  const link = await screen.findByRole('button', { name: /recovery codes/i });
  await act(async () => {
    fireEvent.click(link);
  });
};

describe('edits still in the editor buffer when the app locks', () => {
  it('are on disk before account recovery replaces the workspace', async () => {
    render(<AccountProvider><Shell /></AccountProvider>);
    await typeAndLock('{"typed":"just before the lock"}');
    await openRecovery();
    await waitFor(() => expect(window.location.hash).toBe('#/recover?from=lock'));
    expect(saved.at(-1)).toBe('{"typed":"just before the lock"}');
  });

  it('keep the lock screen open while they cannot be saved, and are there after unlocking', async () => {
    render(<AccountProvider><Shell /></AccountProvider>);
    await typeAndLock('{"typed":"disk is full"}');
    failSaves = true;
    await openRecovery();
    expect(await screen.findByText(/could not be saved yet/)).toBeTruthy();
    expect(window.location.hash).toBe('');
    fireEvent.click(screen.getByRole('button', { name: /back to pin entry/i }));
    expect(((await unlock()) as HTMLTextAreaElement).value).toBe('{"typed":"disk is full"}');
  });
});
