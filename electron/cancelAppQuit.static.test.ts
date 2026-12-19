import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// main.cjs cannot be loaded without Electron; guard the cancelled-quit path statically.
const src = readFileSync(join(__dirname, 'main.cjs'), 'utf8');

function body(name: string): string {
  const start = src.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf('\n}\n', start);
  return src.slice(start, end);
}

describe('cancelled quit (beforeunload kept the window open)', () => {
  it('finishAppQuit records that it stopped reminder sync', () => {
    const fin = body('finishAppQuit');
    expect(fin.indexOf('stopReminderSync()')).toBeLessThan(fin.indexOf('reminderSyncStopped = true'));
  });

  it('cancelAppQuit restarts reminders and update checks, and disposes the bridge before dropping it', () => {
    const c = body('cancelAppQuit');
    expect(c).toContain('appQuittingConfirmed = false');
    expect(c).toContain('startReminderSync()');
    expect(c).toContain('startPeriodicUpdateCheck()');
    expect(c.indexOf('persistBridge?.dispose()')).toBeLessThan(c.indexOf('persistBridge = null'));
    expect(c).toContain('cancelBackgroundQuitting()');
  });

  it('cancelAppQuit brings the sticky notes back on the current lock state, once quitting is undone', () => {
    const c = body('cancelAppQuit');
    expect(c).toContain('stickies.onGateChange(lockGate.getState())');
    expect(c.indexOf('cancelBackgroundQuitting()')).toBeLessThan(c.indexOf('stickies.onGateChange('));
  });
});

describe('Help > User guide', () => {
  it('loads the guide in the main window only, never in a focused sticky or quick note window', () => {
    const start = src.indexOf("label: 'User guide'");
    expect(start).toBeGreaterThan(-1);
    const click = src.slice(start, src.indexOf('},', src.indexOf('loadURL', start)));
    expect(click).toContain('const win = mainWindow;');
    expect(click).not.toContain('getFocusedWindow');
  });
});
