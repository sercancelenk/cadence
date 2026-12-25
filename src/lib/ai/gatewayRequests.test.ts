import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import released from './__fixtures__/gateway-requests-v2026.12.96.json';
import { setHostedProvidersAllowed } from './hostedProviders';
import { connectWindow, savedNow, sendFor, type GatewayCase } from './testing/gatewayRequests';

const { loadMain } = createRequire(import.meta.url)('../../../electron/testing/mainHarness.cjs');
const MAIN = path.resolve('electron/main.cjs');
const cases = released.cases as unknown as GatewayCase[];

let dir: string;
let main: ReturnType<typeof connectWindow>;
const start = (policy?: object) => {
  if (policy) fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify(policy));
  main = connectWindow(loadMain, MAIN, dir);
};
beforeEach(() => {
  // As shipped: only the custom gateway.
  setHostedProvidersAllowed(false);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-gateway-'));
});
afterEach(() => {
  main.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
  setHostedProvidersAllowed(true);
});

/** Recorded from the release itself: node scripts/compat/gateway-requests.mjs v2026.12.96 */
describe('a gateway set up in 2026.12.96', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s: the same request leaves, and the reply reads the same', async (_name, c) => {
    start();
    expect(await sendFor(c.saved, c.call)).toEqual({ result: c.result, requests: c.requests });
  });

  it('is written the same way by this version', () => {
    start();
    for (const c of cases) expect(savedNow(c.name), c.name).toEqual(c.saved);
  });

  it('the recording holds what it is meant to compare', () => {
    start();
    expect(cases.length).toBeGreaterThan(30);
    for (const c of cases) expect(c.requests, c.name).toHaveLength(1);
    expect(new Set(cases.map((c) => c.saved.gatewayFormat ?? 'openai-chat')).size).toBe(4);
    expect(JSON.stringify(cases)).not.toContain('connectionKind');
  });

  describe('with a company policy', () => {
    const c = cases.find((x) => x.name === 'openai-chat: one piece')!;
    const same = { result: c.result, requests: c.requests };

    it.each<[string, object]>([
      ['that lists the gateway’s host', { features: { aiAllowedHosts: ['127.0.0.1'] } }],
      ['written before aiHostedProviders existed', { features: { ai: true, aiPeople: false, sync: { cloud: false } } }],
      ['that lists the host and turns hosted providers off', { features: { ai: true, aiHostedProviders: false, aiAllowedHosts: ['*.corp.example.com', '127.0.0.1'] } }],
    ])('%s: it still works', async (_what, policy) => {
      start(policy);
      expect(await sendFor(c.saved, c.call)).toEqual(same);
    });

    it.each<[string, object]>([
      ['another host is allowed only', { features: { aiAllowedHosts: ['ai.corp.example.com'] } }],
      ['AI is off', { features: { ai: false } }],
    ])('%s: nothing is sent', async (_what, policy) => {
      start(policy);
      expect(await sendFor(c.saved, c.call)).toMatchObject({ result: { ok: false }, requests: [] });
    });
  });
});

describe('what main adds to a request', () => {
  it('nothing: the kind of connection and the class of data stay in Cadence', async () => {
    start();
    const sent = await sendFor(cases[0]!.saved, { kind: 'task', dataClass: 'people' });
    expect(sent.requests).toHaveLength(1);
    const text = JSON.stringify(sent.requests);
    for (const word of ['connectionKind', 'dataClass', 'requestId', '"people"', '"gateway"']) expect(text).not.toContain(word);
    expect(Object.keys(sent.requests[0]!.body as object).sort()).toEqual(['max_tokens', 'messages', 'model']);
  });

  it('a hosted provider is refused by main even when the window asks for it', async () => {
    start();
    const r = await window.cadence!.aiGatewayChat!({ requestId: 'r', baseUrl: 'https://api.openai.com/v1', path: '/x', headers: {}, body: '{}', dataClass: 'content', connectionKind: 'hosted' });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('turned off') });
  });
});
