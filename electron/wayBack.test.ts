import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
type State = { sealed: boolean; envelope: object | null; keptOnThisMac: boolean; dailyBackup: { lastCompleteAt: string | null }; dailyBackupRunning: boolean; now: number };
type Verdict = { atRisk: boolean; codes: string; lastCopyAt: string | null };
type WayBack = {
  evaluate: (uid: string, state: State) => Verdict;
  codesShown: (uid: string, envelope: object) => boolean;
  codesSaved: (uid: string) => boolean;
  exported: (uid: string, at?: Date) => boolean;
};
const { createWayBack } = require('./wayBack.cjs') as { createWayBack: (deps: object) => WayBack };
type Reply = Record<string, unknown> & { ok?: boolean };
type Harness = {
  invoke: (channel: string, payload?: unknown, ...rest: unknown[]) => Promise<Reply>;
  dispose: () => void;
};
const { loadMain } = require('./testing/mainHarness.cjs') as { loadMain: (main: string, options: object) => Harness };

const NOW = Date.parse('2026-12-25T12:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const envelope = (salt: string) => ({ v: 1, kdfSaltB64: salt, ivB64: 'i', tagB64: 't', ctB64: 'c' });
const bare: State = { sealed: true, envelope: null, keptOnThisMac: false, dailyBackup: { lastCompleteAt: null }, dailyBackupRunning: false, now: NOW };

let dir: string;
let wayBack: WayBack;
const file = () => path.join(dir, 'w-u.json');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-wayback-'));
  wayBack = createWayBack({
    fs,
    fileFor: (uid: string) => path.join(dir, `w-${uid}.json`),
    writeFile: (f: string, text: string) => {
      fs.writeFileSync(f, text);
      return { ok: true };
    },
  });
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('wayBack.evaluate', () => {
  it.each<[string, Partial<State>, boolean]>([
    ['nothing at all', {}, true],
    ['saved codes (also those of accounts from before this check)', { envelope: envelope('a') }, false],
    ['codes kept on this Mac', { keptOnThisMac: true }, false],
    ['a daily backup from yesterday', { dailyBackup: { lastCompleteAt: daysAgo(1) } }, false],
    ['a daily backup that stopped 31 days ago', { dailyBackup: { lastCompleteAt: daysAgo(31) } }, true],
    ['a daily backup being written now', { dailyBackupRunning: true }, false],
    ['an unreadable date', { dailyBackup: { lastCompleteAt: 'soon' } }, true],
    ['an account whose data is not sealed', { sealed: false }, false],
  ])('%s', (_what, state, atRisk) => {
    expect(wayBack.evaluate('u', { ...bare, ...state }).atRisk).toBe(atRisk);
  });

  it('codes shown at sign-up count only once confirmed; a newer set is not held back by the old note', () => {
    wayBack.codesShown('u', envelope('a'));
    expect(wayBack.evaluate('u', { ...bare, envelope: envelope('a') })).toMatchObject({ atRisk: true, codes: 'unconfirmed' });
    // Set up again by an older build, which does not know the note.
    expect(wayBack.evaluate('u', { ...bare, envelope: envelope('b') })).toMatchObject({ atRisk: false, codes: 'saved' });
    wayBack.codesSaved('u');
    expect(wayBack.evaluate('u', { ...bare, envelope: envelope('a') })).toMatchObject({ atRisk: false, codes: 'saved' });
  });

  it('an export counts for 30 days, and its date is still told after that', () => {
    wayBack.exported('u', new Date(daysAgo(29)));
    expect(wayBack.evaluate('u', bare).atRisk).toBe(false);
    wayBack.exported('u', new Date(daysAgo(40)));
    expect(wayBack.evaluate('u', bare)).toEqual({ atRisk: true, codes: 'none', lastCopyAt: daysAgo(40) });
  });

  it('a damaged note file never throws, and fields of a newer version are kept', () => {
    fs.writeFileSync(file(), '{');
    expect(wayBack.evaluate('u', bare).atRisk).toBe(true);
    fs.writeFileSync(file(), JSON.stringify({ later: 1 }));
    wayBack.codesSaved('u');
    expect(JSON.parse(fs.readFileSync(file(), 'utf8')).later).toBe(1);
  });
});

describe('account:wayBack in the real main process', () => {
  it('follows sign-up, confirmation, a password change and an export', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let saveTo = '';
    const h = loadMain(path.join(__dirname, 'main.cjs'), {
      userDataDir: path.join(dir, 'data'),
      extend: (stub: { dialog: object; app: { getPath: (n: string) => string } }) => {
        stub.dialog = { showSaveDialog: async () => ({ canceled: false, filePath: saveTo }) };
      },
    });
    try {
      expect(await h.invoke('account:wayBack')).toEqual({ ok: false });
      const reg = await h.invoke('account:register', { email: 'w@example.com', password: 'password-1' });
      const uid = (reg.user as { id: string }).id;
      expect(await h.invoke('account:wayBack')).toMatchObject({ ok: true, atRisk: true, codes: 'unconfirmed' });
      expect(await h.invoke('account:recoveryCodesSaved')).toEqual({ ok: true });
      expect(await h.invoke('account:wayBack')).toMatchObject({ atRisk: false, codes: 'saved' });
      await h.invoke('account:changePassword', { oldPassword: 'password-1', newPassword: 'password-2' });
      expect(await h.invoke('account:wayBack')).toMatchObject({ atRisk: true, codes: 'none', lastCopyAt: null });

      const workspace = { version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], notes: [], noteGroups: [] };
      expect((await h.invoke('data:save', workspace, uid, undefined)).ok).toBe(true);
      saveTo = path.join(dir, 'backup.zip');
      expect((await h.invoke('backupArchive:export', { data: workspace })).ok).toBe(true);
      expect(await h.invoke('account:wayBack')).toMatchObject({ atRisk: false, codes: 'none' });

      const accounts = fs.readFileSync(path.join(dir, 'data', 'cadence-accounts.json'), 'utf8');
      expect(accounts).not.toMatch(/unconfirmed|lastExport/);
    } finally {
      h.dispose();
    }
  });
});
