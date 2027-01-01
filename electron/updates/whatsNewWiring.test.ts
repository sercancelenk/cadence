import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/** electron/main.cjs as the app runs it: only the main window may read or set the "What's new" mark. */
const require = createRequire(import.meta.url);
const { loadMain } = require('../testing/mainHarness.cjs');

let userDataDir: string;
beforeEach(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-whats-new-wiring-'));
});
afterEach(() => {
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

describe("the What's new mark in electron/main.cjs", () => {
  it('answers only the main window, and another sender writes nothing', async () => {
    process.removeAllListeners('uncaughtException');
    process.removeAllListeners('unhandledRejection');
    const h = loadMain(path.resolve(__dirname, '..', 'main.cjs'), { userDataDir });
    expect(await h.invoke('app:getWhatsNew')).toEqual({ ok: false, error: 'invalid-sender' });
    expect(await h.invoke('app:markWhatsNewSeen')).toEqual({ ok: false, error: 'invalid-sender' });
    expect(fs.existsSync(path.join(userDataDir, 'whats-new.json'))).toBe(false);
    h.dispose();
  });
});
