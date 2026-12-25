import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The macOS adapter with a real program standing in for the Swift helper; it notes every time it is started. */
const require = createRequire(import.meta.url);
const Module = require('node:module') as { _load: (request: string, ...rest: unknown[]) => unknown };
const ADAPTER = require.resolve('./macos.cjs');
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const slot = (n: number) => ({
  slotKey: `item-${n}\u00012030-01-0${n}T10:00:00.000Z`, itemId: `item-${n}`, source: 'todo', remindAt: `2030-01-0${n}T10:00:00.000Z`, title: 'Todo reminder', body: 'b',
});

let dir: string;
let mac: any;

function helper(script: string) {
  const file = path.join(dir, 'Cadence.app', 'Contents', 'MacOS', 'helpers', 'cadence-notify-schedule');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!${process.execPath}\nrequire('fs').appendFileSync(${JSON.stringify(path.join(dir, 'starts'))}, process.argv[2] + '\\n');\n${script}`, { mode: 0o755 });
}
const starts = () => {
  try {
    return fs.readFileSync(path.join(dir, 'starts'), 'utf8').trim().split('\n');
  } catch {
    return [];
  }
};

describe.skipIf(process.platform === 'win32')('macOS reminder helper', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-notify-'));
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    Object.defineProperty(process, 'resourcesPath', { value: path.join(dir, 'Cadence.app', 'Contents', 'Resources'), configurable: true });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    delete require.cache[ADAPTER];
    const load = Module._load;
    Module._load = (request, ...rest) => (request === 'electron' ? { Notification: { isSupported: () => false } } : load(request, ...rest));
    try {
      mac = require('./macos.cjs');
    } finally {
      Module._load = load;
    }
  });
  afterEach(() => {
    mac.stopAgent();
    Object.defineProperty(process, 'platform', realPlatform);
    delete (process as { resourcesPath?: string }).resourcesPath;
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['crashes', 'process.abort();'],
    ['says it is not part of an app', "console.log(JSON.stringify({ ok: false, error: 'no-app-bundle' })); process.exit(3);"],
  ])('a helper that %s is started once, however many reminders and syncs follow', async (_what, script) => {
    helper(script);
    expect(await mac.isAvailable()).toBe(true);
    mac.startAgent(() => undefined);
    await mac.reconcile([slot(1), slot(2), slot(3)]);
    await vi.waitFor(async () => expect(await mac.isAvailable()).toBe(false));
    await mac.listDeliveredIds();
    await mac.reconcile([slot(1), slot(2), slot(3)]);
    await mac.cancelItemPrefix('item-1');
    expect(mac.startAgent(() => undefined)).toBe(false);
    expect(starts()).toEqual(['agent']);
  });

  const WORKING = `
    require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.cmd === 'cancel') process.exit(1);
      console.log(JSON.stringify({ ok: true, ids: ['cadence:x'], _reqId: m._reqId }));
    });
    if (process.argv[2] !== 'agent') { console.log(JSON.stringify({ ok: true, ids: ['cadence:y'] })); process.exit(0); }`;

  it('a working helper keeps working, also one call at a time after its agent ended', async () => {
    helper(WORKING);
    mac.startAgent(() => undefined);
    expect(await mac.listPendingIds()).toEqual(['cadence:x']);
    await mac.cancelByOsId('cadence:x');
    expect(await mac.isAvailable()).toBe(true);
    expect(await mac.listPendingIds()).toEqual(['cadence:y']);
  });

  it('a cancelled quit starts the agent again', async () => {
    helper(WORKING);
    mac.startAgent(() => undefined);
    await mac.listPendingIds();
    mac.stopAgent();
    expect(mac.startAgent(() => undefined)).toBe(true);
    expect(await mac.listPendingIds()).toEqual(['cadence:x']);
    expect(starts()).toEqual(['agent', 'agent']);
  });
});
