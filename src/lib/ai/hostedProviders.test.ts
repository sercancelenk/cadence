import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, normalizeData } from '../../core/model';
import { updateAISettings } from '../../core/actions';
import type { AISettings } from '../../model';
import shipped from '../../../electron/defaultPolicy.json';
import { PRESET_LABELS, PRESETS, parsePolicy, resolveFeatures } from '../features';
import { askAI } from '../ai';
import { hasUsableConnection, listConnections, resolveConnection, turnedOffDefaultAsExtra } from './connections';
import { embedTexts } from './embeddings';
import { setHostedProvidersAllowed } from './hostedProviders';
import { restoreAiSecrets, stripAiSecrets } from './secrets';
import { runAiTask } from './runTask';
import type { AiTask } from './types';

const gateway = { id: 'g1', name: 'Company', provider: 'gateway' as const, baseUrl: 'https://ai.corp.example.com/v1', model: 'm' };
const claudeExtra = { id: 'c1', name: 'My Claude', provider: 'anthropic' as const, apiKey: 'sk-claude-key-1234' };
const openai: AISettings = { provider: 'openai', apiKey: 'sk-default-key-1234', model: 'gpt-5.4-mini' };
const task = { id: 't', dataClass: 'content', needsJson: false, allowsFocusNote: false, build: () => ({ system: 's', user: 'u' }), parse: () => ({ ok: true, value: 1 }) } as unknown as AiTask<string, number>;

const fetchSpy = vi.fn();
beforeEach(() => {
  setHostedProvidersAllowed(false);
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  setHostedProvidersAllowed(true);
  vi.unstubAllGlobals();
});

describe('what ships', () => {
  it('hosted providers are off in the shipped policy, for a plain install, every preset and a policy that is silent about them', () => {
    expect(shipped.features.aiHostedProviders).toBe(false);
    expect(resolveFeatures(null, null).features).toMatchObject({ ai: true, aiHostedProviders: false, agentAccess: true });
    expect(resolveFeatures(null, 'work-standard').features.aiHostedProviders).toBe(false);
    const silent = parsePolicy({ path: '/p', features: { ai: true } });
    expect(resolveFeatures(silent, null).features).toMatchObject({ ai: true, aiHostedProviders: false });
  });

  it('the profile descriptions say what the profiles do with AI', () => {
    expect(PRESETS['work-standard']).toMatchObject({ ai: true, aiHostedProviders: false });
    expect(PRESET_LABELS['work-standard'].description).toContain('AI Assistant works only through your own or your company’s gateway');
    expect(PRESETS['work-strict']).toMatchObject({ ai: false, agentAccess: false });
    expect(PRESET_LABELS['work-strict'].description).toContain('AI is off, your company’s gateway included');
  });

  it('a policy turns them on with one key, but never without ai, and a value that is not a boolean is ignored', () => {
    const on = parsePolicy({ path: '/p', features: { aiHostedProviders: true } });
    expect(resolveFeatures(on, null).features.aiHostedProviders).toBe(true);
    const noAi = parsePolicy({ path: '/p', features: { ai: false, aiHostedProviders: true } });
    expect(resolveFeatures(noAi, null).features.aiHostedProviders).toBe(false);
    expect(parsePolicy({ path: '/p', features: { ai: true, aiHostedProviders: 'yes' } })?.features).toEqual({ ai: true });
  });
});

describe('a turned-off connection is never used and never replaced', () => {
  it('is still listed, so its key can be seen and removed, but does not make AI available', () => {
    expect(listConnections(openai).map((c) => c.turnedOff)).toEqual([true]);
    expect(hasUsableConnection(openai)).toBe(false);
    expect(hasUsableConnection({ ...openai, connections: [gateway] })).toBe(true);
  });

  it.each<[string, AISettings, string]>([
    ['the default', { ...openai, connections: [gateway] }, 'OpenAI ChatGPT'],
    ['the routed one', { provider: 'gateway', baseUrl: gateway.baseUrl, model: 'm', connections: [claudeExtra], routing: { content: 'c1' } }, 'My Claude'],
    ['a task route', { provider: 'gateway', baseUrl: gateway.baseUrl, model: 'm', connections: [claudeExtra], routing: { tasks: { t: 'c1' } } }, 'My Claude'],
    ['the default behind a route whose connection is gone', { ...openai, connections: [gateway], routing: { content: 'gone' } }, 'OpenAI ChatGPT'],
    ['a default whose key a restore did not bring back', { provider: 'openai', connections: [gateway] }, 'OpenAI ChatGPT'],
    ['a routed one without its key', { provider: 'gateway', baseUrl: gateway.baseUrl, model: 'm', connections: [{ ...claudeExtra, apiKey: undefined }], routing: { content: 'c1' } }, 'My Claude'],
    ['the first extra when there is no default', { connections: [claudeExtra, gateway] }, 'My Claude'],
  ])('%s: refused by name, nothing goes to the gateway instead', async (_what, settings, name) => {
    expect(resolveConnection(settings, 'content', 't')).toEqual({ ok: false, reason: 'provider-off', name });
    const r = await runAiTask({ task, input: 'x', settings, features: { ai: true, aiPeople: true, aiFocusNote: true } });
    expect(r).toMatchObject({ ok: false, reason: 'not-configured' });
    expect((r as { message: string }).message).toContain(`Nothing was sent. “${name}”`);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a gateway the user chose still works', () => {
    const s: AISettings = { ...openai, connections: [gateway], routing: { content: 'g1' } };
    expect(resolveConnection(s, 'content', 't')).toMatchObject({ ok: true, connection: { id: 'g1' }, fellBack: false });
    expect(resolveConnection(s, 'people', 't')).toMatchObject({ ok: false, reason: 'provider-off' });
  });

  it('the engine itself refuses, also for embeddings', async () => {
    await expect(askAI({ settings: openai, messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow(/OpenAI is turned off/);
    await expect(embedTexts({ settings: { ...openai, embeddingModel: 'e' }, texts: ['x'], dataClass: 'content' })).rejects.toThrow(/turned off/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('saved keys stay', () => {
  it('loading leaves a hosted default, extras and routes exactly as they were', () => {
    const ai: AISettings = { ...openai, connections: [claudeExtra], routing: { content: 'c1' } };
    const loaded = normalizeData(JSON.parse(JSON.stringify({ ...emptyData(), aiSettings: ai })));
    expect(JSON.parse(JSON.stringify(loaded.aiSettings))).toEqual(ai);
  });

  it('a gateway saved as the default moves the old one, key included, to the extra connections; turned on again, it works', () => {
    const before: AISettings = { ...openai, defaultMeta: { name: 'Work OpenAI', allowPeopleData: true } };
    const kept = turnedOffDefaultAsExtra(before, 'kept')!;
    const after = normalizeData(
      JSON.parse(JSON.stringify(updateAISettings({ ...emptyData(), aiSettings: before }, { provider: 'gateway', baseUrl: gateway.baseUrl, model: 'm', apiKey: '', connections: [kept] }))),
    ).aiSettings!;
    expect(after).toMatchObject({ provider: 'gateway', connections: [{ id: 'kept', name: 'Work OpenAI', provider: 'openai', apiKey: 'sk-default-key-1234', model: 'gpt-5.4-mini', allowPeopleData: true }] });
    setHostedProvidersAllowed(true);
    expect(resolveConnection({ ...after, routing: { content: 'kept' } }, 'content', 't')).toMatchObject({ ok: true, connection: { id: 'kept' } });
  });

  it('restoring an export from before or after the move gives the key back to the hosted connection only', () => {
    const at = (aiSettings: AISettings) => ({ ...emptyData(), aiSettings });
    const kept = turnedOffDefaultAsExtra(openai, 'kept')!;
    const moved: AISettings = { provider: 'gateway', baseUrl: gateway.baseUrl, model: 'm', connections: [kept] };
    expect(restoreAiSecrets(stripAiSecrets(at(openai)), at(moved)).aiSettings?.apiKey).toBe('sk-default-key-1234');
    const later = restoreAiSecrets(stripAiSecrets(at(moved)), at(openai)).aiSettings!;
    expect(later.connections![0]).toMatchObject({ id: 'kept', apiKey: 'sk-default-key-1234' });
    expect(later.apiKey).toBeUndefined();
    // Two different keys for the same provider: no guessing.
    const two = { ...moved, connections: [kept, { ...kept, id: 'k2', apiKey: 'sk-other-key-1234' }] };
    expect(restoreAiSecrets(stripAiSecrets(at(openai)), at(two)).aiSettings?.apiKey).toBeUndefined();
  });

  it('has nothing to move for a gateway, or when hosted providers are on', () => {
    expect(turnedOffDefaultAsExtra({ provider: 'gateway', apiKey: 'k' }, 'x')).toBeNull();
    setHostedProvidersAllowed(true);
    expect(turnedOffDefaultAsExtra(openai, 'x')).toBeNull();
  });
});
