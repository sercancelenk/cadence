/** Changing the language with the real workspace provider: no reload while an edit exists only in memory. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../../core/model';
import { UI_LANGUAGE_STORAGE_KEY } from '../../lib/i18n/language';
import { hasUnsavedEdits } from '../../lib/pendingSaveFlush';

vi.mock('../../providers/AccountContext', () => {
  const account = { user: { id: 'user-1' } };
  return { useAccount: () => account };
});

import { AppDataProvider, useAppData } from '../../providers/AppDataContext';
import { LanguageSetting } from './LanguageSetting';

let api: ReturnType<typeof useAppData>;
function Probe() {
  api = useAppData();
  return null;
}
const reload = vi.fn();
type Cadence = Record<string, unknown>;
const healthyLoad = async () => ({ ok: true, data: normalizeData(null), writeGeneration: 1 });

async function mount(cadence: Cadence) {
  (window as unknown as { cadence: Cadence }).cadence = cadence;
  render(
    <AppDataProvider>
      <Probe />
      <LanguageSetting reload={reload} />
    </AppDataProvider>,
  );
  await waitFor(() => expect(api.ready).toBe(true));
}
const type = (lastTeamId: string) => act(() => void api.update((d) => ({ ...d, lastTeamId }), 'structural'));
const chooseTurkish = () => fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
const storedLanguage = () => localStorage.getItem(UI_LANGUAGE_STORAGE_KEY);

beforeEach(() => {
  localStorage.clear();
  reload.mockClear();
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: Cadence }).cadence;
});

describe('LanguageSetting with a workspace', () => {
  it('writes the last edit, then reloads', async () => {
    const saved: Array<{ lastTeamId?: string }> = [];
    await mount({
      loadDataResult: healthyLoad,
      saveData: async (payload: { lastTeamId?: string }) => {
        saved.push(payload);
        return { ok: true, writeGeneration: saved.length + 1 };
      },
    });
    type('just typed');
    expect(hasUnsavedEdits()).toBe(true);
    chooseTurkish();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(saved.at(-1)?.lastTeamId).toBe('just typed');
    expect(hasUnsavedEdits()).toBe(false);
  });

  it('also writes an edit that arrives while the first one is being written', async () => {
    const saved: Array<{ lastTeamId?: string }> = [];
    let release: () => void = () => {};
    await mount({
      loadDataResult: healthyLoad,
      saveData: async (payload: { lastTeamId?: string }) => {
        if (saved.length === 0) await new Promise<void>((r) => (release = r));
        saved.push(payload);
        return { ok: true, writeGeneration: saved.length + 1 };
      },
    });
    type('before');
    chooseTurkish();
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    type('from quick note');
    await act(async () => release());
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(saved.at(-1)?.lastTeamId).toBe('from quick note');
  });

  it('stays when writes fail, also when a newer save hides the failed one', async () => {
    let calls = 0;
    await mount({
      loadDataResult: healthyLoad,
      saveData: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, calls === 1 ? 600 : 5));
        return { ok: false, reason: 'io', error: 'disk full' };
      },
    });
    type('before');
    chooseTurkish();
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    type('from quick note');
    expect(await screen.findByText(/could not be saved, so the language was not changed/, undefined, { timeout: 4000 })).toBeTruthy();
    expect(calls).toBeGreaterThan(1);
    expect(reload).not.toHaveBeenCalled();
    expect(storedLanguage()).toBeNull();
  });

  const failedLoad = async () => ({ ok: false, reason: 'parse', error: 'x', writeGeneration: 3 });

  it('changes the language when the workspace could not be opened: there is nothing to lose', async () => {
    await mount({ loadDataResult: failedLoad, saveData: vi.fn() });
    chooseTurkish();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(storedLanguage()).toBe('tr');
  });

  it('nothing can be typed into that empty workspace, so nothing holds the language back', async () => {
    const saveData = vi.fn();
    await mount({ loadDataResult: failedLoad, saveData });
    act(() => api.dismissDataLossSuspicion());
    type('typed after dismissing');
    expect(api.isPersistBlocked()).toBe(true);
    chooseTurkish();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(saveData).not.toHaveBeenCalled();
    expect(storedLanguage()).toBe('tr');
  });
});
