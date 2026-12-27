import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Imports that are cut off, through the real main.cjs. The "crash" is real enough: the data folder is copied while the
 * import runs, and another main.cjs is started on the copy.
 */
const require = createRequire(import.meta.url);
const { loadMain } = require('./testing/mainHarness.cjs');
const { createImportJournal } = require('./importJournal.cjs');

/** Looks at every turn of the event loop, to catch an import in the middle. */
const EACH_TURN = { interval: 0 };

const PASSWORD = 'account-password-1';
const EMAIL = 'imports@example.com';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const IMAGES = Array.from({ length: 40 }, (_, i) => `attachment-img-${String(i).padStart(4, '0')}`);
const AT = '2026-12-20T09:00:00.000Z';
const workspace = (...titles: string[]) => ({
  version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], noteGroups: [],
  notes: titles.map((title) => ({ id: `n-${title}`, title, body: 'b', createdAt: AT, updatedAt: AT })),
});

/** Stands in for the parts of Electron these tests do not look at. */
const anything: any = new Proxy(function () {}, {
  get: (_t, key) => (key === 'then' || key === Symbol.toPrimitive ? undefined : anything),
  apply: () => undefined,
  construct: () => anything,
});

let root: string;
let loaded: any[];

/** A main.cjs with a window, on `dir`. */
async function start(dir: string) {
  process.removeAllListeners('uncaughtException');
  process.removeAllListeners('unhandledRejection');
  const app = new EventEmitter();
  const boxes: { message: string; signal?: AbortSignal; answer: (n: number) => void }[] = [];
  let win: any = null;
  let electronApp: any = null;
  const windows: any[] = [];
  const shortcuts = new Map<string, () => void>();
  let quits = 0;
  const h = loadMain(path.resolve(__dirname, 'main.cjs'), {
    userDataDir: dir,
    extend: (stub: any) => {
      class Page extends EventEmitter {
        sent: string[] = [];
        isDestroyed = () => false;
        isCrashed = () => false;
        isLoading = () => false;
        setWindowOpenHandler = () => {};
        send = (channel: string) => void this.sent.push(channel);
      }
      stub.BrowserWindow = class extends EventEmitter {
        static getAllWindows = () => (win ? [win] : []);
        static getFocusedWindow = () => null;
        webContents = new Page();
        constructor() {
          super();
          win ??= this;
          windows.push(this);
        }
        isDestroyed = () => false;
        isVisible = () => true;
        isMinimized = () => false;
        isFullScreen = () => false;
        show() {}
        hide() {}
        focus() {}
        loadFile() {}
        loadURL() {}
      };
      electronApp = stub.app;
      stub.app.on = (event: string, cb: () => void) => app.on(event, cb);
      stub.app.quit = () => void (quits += 1);
      stub.app.getAppPath = () => __dirname;
      stub.app.whenReady = async () => {};
      stub.dialog.showMessageBox = (_w: unknown, o: any) =>
        new Promise((resolve) => {
          o.signal?.addEventListener('abort', () => resolve({ response: o.cancelId }));
          boxes.push({ message: o.message, signal: o.signal, answer: (response) => resolve({ response }) });
        });
      stub.Tray = anything;
      stub.screen = anything;
      stub.globalShortcut = { register: (keys: string, press: () => void) => !!shortcuts.set(keys, press), unregisterAll: () => {}, unregister: () => {}, isRegistered: () => false };
      stub.session.defaultSession = anything;
    },
  });
  loaded.push(h);
  await vi.waitFor(() => expect(win).toBeTruthy(), EACH_TURN);
  const say = (channel: string, value: unknown) => h.listeners.get(channel)({ sender: win.webContents }, value);
  return {
    h, boxes, win, say, windows, shortcuts,
    app: electronApp,
    invoke: (channel: string, payload?: unknown) => h.invoke(channel, payload),
    quits: () => quits,
    quit: () => {
      let held = false;
      app.emit('before-quit', { preventDefault: () => (held = true) });
      return held;
    },
  };
}
type App = Awaited<ReturnType<typeof start>>;

const uidIn = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'cadence-session.json'), 'utf8')).userId as string;
const journalFile = (dir: string) => path.join(dir, `cadence-import-${uidIn(dir)}.json`);
const imagesThere = async (a: App) => (await Promise.all(IMAGES.map((id) => a.invoke('attachment:read', { attachmentId: id })))).filter((r: any) => r.ok).length;
const titles = async (a: App) => (await a.invoke('data:load')).notes.map((n: { title: string }) => n.title);
const unfinished = async (a: App) => (await a.invoke('backupImport:unfinished')).imports;
const dirOf = (name: string) => path.join(root, name);

/** A backup with 40 images, and a second account folder that has one note and one image of its own. */
async function prepare() {
  const source = await start(dirOf('source'));
  await source.invoke('account:register', { email: 'source@example.com', password: PASSWORD });
  for (const id of IMAGES) await source.invoke('attachment:write', { attachmentId: id, dataBase64: PNG.toString('base64') });
  const zip = path.join(root, 'backup.zip');
  source.h.pickSave(zip);
  expect(await source.invoke('backupArchive:export', { data: workspace('imported') })).toMatchObject({ ok: true });

  const a = await start(dirOf('data'));
  await a.invoke('account:register', { email: EMAIL, password: PASSWORD });
  await a.h.invoke('data:save', workspace('mine'), uidIn(dirOf('data')), undefined);
  await a.invoke('attachment:write', { attachmentId: 'attachment-own-0001', dataBase64: PNG.toString('base64') });
  a.h.pickOpen([zip]);
  const { token, workspace: inside } = await a.invoke('backupArchive:open');
  const { writeGeneration } = await a.invoke('data:loadResult');
  const apply = () => a.invoke('backupArchive:apply', { token, workspace: inside, mode: 'replace', expectedGeneration: writeGeneration });
  return { a, zip, apply };
}

/** Starts the import and copies the data folder once the notes are in and some, but not all, images are. */
async function crashInTheMiddle() {
  const { a, zip, apply } = await prepare();
  const running = apply();
  const attachments = path.join(dirOf('data'), 'attachments', uidIn(dirOf('data')));
  await vi.waitFor(() => expect(fs.readdirSync(attachments).length).toBeGreaterThan(3), EACH_TURN);
  fs.cpSync(dirOf('data'), dirOf('crashed'), { recursive: true });
  expect(await running).toMatchObject({ ok: true, attachmentsRestored: 40 });
  expect(fs.existsSync(journalFile(dirOf('data')))).toBe(false);
  const next = await start(dirOf('crashed'));
  expect((await next.invoke('account:login', { email: EMAIL, password: PASSWORD })).ok).toBe(true);
  await next.invoke('data:loadResult');
  return { before: a, next, zip };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-imports-'));
  loaded = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  for (const h of loaded) h.dispose();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('an import that was cut off', () => {
  it('is offered at the next start, and finishing it brings every image without touching the notes', async () => {
    const { next } = await crashInTheMiddle();
    const missing = 40 - (await imagesThere(next));
    expect(missing).toBeGreaterThan(0);
    const [entry] = await unfinished(next);
    expect(entry).toMatchObject({ kind: 'zip', name: 'backup.zip' });
    expect(JSON.stringify(entry)).not.toContain(root);
    // Written after the crash; the import must not take it away.
    const { writeGeneration } = await next.invoke('data:loadResult');
    expect((await next.h.invoke('data:save', workspace('imported', 'since'), uidIn(dirOf('crashed')), writeGeneration)).ok).toBe(true);

    expect(await next.invoke('backupImport:finish', { id: entry.id })).toMatchObject({ ok: true, attachmentsRestored: 40, attachmentsFailed: 0 });
    expect(await imagesThere(next)).toBe(40);
    expect(await titles(next)).toEqual(['imported', 'since']);
    expect(await unfinished(next)).toEqual([]);
    // What was there before the import is in its safety copy.
    const { backups } = await next.invoke('data:listSources');
    const safety = backups.find((b: { name: string; path: string }) => b.path.includes('pre-import'));
    expect((await next.invoke('data:restoreFromSource', { filePath: safety.path })).ok).toBe(true);
    expect(await titles(next)).toEqual(['mine']);
    expect((await next.invoke('attachment:read', { attachmentId: 'attachment-own-0001' })).ok).toBe(true);
  });

  it('can be finished from a copy when the backup moved, and only from the same backup', async () => {
    const { next, zip } = await crashInTheMiddle();
    const [{ id }] = await unfinished(next);
    const copy = path.join(root, 'moved.zip');
    fs.copyFileSync(zip, copy);
    fs.utimesSync(copy, 1, 1);
    fs.rmSync(zip);
    expect(await next.invoke('backupImport:finish', { id })).toMatchObject({ ok: false, reason: 'file' });
    const other = path.join(root, 'other.zip');
    fs.writeFileSync(other, 'x');
    next.h.pickOpen([other]);
    expect(await next.invoke('backupImport:finish', { id, choose: true })).toMatchObject({ ok: false, reason: 'file' });
    next.h.pickOpen(null);
    expect(await next.invoke('backupImport:finish', { id, choose: true })).toMatchObject({ canceled: true });
    expect(await unfinished(next)).toHaveLength(1);
    next.h.pickOpen([copy]);
    expect(await next.invoke('backupImport:finish', { id, choose: true })).toMatchObject({ ok: true });
    expect(await imagesThere(next)).toBe(40);
    expect(await unfinished(next)).toEqual([]);
  });

  it('is not shown or finished while Cadence is locked or signed out, and can be left as it is', async () => {
    const { next } = await crashInTheMiddle();
    const [{ id }] = await unfinished(next);
    await next.invoke('auth:setPin', { pin: '2468', accountPassword: PASSWORD });
    next.say('auth:reportLocked', undefined);
    expect(await unfinished(next)).toEqual([]);
    expect(await next.invoke('backupImport:finish', { id })).toMatchObject({ ok: false });
    expect(await next.invoke('backupImport:forget', { id })).toEqual({ ok: false });
    expect((await next.invoke('auth:verify', { pin: '2468' })).ok).toBe(true);
    expect(await unfinished(next)).toHaveLength(1);
    expect(await next.invoke('backupImport:forget', { id })).toEqual({ ok: true });
    expect(await unfinished(next)).toEqual([]);
    await next.invoke('account:logout');
    expect(await unfinished(next)).toEqual([]);
  });

  it('that never got to the notes changed nothing, and is not mentioned', async () => {
    const a = await start(dirOf('data'));
    await a.invoke('account:register', { email: EMAIL, password: PASSWORD });
    await a.h.invoke('data:save', workspace('mine'), uidIn(dirOf('data')), undefined);
    const { writeGeneration } = await a.invoke('data:loadResult');
    const line = { id: 'x', kind: 'zip', path: '/b.zip', size: 1, mtimeMs: 1, fromGeneration: writeGeneration, replaced: false, startedAt: AT };
    fs.writeFileSync(journalFile(dirOf('data')), JSON.stringify({ v: 1, imports: [line] }));
    await a.invoke('data:loadResult');
    expect(await unfinished(a)).toEqual([]);
    expect(fs.existsSync(journalFile(dirOf('data')))).toBe(false);
  });

  it('finishes from an older export with encrypted images after the password was changed', async () => {
    const { next } = await crashInTheMiddle();
    const uid = uidIn(dirOf('crashed'));
    const live = path.join(dirOf('crashed'), 'attachments', uid);
    const folder = path.join(root, 'export');
    const sealed = 'attachment-own-0001.cadenc';
    fs.mkdirSync(path.join(folder, 'attachments'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'data.json'), JSON.stringify(workspace('imported')));
    fs.copyFileSync(path.join(live, sealed), path.join(folder, 'attachments', sealed));
    expect((await next.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: 'account-password-2' })).ok).toBe(true);
    fs.rmSync(path.join(live, sealed));
    const { size, mtimeMs } = fs.statSync(path.join(folder, 'data.json'));
    const line = { id: 'f', kind: 'folder', path: folder, size, mtimeMs, fromGeneration: 0, replaced: true, startedAt: AT };
    fs.writeFileSync(journalFile(dirOf('crashed')), JSON.stringify({ v: 1, imports: [line] }));
    expect(await next.invoke('backupImport:finish', { id: 'f' })).toMatchObject({ ok: true, attachmentsRestored: 1, attachmentsSkipped: 0 });
    expect((await next.invoke('attachment:read', { attachmentId: 'attachment-own-0001' })).dataBase64).toBe(PNG.toString('base64'));
  });

  it('keeps the snapshot it still needs, however many newer ones there are', async () => {
    const { next } = await crashInTheMiddle();
    const { backups } = await next.invoke('data:listSources');
    const needed = backups.find((b: { path: string }) => b.path.includes('pre-import')).path;
    const old = path.join(path.dirname(needed), 'data-launch-2020-01-01T00-00-00-000Z.json');
    const newer = (i: number) => path.join(path.dirname(needed), `data-launch-2026-12-01T00-00-${String(i).padStart(2, '0')}-000Z.json`);
    const spare = old.replace('2020', '2019');
    for (const file of [old, spare, ...Array.from({ length: 59 }, (_, i) => newer(i))]) fs.copyFileSync(needed, file);
    const line = { id: 's', kind: 'snapshot', path: old, size: 1, mtimeMs: 1, fromGeneration: 0, replaced: true, startedAt: AT };
    fs.writeFileSync(journalFile(dirOf('crashed')), JSON.stringify({ v: 1, imports: [line] }));
    await next.invoke('account:logout');
    await next.invoke('account:login', { email: EMAIL, password: PASSWORD });
    await vi.waitFor(() => expect(fs.existsSync(spare)).toBe(false), EACH_TURN);
    expect(fs.existsSync(old)).toBe(true);
    // Nor when the user lowers how many are kept.
    const ask = await next.invoke('backupRetention:set', { snapshotRoutineKeep: 10 });
    expect(ask).toMatchObject({ ok: false, needsConfirm: true });
    expect(await next.invoke('backupRetention:set', { snapshotRoutineKeep: 10, confirmed: true, expectedWillDelete: ask.willDelete })).toMatchObject({ ok: true });
    expect(fs.existsSync(newer(0))).toBe(false);
    expect(fs.existsSync(old)).toBe(true);
  });

  it('works for a restored snapshot and an imported folder too', async () => {
    const { next } = await crashInTheMiddle();
    const uid = uidIn(dirOf('crashed'));
    await next.invoke('backupImport:finish', { id: (await unfinished(next))[0].id });
    const { backups } = await next.invoke('data:listSources');
    const snapshot = backups.find((b: { path: string }) => b.path.includes('pre-import')).path;
    const out = path.join(root, 'out');
    fs.mkdirSync(out);
    next.h.pickOpen([out]);
    const folder = (await next.invoke('data:exportBundle', { data: workspace('imported') })).path;
    const size = fs.statSync(path.join(folder, 'data.json'));
    const line = { fromGeneration: 0, replaced: true, startedAt: AT };
    const lines = [
      { ...line, id: 's', kind: 'snapshot', path: snapshot, size: 1, mtimeMs: 1 },
      { ...line, id: 'f', kind: 'folder', path: folder, size: size.size, mtimeMs: size.mtimeMs },
      { ...line, id: 'gone', kind: 'snapshot', path: path.join(root, 'outside.json'), size: 1, mtimeMs: 1 },
    ];
    fs.writeFileSync(journalFile(dirOf('crashed')), JSON.stringify({ v: 1, imports: lines }));
    fs.writeFileSync(path.join(root, 'outside.json'), '{}');
    fs.rmSync(path.join(dirOf('crashed'), 'attachments', uid), { recursive: true });
    expect(await next.invoke('backupImport:finish', { id: 's' })).toMatchObject({ ok: true, attachmentsRestored: 1 });
    expect(await next.invoke('backupImport:finish', { id: 'f' })).toMatchObject({ ok: true, attachmentsSkipped: 0 });
    expect(await imagesThere(next)).toBe(40);
    expect(await next.invoke('backupImport:finish', { id: 'gone' })).toMatchObject({ ok: false, reason: 'gone' });
  });
});

describe('quitting while a backup is imported', () => {
  it('a sign-out and sign-in in the middle keeps the offer, because images were left out', async () => {
    const { a, apply } = await prepare();
    const attachments = path.join(dirOf('data'), 'attachments', uidIn(dirOf('data')));
    const running = apply();
    await vi.waitFor(() => expect(fs.readdirSync(attachments).length).toBeGreaterThan(3), EACH_TURN);
    await a.invoke('account:logout');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await a.invoke('account:login', { email: EMAIL, password: PASSWORD });
    await a.invoke('auth:status');
    const { attachmentsSkipped } = await running;
    expect((await unfinished(a)).length).toBe(1);
    expect(attachmentsSkipped).toBeGreaterThan(0);
  });

  it('a save refused in the middle does not tell the window the new generation', async () => {
    const { a, apply } = await prepare();
    const running = apply();
    const refused = await a.h.invoke('data:save', workspace('mine', 'edited'), uidIn(dirOf('data')), 1);
    expect(refused).toMatchObject({ ok: false, reason: 'import-in-progress' });
    expect(refused.writeGeneration).toBeUndefined();
    await running;
    expect(await titles(a)).toEqual(['imported']);
  });

  it('waits for every image, however often Quit is chosen, and then quits', async () => {
    const { a, apply } = await prepare();
    a.say('app:flush-ready', true);
    const running = apply();
    await vi.waitFor(() => expect(fs.existsSync(journalFile(dirOf('data')))).toBe(true), EACH_TURN);
    expect(a.quit()).toBe(true);
    expect(a.quit()).toBe(true);
    a.say('app:flush-done', { saved: true });
    expect(a.quits()).toBe(0);
    expect(await running).toMatchObject({ ok: true, attachmentsRestored: 40 });
    expect(a.win.webContents.sent.filter((c: string) => c === 'app:request-flush')).toHaveLength(2);
    a.say('app:flush-done', { saved: true });
    // At once, or a turn later when the import took so long that its question is open: the answer takes that down first.
    await vi.waitFor(() => expect(a.quits()).toBe(1), EACH_TURN);
    expect(await imagesThere(a)).toBe(40);
  });

  it('takes the question about a long import down by itself, and quits exactly once', async () => {
    const { a, apply } = await prepare();
    a.say('app:flush-ready', true);
    // An import counts as long after a second (IMPORT_TELL_MS). Here it does at once, whatever the machine.
    const later = globalThis.setTimeout;
    const pause = (ms: number) => new Promise((resolve) => later(resolve, ms));
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number, ...rest: unknown[]) =>
      later(run, ms === 1000 ? 0 : ms, ...rest)) as typeof setTimeout);
    const running = apply();
    await vi.waitFor(() => expect(fs.existsSync(journalFile(dirOf('data')))).toBe(true), EACH_TURN);
    expect(a.quit()).toBe(true);
    a.say('app:flush-done', { saved: true });
    await vi.waitFor(() => expect(a.boxes).toHaveLength(1), EACH_TURN);
    expect(a.boxes[0]!.message).toBe('Cadence is importing a backup');
    expect(a.quit()).toBe(true);
    expect(await running).toMatchObject({ ok: true, attachmentsRestored: 40 });
    // The import is done, but what it brought in is only now in the page: no quit before the page has saved.
    expect(a.win.webContents.sent.filter((c: string) => c === 'app:request-flush')).toHaveLength(2);
    await pause(20);
    expect(a.quits()).toBe(0);
    a.say('app:flush-done', { saved: true });
    expect(a.boxes[0]!.signal!.aborted).toBe(true);
    await vi.waitFor(() => expect(a.quits()).toBe(1), EACH_TURN);
    await pause(50);
    expect(a.quits()).toBe(1);
    expect(a.boxes).toHaveLength(1);
    expect(await imagesThere(a)).toBe(40);
    expect(await titles(a)).toEqual(['imported']);
    expect(await unfinished(a)).toEqual([]);
  });

  it('a sign-out in the middle leaves it to be finished at the next sign-in', async () => {
    const { a, apply } = await prepare();
    const attachments = path.join(dirOf('data'), 'attachments', uidIn(dirOf('data')));
    const running = apply();
    await vi.waitFor(() => expect(fs.readdirSync(attachments).length).toBeGreaterThan(3), EACH_TURN);
    await a.invoke('account:logout');
    await running;
    // Nothing is stored without the account's key.
    expect(fs.readdirSync(attachments).filter((n) => n.endsWith('.bin'))).toEqual([]);
    expect(await unfinished(a)).toEqual([]);
    expect((await a.invoke('account:login', { email: EMAIL, password: PASSWORD })).ok).toBe(true);
    await a.invoke('auth:status');
    const [{ id }] = await unfinished(a);
    expect(await a.invoke('backupImport:finish', { id })).toMatchObject({ ok: true });
    expect(await imagesThere(a)).toBe(40);
  });

  it('an update is not installed in the middle', async () => {
    const { a, apply } = await prepare();
    const running = apply();
    await vi.waitFor(() => expect(fs.existsSync(journalFile(dirOf('data')))).toBe(true), EACH_TURN);
    const quitAndInstall = vi.fn();
    const updater = require.resolve('electron-updater');
    const real = require.cache[updater];
    require.cache[updater] = { exports: { autoUpdater: Object.assign(new EventEmitter(), { quitAndInstall }) } } as unknown as NodeJS.Module;
    try {
      a.app.isPackaged = true;
      expect(await a.invoke('app:installUpdate')).toMatchObject({ ok: false, error: expect.stringContaining('still being imported') });
      await running;
      expect(await a.invoke('app:installUpdate')).toEqual({ ok: true });
      await vi.waitFor(() => expect(quitAndInstall).toHaveBeenCalledTimes(1), EACH_TURN);
    } finally {
      if (real) require.cache[updater] = real;
      else delete require.cache[updater];
    }
  });
});

describe('text typed in the quick note window while Cadence is quitting', () => {
  it('is asked about when the page has saved, and the quit goes on after the answer', async () => {
    // Global shortcuts exist on macOS only; pressing one is how this window opens here.
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    let a: App;
    try {
      a = await start(dirOf('data'));
      await vi.waitFor(() => expect(a.shortcuts.size).toBeGreaterThan(0), EACH_TURN);
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
    await a.invoke('account:register', { email: EMAIL, password: PASSWORD });
    await a.invoke('auth:status');
    a.say('app:flush-ready', true);
    a.shortcuts.get('Control+Alt+Command+N')!();
    const quick = a.windows[1];
    const fromQuick = (channel: string, value: unknown) => a.h.listeners.get(channel)({ sender: quick.webContents }, value);
    quick.close = () => quick.emit('closed');

    // Nothing typed yet: the quit starts and waits for the page.
    expect(a.quit()).toBe(true);
    expect(quick.webContents.sent).toEqual([]);
    fromQuick('quick-capture:text-state', true);
    a.say('app:flush-done', { saved: true });
    expect(a.quits()).toBe(0);
    expect(quick.webContents.sent).toEqual(['quick-capture:quit-requested']);
    // "Keep writing": Cadence stays open, and the next Quit asks again.
    fromQuick('quick-capture:quit-choice', 'keep');
    expect(a.quits()).toBe(0);
    a.quit();
    expect(quick.webContents.sent).toHaveLength(2);
    fromQuick('quick-capture:quit-choice', 'discard');
    // Main asks Electron to quit again, which goes through the page's save once more.
    await vi.waitFor(() => expect(a.quits()).toBe(1), EACH_TURN);
  });
});

describe('the journal', () => {
  const make = (over: object = {}) => {
    const file = path.join(root, 'j.json');
    return createImportJournal({ fs, fileFor: () => file, writeFile: (f: string, t: string) => (fs.writeFileSync(f, t), { ok: true }), ...over });
  };
  const source = { kind: 'zip', path: '/b.zip', size: 1, mtimeMs: 1, fromGeneration: 4 };

  it('keeps an earlier unfinished import when the next one adds, and drops it when the next one replaces', () => {
    const j = make();
    const first = j.begin('u', source);
    j.replaced('u', first, true);
    const added = j.begin('u', source);
    j.replaced('u', added, false);
    expect(j.unfinished('u').map((e: { id: string }) => e.id)).toEqual([first, added]);
    const whole = j.begin('u', source);
    // Until the workspace is written the earlier ones still count.
    expect(j.unfinished('u')).toHaveLength(2);
    j.replaced('u', whole, true);
    expect(j.unfinished('u').map((e: { id: string }) => e.id)).toEqual([whole]);
  });

  it('settles a stop right around the workspace write by its generation', () => {
    const j = make();
    j.begin('u', source);
    j.settle('u', 5);
    expect(j.unfinished('u')).toHaveLength(1);
  });

  it('does not let an import start that it could not note, and reads a damaged file as none', () => {
    expect(make({ writeFile: () => ({ ok: false }) }).begin('u', source)).toBeNull();
    fs.writeFileSync(path.join(root, 'j.json'), '{"imports":[null,{"id":1}]}');
    expect(make().unfinished('u')).toEqual([]);
    fs.writeFileSync(path.join(root, 'j.json'), 'nope');
    expect(make().unfinished('u')).toEqual([]);
  });
});

