import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// main.cjs cannot run without Electron; `scripts/smoke/agentStart.mjs` runs all of this on a Mac.
const src = readFileSync(join(__dirname, '..', 'main.cjs'), 'utf8');

function between(start: string, end: string): string {
  const a = src.indexOf(start);
  expect(a, start).toBeGreaterThan(-1);
  const b = src.indexOf(end, a);
  expect(b, end).toBeGreaterThan(a);
  return src.slice(a, b);
}

describe('a start by an assistant in main.cjs', () => {
  it('ends before anything is moved or locked when another Cadence has the data open', () => {
    const at = src.indexOf('!mayOpenForAgent({');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(src.indexOf('app.requestSingleInstanceLock()'));
    expect(between("app.on('second-instance'", '\n});')).toContain('START_FLAG');
  });

  it('a second one never removes the socket of the first', () => {
    expect(src.indexOf('agentAccess.clearLeftovers()')).toBeGreaterThan(src.indexOf('app.whenReady().then('));
  });

  it('nothing the user would have to do again is decided while nobody sees it', () => {
    expect(src).toContain('if (!startedUnseen()) clearSession();');
  });

  it('is not offered with a data folder of its own or in development', () => {
    expect(between('  opensForAgents:', '\n')).toContain('app.isPackaged && !dataDirOverridden');
  });

  it('starts alone add no backup: files that are never copied do not count, attachments and note versions do', () => {
    const same = between('function newestSnapshotIsCurrent', '\n}\n');
    expect(same).toContain('.filter(({ file }) => fs.statSync(file).size > 0)');
    expect(same).toContain("prefix: 'attachments-', dir: attachmentsDirForUser(userId)");
    expect(same).toContain("prefix: 'note-history-', dir: noteHistoryRootForUser(userId)");
    // Half a copy goes only at a start; before a write it is better than none.
    expect(between('function snapshotCurrentDataFile', '\n}\n')).toContain("of label === 'launch' ? made : []");
  });

  it('a download that was called off does not leave the screen at “downloading”', () => {
    expect(between("autoUpdater.on('update-cancelled'", '\n')).toContain("status: 'not-available'");
  });

  it('a quit says why, so that it stays closed long enough', () => {
    const quit = between("app.on('will-quit'", '\n});');
    expect(quit).toMatch(/onQuit\(isClosingForUpdate\(\) \|\| .*\? 'update' : startedUnseen\(\) \? 'declined' : 'quit'\)/);
  });
});
