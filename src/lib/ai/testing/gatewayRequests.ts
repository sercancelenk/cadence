/**
 * What a person's saved gateway settings make Cadence send: the settings go through the task runner, the real main
 * process and a local server that writes down every request. `scripts/compat/gateway-requests.mjs` runs this file inside
 * an OLD release to record what that release saves and sends; `gatewayRequests.test.ts` runs it in the current code and
 * compares. It therefore imports only what both have. Every key in here is made up.
 */
import http from 'node:http';
import Module from 'node:module';
import type { AddressInfo } from 'node:net';
import type { AIConnection, AISettings, AppData } from '../../../model';
import { setAIRoute, updateAISettings, upsertAIConnection, type AISettingsPatch } from '../../../core/actions';
import { emptyData, normalizeData } from '../../../core/model';
import { listConnections } from '../connections';
import { embedTexts } from '../embeddings';
import { runAiTask } from '../runTask';
import type { AiTask } from '../types';

const PORT = '20128';
const address = (path = '') => `http://127.0.0.1:${PORT}${path}`;

type Call =
  | { kind: 'task'; id?: string; dataClass?: 'content' | 'people'; json?: boolean; stream?: boolean; image?: boolean; turns?: boolean }
  | { kind: 'embed' };
export type SentRequest = { method: string; path: string; headers: Record<string, string>; body: unknown };
export type GatewayCase = { name: string; saved: AISettings; call: Call; result: unknown; requests: SentRequest[] };

const main = (patch: AISettingsPatch) => (d: AppData) => updateAISettings(d, { provider: 'gateway', baseUrl: address('/v1'), model: 'team/model-1', ...patch });
const extra = (c: Partial<AIConnection>) => (d: AppData) =>
  upsertAIConnection(d, { id: 'x1', name: 'Second', provider: 'gateway', baseUrl: address('/second/v1'), model: 'second-model', apiKey: 'fake-second-key', ...c });
const taskRoute = (id: string) => (d: AppData) => updateAISettings(d, { routing: { ...d.aiSettings?.routing, tasks: { [id]: 'x1' } } });
const formats = ['openai-chat', 'openai-responses', 'anthropic', 'gemini'] as const;
const full: AISettingsPatch = {
  apiKey: 'fake-main-key',
  extraHeaders: [
    { name: 'x-tenant', value: 'my team' },
    { name: 'X-Trace', value: 'on' },
  ],
};

const CASES: { name: string; save: ((d: AppData) => AppData)[]; call: Call }[] = [
  ...formats.flatMap((gatewayFormat) => {
    const save = [main({ ...full, gatewayFormat: gatewayFormat === 'openai-chat' ? '' : gatewayFormat })];
    return [
      { name: `${gatewayFormat}: one piece`, save, call: { kind: 'task' as const } },
      { name: `${gatewayFormat}: streamed`, save, call: { kind: 'task' as const, stream: true, turns: true } },
      { name: `${gatewayFormat}: JSON`, save, call: { kind: 'task' as const, json: true } },
      { name: `${gatewayFormat}: picture`, save: [main({ ...full, gatewayFormat, defaultMeta: { capabilities: ['vision'] } })], call: { kind: 'task' as const, image: true } },
      ...(gatewayFormat === 'anthropic' ? [] : [{ name: `${gatewayFormat}: embeddings`, save: [main({ ...full, gatewayFormat, embeddingModel: 'embed-1' })], call: { kind: 'embed' as const } }]),
    ];
  }),
  { name: 'no key', save: [main({})], call: { kind: 'task' } },
  { name: 'own auth header, key alone', save: [main({ ...full, authHeader: 'x-api-key', authScheme: 'raw' })], call: { kind: 'task' } },
  { name: 'own auth header with Bearer', save: [main({ ...full, authHeader: 'x-gateway-auth', authScheme: 'bearer' })], call: { kind: 'task' } },
  { name: 'key and model in the path, with a query', save: [main({ apiKey: 'fake-main-key', authScheme: 'none', requestPath: '/deployments/{model}/chat?api-version=2026-01-01&key={apiKey}' })], call: { kind: 'task', stream: true } },
  { name: 'own Gemini path, streamed', save: [main({ apiKey: 'fake-main-key', gatewayFormat: 'gemini', requestPath: '/custom/{model}:generateContent?tier=a' })], call: { kind: 'task', stream: true } },
  { name: 'max_completion_tokens', save: [main({ apiKey: 'fake-main-key', maxTokensField: 'max_completion_tokens' })], call: { kind: 'task' } },
  { name: 'address without a path and with a slash', save: [main({ baseUrl: address('/') })], call: { kind: 'task' } },
  { name: 'old own instructions stay unsent', save: [main({ systemPrompt: 'Answer like a pirate' })], call: { kind: 'task' } },
  { name: '1:1 notes on the main gateway', save: [main({ ...full, defaultMeta: { allowPeopleData: true } })], call: { kind: 'task', dataClass: 'people' } },
  { name: 'an extra gateway, not routed: main is used', save: [main(full), extra({})], call: { kind: 'task' } },
  { name: 'notes routed to an extra gateway', save: [main(full), extra({ gatewayFormat: 'anthropic', extraHeaders: [{ name: 'x-second', value: '2' }] }), (d) => setAIRoute(d, 'content', 'x1')], call: { kind: 'task', stream: true } },
  { name: 'only 1:1 notes routed, a note: main is used', save: [main(full), extra({}), (d) => setAIRoute(d, 'people', 'x1')], call: { kind: 'task' } },
  { name: 'only 1:1 notes routed, a 1:1 note', save: [main(full), extra({ allowPeopleData: true }), (d) => setAIRoute(d, 'people', 'x1')], call: { kind: 'task', dataClass: 'people' } },
  { name: 'one task routed to an extra gateway', save: [main(full), extra({ requestPath: '/chat' }), taskRoute('extract')], call: { kind: 'task', id: 'extract', json: true } },
  { name: 'another task than the routed one', save: [main(full), extra({}), taskRoute('extract')], call: { kind: 'task', id: 'ask' } },
  { name: 'no main connection, an extra gateway only', save: [extra({ gatewayFormat: 'openai-responses' })], call: { kind: 'task' } },
  { name: 'a route to a gateway that is gone', save: [main(full), (d) => updateAISettings(d, { routing: { content: 'gone' } })], call: { kind: 'task' } },
];

/** The settings as they stand in the workspace file after this release saved them. */
const savedBy = (steps: ((d: AppData) => AppData)[]): AISettings =>
  JSON.parse(JSON.stringify(normalizeData(JSON.parse(JSON.stringify(steps.reduce((d, step) => step(d), emptyData())))).aiSettings));

const REPLY = {
  choices: [{ message: { content: 'fine' }, finish_reason: 'stop' }],
  status: 'completed',
  output_text: 'fine',
  content: [{ type: 'text', text: 'fine' }],
  stop_reason: 'end_turn',
  candidates: [{ content: { parts: [{ text: 'fine' }] }, finishReason: 'STOP' }],
  data: [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [0, 1] }],
  embeddings: [{ values: [1, 0] }, { values: [0, 1] }],
};
/** Set by the HTTP library, not by Cadence, and different from one Node version to the next. */
const LIBRARY_HEADERS = /^(host|connection|accept|accept-.*|user-agent|content-length|sec-.*)$/;

async function startServer() {
  const requests: SentRequest[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !LIBRARY_HEADERS.test(k)).sort()) as Record<string, string>;
      requests.push({ method: req.method!, path: req.url!, headers, body: JSON.parse(body) });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(REPLY));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { requests, port: String((server.address() as AddressInfo).port), stop: () => new Promise((done) => server.close(done)) };
}

type Main = { handlers: Map<string, (event: object, req: unknown) => Promise<unknown>>; dispose: () => void };
type LoadMain = (file: string, options: { userDataDir?: string; extend: (stub: { net: object }) => void }) => Main;

/** The window's side of the bridge (electron/preload.cjs), straight into the handlers of a real main process. */
export function connectWindow(loadMain: LoadMain, mainFile: string, userDataDir?: string): Main {
  // The test window has its own AbortSignal, which Node's fetch does not take.
  const fetchWithoutSignal = (url: string, { signal: _signal, ...init }: RequestInit) => fetch(url, init);
  let electron: { net: object } | null = null;
  const h = loadMain(mainFile, {
    userDataDir,
    extend: (stub) => {
      stub.net = { ...stub.net, fetch: fetchWithoutSignal };
      electron = stub;
    },
  });
  // Main asks for Electron's `net` only when it sends something, long after it was loaded.
  const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const load = loader._load;
  loader._load = function patched(this: unknown, request, ...rest) {
    return request === 'electron' ? electron : load.call(this, request, ...rest);
  };
  const send = (channel: string, req: unknown, onChunk?: (piece: string) => void) =>
    h.handlers.get(channel)!({ sender: { once: () => {}, isDestroyed: () => false, send: (_c: string, m: { piece: string }) => onChunk?.(m.piece) } }, req);
  window.cadence = {
    aiGatewayChat: (req: unknown) => send('ai:gatewayChat', req),
    aiGatewayStream: (req: unknown, onChunk: (piece: string) => void) => send('ai:gatewayStream', req, onChunk),
    aiGatewayAbort: (id: unknown) => send('ai:gatewayAbort', id),
  } as unknown as typeof window.cadence;
  return {
    handlers: h.handlers,
    dispose: () => {
      loader._load = load;
      delete window.cadence;
      h.dispose();
    },
  };
}

export async function sendFor(saved: AISettings, call: Call): Promise<Pick<GatewayCase, 'result' | 'requests'>> {
  const server = await startServer();
  try {
    // Loaded the way the app loads its workspace.
    const file = { ...emptyData(), aiSettings: JSON.parse(JSON.stringify(saved).replaceAll(`:${PORT}`, `:${server.port}`)) };
    const settings = normalizeData(JSON.parse(JSON.stringify(file))).aiSettings!;
    if (call.kind === 'embed') {
      const result = await embedTexts({ settings: listConnections(settings)[0]!.settings, texts: ['one', 'two'], dataClass: 'content' });
      return { result, requests: server.requests };
    }
    const task = {
      id: call.id ?? 'ask',
      dataClass: call.dataClass ?? 'content',
      needsJson: !!call.json,
      needsVision: !!call.image,
      allowsFocusNote: false,
      build: () => ({ system: 'System text', user: 'Kullanıcı metni ✓', maxOutputTokens: 900, json: !!call.json }),
      parse: (value: string) => ({ ok: true, value }),
    } as unknown as AiTask<string, string>;
    const result = await runAiTask({
      task,
      input: 'x',
      settings,
      features: { ai: true, aiPeople: true, aiFocusNote: true },
      ...(call.stream ? { onText: () => {} } : {}),
      ...(call.turns ? { conversation: [{ role: 'assistant', content: 'before' }, { role: 'user', content: 'and now?' }] } : {}),
      ...(call.image ? { images: [{ mediaType: 'image/png', base64: 'iVBORw0KGgo=' }] as never } : {}),
    });
    return { result: JSON.parse(JSON.stringify(result)), requests: server.requests };
  } finally {
    await server.stop();
  }
}

/** Run inside an old release by `scripts/compat/gateway-requests.mjs`. */
export async function recordCases(): Promise<GatewayCase[]> {
  const out: GatewayCase[] = [];
  for (const { name, save, call } of CASES) {
    const saved = savedBy(save);
    out.push({ name, saved, call, ...(await sendFor(saved, call)) });
  }
  return out;
}

/** What the current code writes for the same steps; an old file and a new one must not differ. */
export const savedNow = (name: string): AISettings => savedBy(CASES.find((c) => c.name === name)!.save);
