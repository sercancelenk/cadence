import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { FILE_MAX_BYTES as RENDERER_FILE_MAX_BYTES } from '../src/lib/richTextFileAttachment';

const require = createRequire(import.meta.url);
const files = require('./fileAttachments.cjs') as {
  FILE_MAX_BYTES: number;
  FILES_TOTAL_MAX_BYTES: number;
  UNUSED_FILE_GRACE_MS: number;
  safeFileName: (n: unknown) => string;
  isOpenable: (n: string) => boolean;
  isFileAttachmentId: (id: unknown) => boolean;
  settleUnusedFiles: (i: { unusedIds: string[]; record: unknown; now: number }) => {
    expired: string[];
    next: { at: number; unused: Record<string, number> };
    changed: boolean;
  };
};
type Harness = {
  userDataDir: string;
  invoke: (channel: string, ...args: unknown[]) => Promise<any>;
  pickOpen: (paths: string[] | null) => void;
  pickSave: (p: string | null) => void;
  listeners: Map<string, (event: unknown) => void>;
  dispose: () => void;
};
const { loadMain } = require('./testing/mainHarness.cjs') as {
  loadMain: (mainPath: string, o?: { extend?: (stub: any) => void }) => Harness;
};

const MAIN = path.resolve(__dirname, 'main.cjs');
const ID = 'note-n1-file-0a1b2c3d4e5f';
const NAME = 'Quarterly report.pdf';
const BYTES = Buffer.from(`%PDF-1.7 ${'secret quarterly numbers '.repeat(200)}`);

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
const tmpDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-files-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const body = (...ids: string[]) =>
  JSON.stringify({
    type: 'doc',
    content: [
      { type: 'paragraph' },
      ...ids.map((id) => ({ type: 'image', attrs: { src: `cadence-attachment://${id}`, attachmentId: id, alt: NAME, title: 'PDF' } })),
    ],
  });
const T = '2026-12-01T10:00:00.000Z';
const note = (noteBody: string, extra = {}) => ({
  id: 'note-0001', title: 'Note', body: noteBody, bodyFormat: 'prosemirror', locked: false, createdAt: T, updatedAt: T, ...extra,
});

async function account(email = 'files@example.com') {
  const opened: string[] = [];
  const h = loadMain(MAIN, { extend: (stub) => (stub.shell.openPath = async (p: string) => (opened.push(p), '')) });
  cleanups.push(() => h.dispose());
  const reg = await h.invoke('account:register', { email, password: 'old-password-1' });
  expect(reg.ok, reg.error).toBe(true);
  const uid = reg.user.id as string;
  const dir = path.join(h.userDataDir, 'attachments', uid);
  const write = (id = ID, bytes: Uint8Array = BYTES) => h.invoke('attachedFile:write', { attachmentId: id, bytes: new Uint8Array(bytes) });
  const read = async (id = ID) => {
    const r = await h.invoke('attachment:read', { attachmentId: id });
    return r.ok ? Buffer.from(r.dataBase64, 'base64') : null;
  };
  const save = async (noteBody: string, extra = {}) => {
    const gen = (await h.invoke('data:loadResult')).writeGeneration;
    const data = { version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], noteGroups: [], notes: [note(noteBody, extra)] };
    const r = await h.invoke('data:save', data, uid, gen);
    expect(r.ok, r.reason ?? r.error).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20)); // the clean-up after a save is deferred
  };
  return { h, uid, dir, opened, write, read, save };
}

describe('file names and kinds', () => {
  it('has the same limit in the editor and the main process', () => {
    expect(files.FILE_MAX_BYTES).toBe(RENDERER_FILE_MAX_BYTES);
  });

  it.each([
    ['../../etc/passwd', '-..-etc-passwd'],
    ['C:\\temp\\a.pdf', 'C--temp-a.pdf'],
    ['.hidden.pdf', 'hidden.pdf'],
    ['invoice\u202Efdp.exe', 'invoicefdp.exe'],
    ['a\nb.pdf', 'ab.pdf'],
    ['con.pdf', '_con.pdf'],
    ['aux.tar.gz', '_aux.tar.gz'],
    ['program.exe. ', 'program.exe'],
    ['', 'file'],
    ['...', 'file'],
    ['özet ı.docx', 'özet ı.docx'],
  ])('%j becomes %j', (input, wanted) => expect(files.safeFileName(input)).toBe(wanted));

  it('keeps the extension when a long name is cut', () => {
    const name = files.safeFileName(`${'x'.repeat(400)}.pdf`);
    expect(name).toHaveLength(120);
    expect(name.endsWith('.pdf')).toBe(true);
  });

  it('keeps a long name in any script short enough for the file system, without cutting a character', () => {
    const name = files.safeFileName(`${'報告書😀'.repeat(60)}.pdf`);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(200);
    expect(name).toMatch(/^(報告書😀)+[報告書]*\.pdf$/u);
  });

  it('opens documents and media only', () => {
    for (const n of ['a.pdf', 'A.PDF', 'b.docx', 'c.csv', 'd.mp4']) expect(files.isOpenable(n), n).toBe(true);
    for (const n of ['a.exe', 'a.pdf.exe', 'a.command', 'a.app', 'a.html', 'a.svg', 'a.docm', 'a.xls', 'a.js', 'a.zip', 'a.lnk', 'pdf', 'a.pdf\u202e.sh']) {
      expect(files.isOpenable(n), n).toBe(false);
    }
  });
});

describe('unused files wait before they are deleted', () => {
  const now = 1_800_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;
  const settle = (record: unknown, unusedIds = [ID], at = now) => files.settleUnusedFiles({ unusedIds, record, now: at });

  it('adds the time up from pass to pass and ends after seven days', () => {
    let record: unknown = settle({}).next;
    expect(record).toEqual({ at: now, unused: { [ID]: 0 } });
    for (let day = 1; day <= 6; day += 1) {
      const r = settle(record, [ID], now + day * DAY);
      expect(r.expired, `day ${day}`).toEqual([]);
      record = r.next;
    }
    expect(settle(record, [ID], now + 7 * DAY)).toMatchObject({ expired: [ID], next: { unused: {} } });
  });

  it('counts at most a day per pass, so a corrected clock or a long break never makes a file due at once', () => {
    const wrongClock = settle({}, [ID], 0).next; // 1970
    expect(settle(wrongClock)).toMatchObject({ expired: [], next: { at: now, unused: { [ID]: DAY } } });
    expect(settle({ at: now + 5 * DAY, unused: { [ID]: DAY } })).toMatchObject({ expired: [], next: { at: now, unused: { [ID]: DAY } } });
  });

  it('forgets a file that is used again, and starts over for a damaged record', () => {
    expect(settle({ at: now, unused: { [ID]: 6 * DAY } }, []).next).toEqual({ at: now, unused: {} });
    for (const bad of [null, [], 'x', { [ID]: 1 }, { at: 'x', unused: { [ID]: 'x' } }, { at: now, unused: { [ID]: -1 } }]) {
      expect(settle(bad)).toMatchObject({ expired: [], next: { unused: { [ID]: 0 } } });
    }
  });

  it('is written only when the files change or an hour has passed', () => {
    const record = { at: now, unused: { [ID]: 5 } };
    expect(settle(record, [ID], now + 1000).changed).toBe(false);
    expect(settle(record, [ID], now + 60 * 60 * 1000).changed).toBe(true);
    expect(settle(record, []).changed).toBe(true);
  });
});

describe('an attached file in the desktop app', () => {
  it('is stored encrypted and read back byte for byte', async () => {
    const { dir, write, read } = await account();
    expect(await write()).toEqual({ ok: true });
    expect(fs.readdirSync(dir)).toEqual([`${ID}.cadenc`]);
    expect(fs.readFileSync(path.join(dir, `${ID}.cadenc`), 'utf8')).not.toContain('secret quarterly');
    expect((await read())?.equals(BYTES)).toBe(true);
  });

  it('refuses what it cannot keep safely, and writes nothing then', async () => {
    const { h, dir, write } = await account();
    expect((await write(ID, Buffer.alloc(0))).error).toMatch(/empty/i);
    expect((await write(ID, Buffer.alloc(files.FILE_MAX_BYTES + 1))).error).toMatch(/25 MB/);
    expect((await write('note-n1-0a1b2c3d4e5f')).error).toMatch(/Invalid/); // an image id
    expect((await write('../x-file-0a1b2c3d4e5f')).error).toMatch(/Invalid/);
    const sealed = JSON.stringify({ magic: 'LDMN1', iv: 'AAAA', ct: 'AAAA' });
    for (const text of [sealed, ` \r\n\t${sealed}\n`]) {
      expect((await write(ID, Buffer.from(text))).error).toMatch(/encrypted Cadence data file/);
    }
    expect((await h.invoke('attachedFile:write', { attachmentId: ID })).ok).toBe(false);
    expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
  });

  it('accepts a file of exactly 25 MB', async () => {
    const { write, read } = await account();
    const big = Buffer.alloc(files.FILE_MAX_BYTES, 7);
    expect((await write(ID, big)).ok).toBe(true);
    expect((await read())?.equals(big)).toBe(true);
  });

  it('stops at 500 MB of attached files; images do not count', async () => {
    const { dir, write } = await account();
    fs.mkdirSync(dir, { recursive: true });
    const sparse = (name: string, size: number) => {
      fs.writeFileSync(path.join(dir, name), '');
      fs.truncateSync(path.join(dir, name), size);
    };
    sparse('note-n1-0a1b2c3d4e5f.cadenc', files.FILES_TOTAL_MAX_BYTES * 2);
    expect((await write()).ok).toBe(true);
    sparse('note-n9-file-0a1b2c3d4e5f.cadenc', Math.ceil((files.FILES_TOTAL_MAX_BYTES / 3) * 4));
    expect((await write('note-n2-file-0a1b2c3d4e5f')).error).toMatch(/500 MB/);
  });

  it('opens a read-only copy, removed at lock and at sign-out', async () => {
    const { h, opened, write } = await account();
    await write();
    expect(await h.invoke('attachedFile:open', { attachmentId: ID, name: `../${NAME}` })).toEqual({ ok: true });
    const copy = opened[0]!;
    expect(path.relative(path.join(h.userDataDir, 'opened-files'), copy)).not.toMatch(/^\.\./);
    expect(path.basename(copy)).toBe(`-${NAME}`);
    expect(fs.readFileSync(copy).equals(BYTES)).toBe(true);
    if (process.platform !== 'win32') expect(fs.statSync(copy).mode & 0o777).toBe(0o400);
    h.listeners.get('auth:reportLocked')!({});
    expect(fs.existsSync(copy)).toBe(false);
    await h.invoke('attachedFile:open', { attachmentId: ID, name: NAME });
    expect(fs.existsSync(opened[1]!)).toBe(true);
    await h.invoke('account:logout');
    expect(fs.existsSync(opened[1]!)).toBe(false);
  });

  it('never opens a program, whatever the renderer asks', async () => {
    const { h, opened, write } = await account();
    await write();
    for (const name of ['setup.exe', 'run.command', 'page.html', undefined]) {
      expect((await h.invoke('attachedFile:open', { attachmentId: ID, name })).ok).toBe(false);
    }
    expect(opened).toEqual([]);
  });

  it('saves a copy, replacing a file only once the new one is complete', async () => {
    const { h, write } = await account();
    await write();
    const target = path.join(tmpDir(), 'copy.pdf');
    fs.writeFileSync(target, 'old');
    h.pickSave(target);
    expect(await h.invoke('attachedFile:save', { attachmentId: ID, name: NAME })).toEqual({ ok: true, path: target });
    expect(fs.readFileSync(target).equals(BYTES)).toBe(true);
    expect(fs.readdirSync(path.dirname(target))).toEqual(['copy.pdf']);
    h.pickSave(path.join(path.dirname(target), 'missing-folder', 'x.pdf'));
    expect((await h.invoke('attachedFile:save', { attachmentId: ID, name: NAME })).ok).toBe(false);
    h.pickSave(null);
    expect((await h.invoke('attachedFile:save', { attachmentId: ID, name: NAME })).canceled).toBe(true);
  });

  it('says so when the file is not on this device or is damaged', async () => {
    const { h, dir, write } = await account();
    const ask = (channel: string) => h.invoke(channel, { attachmentId: ID, name: NAME });
    expect(await ask('attachedFile:status')).toEqual({ ok: true, onDevice: false, openable: true });
    expect((await ask('attachedFile:save')).error).toMatch(/not on this device/);
    await write();
    expect(await ask('attachedFile:status')).toEqual({ ok: true, onDevice: true, openable: true });
    const file = path.join(dir, `${ID}.cadenc`);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/"ct":"..../, '"ct":"AAAA'));
    expect((await ask('attachedFile:open')).ok).toBe(false);
    expect((await ask('attachedFile:save')).ok).toBe(false);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('is closed when the organization forbids exports', async () => {
    const { h, write } = await account();
    await write();
    fs.writeFileSync(path.join(h.userDataDir, 'policy.json'), JSON.stringify({ features: { dataExport: false } }));
    const again = loadMain(MAIN, { userDataDir: h.userDataDir } as never);
    await again.invoke('account:login', { email: 'files@example.com', password: 'old-password-1' });
    for (const channel of ['attachedFile:write', 'attachedFile:open', 'attachedFile:save']) {
      expect(await again.invoke(channel, { attachmentId: ID, name: NAME, bytes: new Uint8Array(3) })).toMatchObject({ reason: 'policy-disabled' });
    }
  });
});

describe('clean-up, history and locked notes', () => {
  const age = (dir: string) => {
    const record = path.join(dir, 'unused-files.json');
    const seen = JSON.parse(fs.readFileSync(record, 'utf8')) as { at: number; unused: Record<string, number> };
    for (const id of Object.keys(seen.unused)) seen.unused[id] = files.UNUSED_FILE_GRACE_MS;
    fs.writeFileSync(record, JSON.stringify(seen));
  };

  it('survives a delete and an undo, and goes only after seven unused days', async () => {
    const { dir, read, save, write } = await account();
    await write();
    await save(body(ID));
    await save(body());
    expect((await read())?.equals(BYTES)).toBe(true);
    await save(body(ID)); // undo
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'unused-files.json'), 'utf8'))).toMatchObject({ unused: {} });
    await save(body());
    age(dir);
    await save(body(), { title: 'Later' });
    expect(await read()).toBeNull();
  });

  it('is not touched by a save that started before the note held it', async () => {
    const { read, save, write } = await account();
    await write();
    await save(body(), { title: 'An older save finishing late' });
    expect((await read())?.equals(BYTES)).toBe(true);
  });

  it('stays while a version of the note uses it, or a locked note lists it', async () => {
    const { h, dir, read, save, write } = await account();
    const OTHER = 'note-n2-file-0a1b2c3d4e5f';
    await write();
    await write(OTHER);
    expect((await h.invoke('noteHistory:append', { noteId: 'note-0001', trigger: 'manual', title: 'v1', summary: '', locked: false, body: body(ID), bodyFormat: 'prosemirror' })).ok).toBe(true);
    const locked = { locked: true, attachmentRefs: [OTHER] };
    await save('', locked);
    fs.writeFileSync(path.join(dir, 'unused-files.json'), JSON.stringify({ at: 1, unused: { [ID]: files.UNUSED_FILE_GRACE_MS, [OTHER]: files.UNUSED_FILE_GRACE_MS } }));
    await save('', { ...locked, title: 'Again' });
    expect((await read())?.equals(BYTES)).toBe(true);
    expect((await read(OTHER))?.equals(BYTES)).toBe(true);
  });
});

describe('key changes, snapshots and backups', () => {
  it('survives a password change, and a snapshot from before it still brings the file back', async () => {
    const { h, dir, read, save, write } = await account();
    await write();
    await save(body(ID));
    await new Promise((r) => setTimeout(r, 20));
    await save(body(ID), { title: 'Second' });
    expect((await h.invoke('account:changePassword', { oldPassword: 'old-password-1', newPassword: 'new-password-2' })).ok).toBe(true);
    expect((await read())?.equals(BYTES)).toBe(true);
    fs.rmSync(path.join(dir, `${ID}.cadenc`));
    const backups = path.join(h.userDataDir, 'backups', path.basename(dir));
    const withFile = fs
      .readdirSync(backups)
      .filter((n) => n.startsWith('attachments-') && fs.existsSync(path.join(backups, n, `${ID}.cadenc`)))
      .map((n) => path.join(backups, `${n.replace(/^attachments-/, 'data-')}.json`))
      .filter((p) => fs.existsSync(p))
      .sort();
    expect(withFile.length).toBeGreaterThan(0);
    const restored = await h.invoke('data:restoreFromSource', { filePath: withFile[0] });
    expect(restored.ok, restored.error).toBe(true);
    expect((await read())?.equals(BYTES)).toBe(true);
  });

  it('goes with a .zip backup into another account, a file above the image limit included', async () => {
    const { h, save, write } = await account();
    const big = Buffer.alloc(5 * 1024 * 1024, 'large attached file ');
    await write(ID, big);
    await save(body(ID));
    const zip = path.join(tmpDir(), 'backup.zip');
    h.pickSave(zip);
    const exported = await h.invoke('backupArchive:export', { data: await h.invoke('data:load') });
    expect(exported).toMatchObject({ ok: true, attachmentCount: 1, attachmentsSkipped: 0 });

    const other = await account('other@example.com');
    other.h.pickOpen([zip]);
    const opened = await other.h.invoke('backupArchive:open');
    expect(opened.ok, opened.error).toBe(true);
    const gen = (await other.h.invoke('data:loadResult')).writeGeneration;
    const applied = await other.h.invoke('backupArchive:apply', { token: opened.token, workspace: opened.workspace, mode: 'replace', expectedGeneration: gen });
    expect(applied.ok, applied.error).toBe(true);
    expect((await other.read())?.equals(big)).toBe(true);
    expect(fs.readdirSync(other.dir)).toContain(`${ID}.cadenc`);
  });
});
