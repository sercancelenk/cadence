'use strict';

const { t } = require('../i18n/index.cjs');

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
    file: [item('newNote', t('New Note')), item('newTaskInApp', t('New Task')), item('openFile', t('Open File…'))],
    view: [
      item('goTodos', t('Go to To-dos')),
      item('goAgenda', t('Go to Agenda')),
      item('goPlanning', t('Go to Planning')),
      item('goNotes', t('Go to Notes')),
    ],
    settings: item('openSettings', t('Settings…')),
    help: [item('showShortcuts', t('Keyboard Shortcuts'))],
  };
}

module.exports = { buildAppCommandMenuItems };
