import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
type Item = { label: string; accelerator?: string; click: () => void };
const { buildAppCommandMenuItems } = require('./menuItems.cjs') as {
  buildAppCommandMenuItems: (
    acc: (id: string) => string | undefined,
    on: (id: string) => void,
  ) => { file: Item[]; view: Item[]; settings: Item; help: Item[] };
};
const { APP_SHORTCUTS } = require('./keymapDefaults.cjs') as { APP_SHORTCUTS: { id: string; defaultAccelerator: string }[] };

const defaults = (id: string) => APP_SHORTCUTS.find((e) => e.id === id)?.defaultAccelerator;

describe('app menu items for app shortcuts', () => {
  it('carry the effective accelerators and send their command', () => {
    const onCommand = vi.fn();
    const m = buildAppCommandMenuItems(defaults, onCommand);
    const all = [...m.file, ...m.view, m.settings, ...m.help];
    expect(all.map((i) => [i.label, i.accelerator])).toEqual([
      ['New Note', 'CommandOrControl+N'],
      ['New Task', 'CommandOrControl+Shift+N'],
      ['Open File…', 'CommandOrControl+O'],
      ['Go to To-dos', 'CommandOrControl+1'],
      ['Go to Agenda', 'CommandOrControl+2'],
      ['Go to Planning', 'CommandOrControl+3'],
      ['Go to Notes', 'CommandOrControl+4'],
      ['Settings…', 'CommandOrControl+,'],
      ['Keyboard Shortcuts', 'CommandOrControl+/'],
    ]);
    for (const i of all) i.click();
    expect(onCommand.mock.calls.map((c) => c[0])).toEqual(APP_SHORTCUTS.map((e) => e.id));
  });

  it('follow a custom binding and drop an invalid one', () => {
    const m = buildAppCommandMenuItems((id) => (id === 'newNote' ? 'CommandOrControl+Alt+N' : undefined), () => undefined);
    expect(m.file[0].accelerator).toBe('CommandOrControl+Alt+N');
    expect('accelerator' in m.file[1]).toBe(false);
  });
});

// main.cjs cannot run without Electron; check its wiring statically.
const main = readFileSync(join(__dirname, '..', 'main.cjs'), 'utf8');
function body(name: string): string {
  const start = main.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  return main.slice(start, main.indexOf('\n}\n', start));
}

describe('main.cjs wiring', () => {
  it('buildMenu places the app command items (Settings in the app menu on macOS, under File elsewhere)', () => {
    const b = body('buildMenu');
    expect(b).toContain('buildAppCommandMenuItems((id) => shortcuts.appAccelerator(id), sendAppCommand)');
    expect(b).toContain('...commands.file');
    expect(b).toContain('...commands.view');
    expect(b).toContain('...commands.help');
    expect(b).toContain("...(isMac ? [] : [commands.settings, { type: 'separator' }])");
    expect(b.match(/commands\.settings/g)?.length).toBe(2);
  });

  it('rebuilds the menu when bindings change and unregisters on will-quit', () => {
    expect(main).toContain('onAppBindingsChanged: () => buildMenu()');
    expect(main).toMatch(/app\.on\('will-quit', \(\) => \{\s*shortcuts\.stop\(\);/);
    expect(main).toContain('shortcuts.start();');
  });

  it('shortcut IPC is limited to the main window', () => {
    for (const channel of ['shortcuts:get', 'shortcuts:set', 'shortcuts:reset']) {
      const at = main.indexOf(`ipcMain.handle('${channel}'`);
      expect(at, channel).toBeGreaterThan(-1);
      expect(main.slice(at, at + 200)).toContain('if (!isMainWindowSender(event.sender))');
    }
  });

  it('global quick note / task go through the menu bar action (same lock behaviour)', () => {
    const b = body('handleGlobalShortcut');
    expect(b).toContain('handleTrayAction(kind === \'task\' ? TRAY_ACTIONS.NEW_TASK : TRAY_ACTIONS.QUICK_NOTE)');
    expect(b).toContain('contentAllowed: () => lockGate.contentAllowed()');
  });
});
