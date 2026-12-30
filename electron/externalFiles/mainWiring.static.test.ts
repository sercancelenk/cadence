import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// main.cjs cannot run without Electron; check the file-mode wiring statically.
const src = readFileSync(join(__dirname, '..', 'main.cjs'), 'utf8');
const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'));
const enterprise = JSON.parse(readFileSync(join(__dirname, '..', '..', 'electron-builder.enterprise.json'), 'utf8'));

function between(start: string, end: string): string {
  const a = src.indexOf(start);
  expect(a, start).toBeGreaterThan(-1);
  const b = src.indexOf(end, a);
  expect(b, end).toBeGreaterThan(a);
  return src.slice(a, b);
}

describe('file mode wiring in main.cjs', () => {
  it("'open-file' is handled at load time (before ready), with preventDefault", () => {
    const at = src.indexOf("app.on('open-file'");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(src.indexOf('app.whenReady()'));
    const block = src.slice(at, src.indexOf('});', at));
    expect(block).toContain('event.preventDefault()');
    expect(block).toContain('externalFiles.openPath(filePath)');
  });

  it('before-quit: quick capture first, then file mode, then the renderer flush', () => {
    const b = between("app.on('before-quit'", '\n});');
    const qc = b.indexOf('holdQuitForQuickCapture()');
    const ef = b.indexOf('holdQuitForExternalFiles()');
    const flush = b.indexOf('quitSave.request()');
    expect(qc).toBeGreaterThan(-1);
    expect(ef).toBeGreaterThan(qc);
    expect(flush).toBeGreaterThan(ef);
    expect(b).toContain('!quitSave.isWaiting() && holdQuitForExternalFiles()');
  });

  it('second-instance and launch argv go through filePathsFromArgv; markReady runs after the window exists', () => {
    expect(between("app.on('second-instance'", '\n});')).toContain('filePathsFromArgv(commandLine, fs)');
    const ready = between('app.whenReady().then(', "app.on('will-quit'");
    expect(ready.indexOf('externalFiles.markReady()')).toBeGreaterThan(ready.indexOf('createWindow({ startHidden })'));
  });

  it('the close guard is attached after the background close handler', () => {
    const at = src.indexOf('attachWindowCloseHandler(mainWindow);');
    expect(src.indexOf('externalFiles.guardWindowClose(mainWindow', at)).toBeGreaterThan(at);
  });

  it('Open File… is shown by main, never sent to the renderer as a command', () => {
    const b = between('function sendAppCommand(', '\n}\n');
    expect(b.indexOf("id === 'openFile'")).toBeLessThan(b.indexOf('dispatchAppCommand('));
    expect(b).toContain('externalFiles.openFromMenu()');
  });

  it('an update install asks first', () => {
    const b = between("ipcMain.handle('app:installUpdate'", '\n});');
    expect(b).toContain('await externalFiles.confirmBeforeExit()');
    expect(b.indexOf('confirmBeforeExit')).toBeLessThan(b.indexOf('u.quitAndInstall()'));
  });

  it('a renderer reset ends the question and the page\'s files: closed, reload and crash of the main window', () => {
    expect(src.match(/externalFiles\.onMainRendererReset\('/g)?.length).toBe(3);
    // Only a real close deletes backups; a reload or a crash leaves them for the next close, sign-out or quit.
    expect(between("mainWindow.on('closed'", '\n  });')).toContain("externalFiles.onMainRendererReset('closed')");
    expect(between("mainWindow.webContents.on('did-navigate'", '\n  });')).toContain("externalFiles.onMainRendererReset('navigated')");
    const crashed = between("mainWindow.webContents.on('render-process-gone', (_e, details) => {\n    // The lock", '\n  });');
    expect(crashed).toContain("externalFiles.onMainRendererReset('crashed')");
    // The page's lock screen is gone too: the gate closes before anything else happens.
    expect(crashed.indexOf('lockGate.onSessionOrRendererReset()')).toBeGreaterThan(-1);
    expect(crashed.indexOf('lockGate.onSessionOrRendererReset()')).toBeLessThan(crashed.indexOf('windowRecovery.crashed('));
  });
});

describe('file mode is session-scoped (owner decision 2026-12-20)', () => {
  it('start-up sweeps leftover backups before any file can open', () => {
    const ready = between('app.whenReady().then(', "app.on('will-quit'");
    const sweep = ready.indexOf('externalFileBackups.sweepAll()');
    expect(sweep).toBeGreaterThan(-1);
    expect(sweep).toBeLessThan(ready.indexOf('externalFiles.markReady()'));
  });

  it('quit, sign-out and a new session end the files and their backups', () => {
    expect(between("app.on('will-quit'", '\n});')).toContain('externalFiles.onQuit()');
    expect(between('function clearSession(', '\n}\n')).toContain('externalFiles.onAccountChanged(null)');
    const write = between('function writeSession(', '\n}\n');
    expect(write).toContain('if (wrote) externalFiles.onAccountChanged(userId)');
  });

  it('externalFile:close is exposed by the preload and handled by main', () => {
    const preload = readFileSync(join(__dirname, '..', 'preload.cjs'), 'utf8');
    const controller = readFileSync(join(__dirname, 'index.cjs'), 'utf8');
    expect(preload).toContain("closeExternalFile: (payload) => ipcRenderer.invoke('externalFile:close', payload)");
    expect(controller).toContain("ipcMain.handle('externalFile:close'");
    expect(preload).toContain("dismissExternalFileRecovery: (payload) => ipcRenderer.invoke('externalFile:dismissRecovery', payload)");
    expect(controller).toContain("ipcMain.handle('externalFile:dismissRecovery'");
  });
});

describe('file mode quit question channels (preload <-> main)', () => {
  const preload = readFileSync(join(__dirname, '..', 'preload.cjs'), 'utf8');
  const controller = readFileSync(join(__dirname, 'index.cjs'), 'utf8');
  it.each(['externalFile:quit-answer', 'externalFile:quit-shown'])('%s is sent by the preload and handled by main', (channel) => {
    expect(preload).toContain(`ipcRenderer.send('${channel}'`);
    expect(controller).toContain(`ipcMain.on('${channel}'`);
  });
});

describe('Finder associations (macOS)', () => {
  const expected = [
    { ext: ['md', 'markdown'], name: 'Markdown document', role: 'Editor', rank: 'Alternate' },
    { ext: 'txt', name: 'Plain text document', role: 'Editor', rank: 'Alternate' },
  ];
  it('Editor role, Alternate rank (never takes the default by itself), same in the enterprise build', () => {
    expect(pkg.build.mac.fileAssociations).toEqual(expected);
    expect(enterprise.mac.fileAssociations).toEqual(expected);
  });
});
