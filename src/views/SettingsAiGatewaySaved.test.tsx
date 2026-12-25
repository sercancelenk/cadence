import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import released from '../lib/ai/__fixtures__/gateway-requests-v2026.12.96.json';
import type { AISettings } from '../model';
import type { AppData } from '../model';
import { patchAIConnection, removeAIConnection, setAIRoute, updateAISettings, upsertAIConnection } from '../core/actions';
import { emptyData, normalizeData } from '../core/model';
import { STORAGE_PREFIX } from '../lib/appBranding';
import { setHostedProvidersAllowed } from '../lib/ai/hostedProviders';

let data: AppData;
let writes = 0;
const act = <A extends unknown[]>(fn: (d: AppData, ...args: A) => AppData) => (...args: A) => {
  writes += 1;
  data = fn(data, ...args);
};
vi.mock('../AppDataContext', () => ({
  useAppData: () => ({
    data,
    updateAISettings: act(updateAISettings),
    upsertAIConnection: act(upsertAIConnection),
    patchAIConnection: act(patchAIConnection),
    removeAIConnection: act(removeAIConnection),
    setAIRoute: act(setAIRoute),
  }),
}));
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: async () => true }) }));

import { AISettingsSection } from './Settings';

/** As the workspace file holds it after a save and a restart. */
const stored = (): AISettings => JSON.parse(JSON.stringify(normalizeData(JSON.parse(JSON.stringify(data))).aiSettings));
const open = (saved: unknown) => {
  data = normalizeData({ ...emptyData(), aiSettings: saved });
  writes = 0;
  window.localStorage.setItem(`${STORAGE_PREFIX}:settings:section:ai`, '1');
  const view = render(<AISettingsSection />);
  return { again: () => view.rerender(<AISettingsSection />) };
};
const box = (label: RegExp, i = 0) => screen.getAllByLabelText(label)[i] as HTMLInputElement;
const save = (i = 0) => screen.getAllByRole('button', { name: 'Save' })[i] as HTMLButtonElement;
const type = (label: RegExp, value: string, i = 0) => fireEvent.change(box(label, i), { target: { value } });
/** What a test of the connection found; a changed model makes it stale, as before. */
const withoutProbe = ({ defaultMeta, gatewayFormat, ...rest }: AISettings) => ({
  ...rest,
  people: defaultMeta?.allowPeopleData,
  // The form has always written the default format as "not set".
  format: gatewayFormat ?? 'openai-chat',
});

const cases = (released.cases as unknown as { name: string; saved: AISettings }[]).filter((c) => !c.name.startsWith('only') && !/another task/.test(c.name));
// The form has always removed a slash at the end of the address, so 2026.12.96 never saved one from this screen.
const mains = cases.filter((c) => c.saved.provider === 'gateway' && !c.saved.baseUrl!.endsWith('/'));
const extras = cases.filter((c) => c.saved.connections?.length);

beforeEach(() => setHostedProvidersAllowed(false));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  setHostedProvidersAllowed(true);
});

describe('gateway settings of 2026.12.96 in the new AI Assistant screen', () => {
  it.each(mains.map((c) => [c.name, c.saved] as const))('%s: opening it, and saving with one field changed and changed back, keeps every field', (_name, saved) => {
    const { again } = open(saved);
    expect(writes).toBe(0);
    // Nothing to save yet.
    expect(save().disabled).toBe(true);
    expect(stored()).toEqual(saved);

    type(/^Model/, 'other');
    fireEvent.click(save());
    expect(withoutProbe(stored())).toEqual({ ...withoutProbe(saved), model: 'other' });
    again();
    type(/^Model/, saved.model!);
    fireEvent.click(save());
    expect(writes).toBe(2);
    expect(withoutProbe(stored())).toEqual(withoutProbe(saved));
  });

  it.each(extras.map((c) => [c.name, c.saved] as const))('%s: renaming the extra gateway keeps the rest of it', (_name, saved) => {
    open(saved);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Second' }));
    type(/^Connection name/, 'Renamed');
    const editor = box(/^Connection name/).closest('.ai-conn-editor') as HTMLElement;
    fireEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(writes).toBe(1);
    expect(stored()).toEqual({ ...saved, connections: [{ ...saved.connections![0]!, name: 'Renamed' }] });
  });

  it('shows what is in effect under "More options" and "Use more than one gateway"', () => {
    open(mains.find((c) => c.name === 'own auth header, key alone')!.saved);
    expect(screen.getByText('More options').closest('details')!.open).toBe(true);
    expect(box(/^Auth header/).value).toBe('x-api-key');
    expect(box(/^API key/).value).toBe('fake-main-key');
    cleanup();
    open(extras[0]!.saved);
    expect(screen.getByText('Use more than one gateway').closest('details')!.open).toBe(true);
  });
});
