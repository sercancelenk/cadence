import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { runGlobalShortcutAction, dispatchAppCommand, APP_COMMAND_IDS } = require('./actions.cjs') as {
  APP_COMMAND_IDS: string[];
  runGlobalShortcutAction: (id: string, deps: Record<string, unknown>) => void;
  dispatchAppCommand: (id: string, deps: Record<string, unknown>) => void;
};

function deps(contentAllowed: boolean, frontmost = false) {
  return {
    contentAllowed: vi.fn(() => contentAllowed),
    openQuickCapture: vi.fn(),
    showMainWindow: vi.fn(),
    hideMainWindow: vi.fn(),
    isMainWindowFrontmost: vi.fn(() => frontmost),
    openPath: vi.fn(),
    toggleStickies: vi.fn(() => 'shown' as string),
  };
}

describe('global shortcut actions and the lock', () => {
  it.each([
    ['quickNote', 'note'],
    ['newTask', 'task'],
  ])('%s: unlocked opens quick capture (%s)', (id, kind) => {
    const d = deps(true);
    runGlobalShortcutAction(id, d);
    expect(d.openQuickCapture).toHaveBeenCalledWith(kind);
    expect(d.showMainWindow).not.toHaveBeenCalled();
  });

  it.each(['quickNote', 'newTask', 'todayFocus', 'toggleStickies'])('%s: locked or signed out only shows the main window', (id) => {
    const d = deps(false);
    runGlobalShortcutAction(id, d);
    expect(d.showMainWindow).toHaveBeenCalledTimes(1);
    expect(d.openQuickCapture).not.toHaveBeenCalled();
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.toggleStickies).not.toHaveBeenCalled();
  });

  it('toggleStickies unlocked toggles the stickies; a lock found then shows the main window', () => {
    const d = deps(true);
    runGlobalShortcutAction('toggleStickies', d);
    expect(d.toggleStickies).toHaveBeenCalledTimes(1);
    expect(d.showMainWindow).not.toHaveBeenCalled();
    const raced = deps(true);
    raced.toggleStickies.mockReturnValue('locked');
    runGlobalShortcutAction('toggleStickies', raced);
    expect(raced.showMainWindow).toHaveBeenCalledTimes(1);
  });

  it('todayFocus unlocked opens Planning', () => {
    const d = deps(true);
    runGlobalShortcutAction('todayFocus', d);
    expect(d.openPath).toHaveBeenCalledWith('/planning');
  });

  it('toggleCadence hides a frontmost window and shows it otherwise, locked or not', () => {
    for (const allowed of [true, false]) {
      const front = deps(allowed, true);
      runGlobalShortcutAction('toggleCadence', front);
      expect(front.hideMainWindow).toHaveBeenCalledTimes(1);
      expect(front.showMainWindow).not.toHaveBeenCalled();
      const back = deps(allowed, false);
      runGlobalShortcutAction('toggleCadence', back);
      expect(back.showMainWindow).toHaveBeenCalledTimes(1);
      expect(back.hideMainWindow).not.toHaveBeenCalled();
    }
  });

  it('unknown ids do nothing', () => {
    const d = deps(true);
    runGlobalShortcutAction('newNote', d);
    for (const fn of Object.values(d)) if (fn !== d.contentAllowed) expect(fn).not.toHaveBeenCalled();
  });
});

describe('dispatchAppCommand', () => {
  it('lists the app commands', () => {
    expect(APP_COMMAND_IDS).toEqual([
      'newNote', 'newTaskInApp', 'openFile', 'goTodos', 'goAgenda', 'goPlanning', 'goNotes', 'openSettings', 'showShortcuts',
    ]);
  });

  it('unlocked: shows the window and sends the command', () => {
    const d = { contentAllowed: () => true, showMainWindow: vi.fn(), send: vi.fn() };
    dispatchAppCommand('goPlanning', d);
    expect(d.showMainWindow).toHaveBeenCalled();
    expect(d.send).toHaveBeenCalledWith('goPlanning');
  });

  it('locked: shows the window, sends nothing', () => {
    const d = { contentAllowed: () => false, showMainWindow: vi.fn(), send: vi.fn() };
    dispatchAppCommand('newNote', d);
    expect(d.showMainWindow).toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });

  it('ignores unknown ids', () => {
    const d = { contentAllowed: () => true, showMainWindow: vi.fn(), send: vi.fn() };
    dispatchAppCommand('quickNote', d);
    expect(d.showMainWindow).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });
});
