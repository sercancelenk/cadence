import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AISettings } from '../model';
import { STORAGE_PREFIX } from '../lib/appBranding';
import { removeAIConnection as realRemove, updateAISettings as realUpdate } from '../core/actions';
import { emptyData } from '../core/model';
import { setHostedProvidersAllowed } from '../lib/ai/hostedProviders';

const confirm = vi.fn(async () => true);
const updateAISettings = vi.fn();
const removeAIConnection = vi.fn();
let aiSettings: AISettings | undefined;

vi.mock('../AppDataContext', () => ({ useAppData: () => ({ data: { aiSettings }, updateAISettings, removeAIConnection }) }));
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm }) }));

import { AISettingsSection } from './Settings';

function mount(saved?: AISettings) {
  aiSettings = saved;
  window.localStorage.setItem(`${STORAGE_PREFIX}:settings:section:ai`, '1');
  return render(<AISettingsSection />);
}
const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const applied = () => realUpdate({ ...emptyData(), aiSettings }, updateAISettings.mock.calls.at(-1)![0]).aiSettings;

const hosted: AISettings = { provider: 'openai', apiKey: 'sk-openai-secret', model: 'gpt-5.4-mini' };

beforeEach(() => {
  setHostedProvidersAllowed(false);
  updateAISettings.mockClear();
  removeAIConnection.mockClear();
  confirm.mockClear();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  setHostedProvidersAllowed(true);
});

describe('Settings → AI Assistant as shipped (gateway only)', () => {
  it('asks a new user for an address, a key and a model, and names no hosted provider', () => {
    mount();
    expect(screen.queryByLabelText('Provider')).toBeNull();
    expect(screen.queryByLabelText(/^Start from a template/)).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Claude|ChatGPT|Google Gemini \(|hosted/i);
    expect(screen.getByText('More options').closest('details')!.open).toBe(false);
    type(/^Gateway address/, 'https://ai.corp.example.com/v1');
    type(/^Model/, 'team/x');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(applied()).toMatchObject({ provider: 'gateway', baseUrl: 'https://ai.corp.example.com/v1', model: 'team/x' });
    expect(applied()?.connections).toBeUndefined();
  });

  it('opens "More options" when something saved there is in effect', () => {
    mount({ provider: 'gateway', baseUrl: 'https://gw.example.com/v1', model: 'm', authHeader: 'x-key' });
    expect(screen.getByText('More options').closest('details')!.open).toBe(true);
  });

  describe('someone who used a hosted provider', () => {
    it('is told why it stopped, and its key and model are not put into the gateway form', () => {
      mount(hosted);
      const box = screen.getByRole('complementary', { name: 'Turned-off connections' });
      expect(within(box).getByText(/OpenAI ChatGPT\s+is turned off/)).toBeTruthy();
      expect(within(box).getByText(/kept on this device/)).toBeTruthy();
      expect(field(/^API key/).value).toBe('');
      expect(field(/^Model/).value).toBe('');
      expect(document.body.innerHTML).not.toContain('sk-openai-secret');
      expect(updateAISettings).not.toHaveBeenCalled();
    });

    it('keeps the old key when a gateway is saved', () => {
      mount({ ...hosted, connections: [{ id: 'e', name: 'Extra', provider: 'gateway', baseUrl: 'https://e.example.com/v1', model: 'e' }] });
      type(/^Gateway address/, 'https://gw.example.com/v1');
      type(/^Model/, 'm');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      const after = applied()!;
      expect(after).toMatchObject({ provider: 'gateway', apiKey: undefined, model: 'm' });
      expect(after.connections).toHaveLength(2);
      expect(after.connections![1]).toMatchObject({ provider: 'openai', name: 'OpenAI ChatGPT', apiKey: 'sk-openai-secret', model: 'gpt-5.4-mini' });
    });

    it('cannot save over it when there is no room to keep it', () => {
      mount({ ...hosted, connections: Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, name: `E${i}`, provider: 'gateway' as const })) });
      type(/^Gateway address/, 'https://gw.example.com/v1');
      type(/^Model/, 'm');
      expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByText(/Remove one to add your gateway/)).toBeTruthy();
    });

    it('can delete the saved key, only after confirming, and gateway fields saved next to it stay', async () => {
      const saved: AISettings = { ...hosted, baseUrl: 'https://old.example.com/v1' };
      mount(saved);
      confirm.mockResolvedValueOnce(false);
      const remove = () => screen.getByRole('button', { name: 'Remove OpenAI ChatGPT' });
      fireEvent.click(remove());
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      expect(updateAISettings).not.toHaveBeenCalled();
      fireEvent.click(remove());
      await waitFor(() => expect(updateAISettings).toHaveBeenCalledTimes(1));
      expect(applied()?.provider).toBeUndefined();
      expect(applied()?.apiKey).toBeUndefined();
      expect(applied()?.baseUrl).toBe('https://old.example.com/v1');
    });

    it('deleting the key keeps a gateway draft that is not saved yet, and a saved API format', async () => {
      const extra = { id: 'g', name: 'GW', provider: 'gateway' as const, baseUrl: 'https://g.example.com/v1', model: 'm' };
      const view = mount({ ...hosted, connections: [extra] });
      type(/^Gateway address/, 'https://draft.example.com/v1');
      fireEvent.click(screen.getByRole('button', { name: 'Remove OpenAI ChatGPT' }));
      await waitFor(() => expect(updateAISettings).toHaveBeenCalledTimes(1));
      aiSettings = applied();
      view.rerender(<AISettingsSection />);
      expect(field(/^Gateway address/).value).toBe('https://draft.example.com/v1');
      expect(aiSettings?.connections).toEqual([extra]);
      cleanup();
      mount({ ...hosted, gatewayFormat: 'anthropic', connections: [extra] });
      fireEvent.click(screen.getByRole('button', { name: 'Remove OpenAI ChatGPT' }));
      await waitFor(() => expect(updateAISettings).toHaveBeenCalledTimes(2));
      expect(applied()?.gatewayFormat).toBe('anthropic');
    });

    it('a turned-off extra is removed by id and the others stay', async () => {
      const gw = { id: 'g', name: 'GW', provider: 'gateway' as const, baseUrl: 'https://g.example.com/v1', model: 'm' };
      mount({ provider: 'gateway', baseUrl: 'https://m.example.com/v1', model: 'm', connections: [{ id: 'c', name: 'My Claude', provider: 'anthropic', apiKey: 'sk-c-12345678' }, gw], routing: { content: 'c' } });
      expect(within(screen.getByRole('list', { name: 'Connections' })).queryByText('My Claude')).toBeNull();
      const route = screen.getByLabelText('Notes and tasks') as HTMLSelectElement;
      expect(route.selectedOptions[0]!.textContent).toBe('My Claude (turned off)');
      expect(screen.getByText(/My Claude is turned off, so nothing is sent/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Remove My Claude' }));
      await waitFor(() => expect(removeAIConnection).toHaveBeenCalledWith('c'));
      expect(realRemove({ ...emptyData(), aiSettings }, 'c').aiSettings?.connections).toEqual([gw]);
    });
  });
});
