import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { startAgentTrial, isTrialRequested } = require('./trial.cjs') as {
  isTrialRequested: (packaged: boolean, env: Record<string, string>) => boolean;
  startAgentTrial: (deps: Record<string, unknown>) => Promise<{ ok: boolean; file?: string; stop: () => void }>;
};

/** Starts the stand-in for the native helper, as an AI client would, and answers its lines. */
function startClient(file: string) {
  const child = spawn(process.execPath, [path.join(__dirname, 'testing/referenceHelper.cjs'), 'mcp', file]);
  let buffer = '';
  const waiting = new Map<number, (v: Record<string, unknown>) => void>();
  child.stdout.on('data', (chunk) => {
    buffer += String(chunk);
    for (let nl = buffer.indexOf('\n'); nl !== -1; nl = buffer.indexOf('\n')) {
      const message = JSON.parse(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      waiting.get(message.id)?.(message);
    }
  });
  return {
    child,
    notify: (method: string) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`),
    request: (id: number, method: string, params: unknown) =>
      new Promise<Record<string, any>>((resolve) => {
        waiting.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      }),
  };
}

describe('agent trial', () => {
  it('runs only when asked for, and never in a packaged app', () => {
    expect(isTrialRequested(false, { CADENCE_AGENT_TRIAL: '1' })).toBe(true);
    expect(isTrialRequested(false, {})).toBe(false);
    expect(isTrialRequested(true, { CADENCE_AGENT_TRIAL: '1' })).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('agent trial connection', () => {
  const cleanup: (() => void)[] = [];
  afterEach(() => cleanup.splice(0).forEach((fn) => fn()));

  it('answers a client of either protocol generation, follows the lock, and cleans up', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cad (Dev) it's-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    let state = { signedIn: true, contentAllowed: true };
    const logs: string[] = [];
    const trial = await startAgentTrial({
      rootDir: path.join(dir, 'agent-access'),
      helperPath: '/x/cadence-agent',
      version: '1.2.3',
      getLockState: () => state,
      log: (m: string) => logs.push(m),
    });
    cleanup.push(() => trial.stop());
    expect(trial.ok).toBe(true);
    const file = trial.file!;
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    const { secret } = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(logs.join('\n')).toContain("claude mcp add cadence-trial -- '/x/cadence-agent' mcp '");
    expect(logs.join('\n')).not.toContain(secret);

    const old = startClient(file);
    cleanup.push(() => old.child.kill());
    const init = await old.request(1, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    });
    expect(init.result.serverInfo).toMatchObject({ name: 'cadence', version: '1.2.3' });
    old.notify('notifications/initialized');
    const list = await old.request(2, 'tools/list', {});
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(['cadence_status']);
    const call = (id: number) => old.request(id, 'tools/call', { name: 'cadence_status', arguments: {} });
    expect((await call(3)).result.content[0].text).toBe('Cadence 1.2.3 is running and unlocked.');
    state = { signedIn: true, contentAllowed: false };
    expect((await call(4)).result.content[0].text).toBe('Cadence 1.2.3 is running and locked.');

    const modern = startClient(file);
    cleanup.push(() => modern.child.kill());
    const meta = {
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    };
    const discover = await modern.request(1, 'server/discover', meta);
    expect(discover.result.supportedVersions).toContain('2026-07-28');
    const answer = await modern.request(2, 'tools/call', { name: 'cadence_status', arguments: {}, ...meta });
    expect(answer.result.content[0].text).toContain('locked');

    const gone = new Promise((resolve) => old.child.on('exit', resolve));
    trial.stop();
    await gone;
    expect(fs.existsSync(file)).toBe(false);
  });
});
