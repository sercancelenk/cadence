import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * electron/main.cjs as the app runs it: every check sets the updater up from the stored choice first, an update macOS
 * already holds is not reported as "up to date", and only the main window may read or change the choice.
 */
const require = createRequire(import.meta.url);
const { loadMain } = require('../testing/mainHarness.cjs');

type Sent = { channel: string; payload: { status?: string; version?: string } };
type Updater = EventEmitter & {
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  seen: { allowPrerelease: boolean; allowDowngrade: boolean }[];
  configOnDisk: { value: Promise<Record<string, unknown>> };
  setFeedURL: (o: Record<string, unknown>) => void;
  checkForUpdatesAndNotify: () => Promise<{ isUpdateAvailable: false }>;
};

let userDataDir: string;
let sent: Sent[];
let updater: Updater;
const updaterPath = require.resolve('electron-updater');
let realUpdater: NodeModule | undefined;

function fakeUpdater(): Updater {
  const u = Object.assign(new EventEmitter(), {
    allowPrerelease: true,
    allowDowngrade: true,
    seen: [] as { allowPrerelease: boolean; allowDowngrade: boolean }[],
    configOnDisk: { value: Promise.resolve({ provider: 'github', owner: 'o', repo: 'r', channel: 'beta' }) },
    setFeedURL: () => undefined,
    async checkForUpdatesAndNotify() {
      u.seen.push({ allowPrerelease: u.allowPrerelease, allowDowngrade: u.allowDowngrade });
      return { isUpdateAvailable: false as const };
    },
  });
  return u;
}

type Main = { invoke: (c: string, ...a: unknown[]) => Promise<Record<string, unknown>>; dispose: () => void };
let electronApp: { isPackaged: boolean };

function start(): Main {
  // main.cjs adds process handlers on every load.
  process.removeAllListeners('uncaughtException');
  process.removeAllListeners('unhandledRejection');
  const window = { isDestroyed: () => false, webContents: { send: (channel: string, payload: Sent['payload']) => sent.push({ channel, payload }) } };
  return loadMain(path.resolve(__dirname, '..', 'main.cjs'), {
    userDataDir,
    extend: (stub: { app: { isPackaged: boolean }; BrowserWindow: { getAllWindows: () => unknown[] } }) => {
      stub.BrowserWindow.getAllWindows = () => [window];
      electronApp = stub.app;
    },
  });
}

beforeEach(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-beta-wiring-'));
  sent = [];
  updater = fakeUpdater();
  realUpdater = require.cache[updaterPath];
  require.cache[updaterPath] = { exports: { autoUpdater: updater } } as unknown as NodeModule;
});
afterEach(() => {
  if (realUpdater) require.cache[updaterPath] = realUpdater;
  else delete require.cache[updaterPath];
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

function packaged(): Main {
  const h = start();
  electronApp.isPackaged = true;
  return h;
}

describe('the beta choice in electron/main.cjs', () => {
  it('a stored "stable only" reaches the updater before the check, with downgrades off', async () => {
    fs.writeFileSync(path.join(userDataDir, 'update-prefs.json'), JSON.stringify({ wantsBetas: false, keep: 1 }));
    const h = packaged();
    expect(await h.invoke('app:checkUpdates')).toEqual({ ok: true });
    expect(updater.seen).toEqual([{ allowPrerelease: false, allowDowngrade: false }]);
    h.dispose();
  });

  it('with no file, the harness build (a prerelease version) keeps betas, as before', async () => {
    const h = packaged();
    expect(await h.invoke('app:checkUpdates')).toEqual({ ok: true });
    expect(updater.seen).toEqual([{ allowPrerelease: true, allowDowngrade: false }]);
    h.dispose();
  });

  it('an update macOS already holds is reported as ready, not as "latest version"', async () => {
    const h = packaged();
    await h.invoke('app:checkUpdates');
    updater.emit('update-downloaded', { version: '2026.12.110-beta.1' });
    updater.emit('update-not-available', { version: '0.0.0-harness' });
    const statuses = sent.filter((s) => s.channel === 'updater:event').map((s) => s.payload);
    expect(statuses.at(-1)).toEqual({ status: 'downloaded', version: '2026.12.110-beta.1' });
    h.dispose();
  });

  it('only the main window may read or change the choice', async () => {
    const h = packaged();
    expect(await h.invoke('app:getBetaChoice')).toMatchObject({ ok: false, error: 'invalid-sender' });
    expect(await h.invoke('app:setBetaChoice', false)).toMatchObject({ ok: false, error: 'invalid-sender' });
    expect(fs.existsSync(path.join(userDataDir, 'update-prefs.json'))).toBe(false);
    h.dispose();
  });
});
