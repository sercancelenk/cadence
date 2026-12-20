'use strict';

/**
 * Application menu items for the app-scope shortcuts. Pure (no Electron import): electron/main.cjs buildMenu
 * places them, and tests check the accelerators. An item has no accelerator when its binding is invalid.
 */

/**
 * @typedef {{ label: string; accelerator?: string; click: () => void }} AppCommandMenuItem
 * @param {(id: string) => string | undefined} acceleratorFor
 * @param {(id: string) => void} onCommand
 */
function buildAppCommandMenuItems(acceleratorFor, onCommand) {
  /** @returns {AppCommandMenuItem} */
  const item = (id, label) => {
    const accelerator = acceleratorFor(id);
    return { label, ...(accelerator ? { accelerator } : {}), click: () => onCommand(id) };
  };
  return {
    file: [item('newNote', 'New Note'), item('newTaskInApp', 'New Task'), item('openFile', 'Open File…')],
    view: [
      item('goTodos', 'Go to To-dos'),
      item('goAgenda', 'Go to Agenda'),
      item('goPlanning', 'Go to Planning'),
      item('goNotes', 'Go to Notes'),
    ],
    settings: item('openSettings', 'Settings…'),
    help: [item('showShortcuts', 'Keyboard Shortcuts')],
  };
}

module.exports = { buildAppCommandMenuItems };
