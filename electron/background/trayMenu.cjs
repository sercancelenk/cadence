'use strict';

/**
 * Menu bar (tray) menu templates. Pure: no Electron import, so tests can check exactly what a locked or
 * signed-out menu shows. The caller turns the template into a menu with `Menu.buildFromTemplate` each time
 * the icon is clicked, so the menu is never stale.
 *
 * Content (Today's focus) appears only when the lock gate allows it.
 */

const TRAY_ACTIONS = Object.freeze({
  QUICK_NOTE: 'quick-note',
  NEW_TASK: 'new-task',
  OPEN_FOCUS_ITEM: 'open-focus-item',
  OPEN_PLANNING: 'open-planning',
  OPEN_APP: 'open-app',
  OPEN_SETTINGS: 'open-settings',
  TOGGLE_STICKIES: 'toggle-stickies',
  FOCUS_STICKY: 'focus-sticky',
  TOGGLE_AGENT_ACCESS: 'toggle-agent-access',
  QUIT: 'quit',
});

const MAX_FOCUS_ITEMS_IN_MENU = 5;

/**
 * @typedef {{ id: string; title: string; done: boolean }} FocusItem
 * @typedef {{ quickNote?: string; newTask?: string; toggleCadence?: string; toggleStickies?: string }} TrayAccelerators
 *   Global shortcuts that are registered right now, shown beside their items.
 * @typedef {{ supported: boolean; visible: boolean; pinnedCount: number; items: { noteId: string; title: string }[] }} TrayStickiesState
 *   Desktop sticky notes (macOS). `items` holds titles only while content is allowed.
 * @typedef {{ signedIn: boolean; contentAllowed: boolean; showFocusInMenu: boolean; focusItems: FocusItem[]; accelerators?: TrayAccelerators; stickies?: TrayStickiesState; agentAccess?: { on: boolean; paused: boolean } }} TrayMenuState
 * @typedef {(action: string, payload?: { itemId: string }) => void} TrayActionHandler
 * @typedef {{ label?: string; type?: 'separator'; enabled?: boolean; click?: () => void; accelerator?: string; registerAccelerator?: boolean; submenu?: TrayMenuItem[] }} TrayMenuItem
 */

const MAX_STICKY_ITEMS_IN_MENU = 8;

/**
 * macOS menu bar menu.
 * @param {TrayMenuState} state
 * @param {TrayActionHandler} onAction
 * @returns {TrayMenuItem[]}
 */
function buildTrayMenuTemplate(state, onAction) {
  const item = (label, action, payload) => ({ label, click: () => onAction(action, payload) });
  // The global shortcut does the work; the menu only shows the keys (registerAccelerator: false, per
  // Electron's keyboard-shortcuts tutorial; that property applies on Windows and Linux).
  const withKeys = (menuItem, accelerator) =>
    typeof accelerator === 'string' && accelerator ? { ...menuItem, accelerator, registerAccelerator: false } : menuItem;
  const keys = state.accelerators || {};
  const separator = { type: /** @type {'separator'} */ ('separator') };

  if (!state.signedIn || !state.contentAllowed) {
    return [
      { label: state.signedIn ? 'Cadence is locked' : 'Signed out', enabled: false },
      withKeys(item('Open Cadence', TRAY_ACTIONS.OPEN_APP), keys.toggleCadence),
      separator,
      item('Quit Cadence', TRAY_ACTIONS.QUIT),
    ];
  }

  /** @type {TrayMenuItem[]} */
  const template = [
    withKeys(item('Quick note…', TRAY_ACTIONS.QUICK_NOTE), keys.quickNote),
    withKeys(item('New task…', TRAY_ACTIONS.NEW_TASK), keys.newTask),
  ];

  const focusItems = Array.isArray(state.focusItems) ? state.focusItems.slice(0, MAX_FOCUS_ITEMS_IN_MENU) : [];
  if (state.showFocusInMenu && focusItems.length > 0) {
    template.push(separator, { label: "Today's focus", enabled: false });
    for (const focus of focusItems) {
      const title = focus.title || 'Untitled task';
      template.push(item(focus.done ? `✓ ${title}` : title, TRAY_ACTIONS.OPEN_FOCUS_ITEM, { itemId: focus.id }));
    }
    template.push(item('Open Planning', TRAY_ACTIONS.OPEN_PLANNING));
  }

  const stickies = state.stickies;
  if (stickies && stickies.supported) {
    /** @type {TrayMenuItem[]} */
    const submenu = [];
    if (stickies.pinnedCount > 0) {
      submenu.push(
        withKeys(
          item(stickies.visible ? 'Hide all' : 'Show all', TRAY_ACTIONS.TOGGLE_STICKIES),
          keys.toggleStickies,
        ),
      );
      const titled = Array.isArray(stickies.items) ? stickies.items.slice(0, MAX_STICKY_ITEMS_IN_MENU) : [];
      if (titled.length > 0) {
        submenu.push(separator);
        for (const sticky of titled) {
          submenu.push(item(sticky.title || 'Untitled note', TRAY_ACTIONS.FOCUS_STICKY, { itemId: sticky.noteId }));
        }
      }
    } else {
      submenu.push({ label: 'No notes pinned', enabled: false });
    }
    template.push(separator, { label: 'Sticky notes', submenu });
  }

  if (state.agentAccess?.on) {
    const label = state.agentAccess.paused ? 'Resume agent access' : 'Pause agent access';
    template.push(separator, item(label, TRAY_ACTIONS.TOGGLE_AGENT_ACCESS));
  }

  template.push(
    separator,
    withKeys(item('Open Cadence', TRAY_ACTIONS.OPEN_APP), keys.toggleCadence),
    item('Settings…', TRAY_ACTIONS.OPEN_SETTINGS),
    separator,
    item('Quit Cadence', TRAY_ACTIONS.QUIT),
  );
  return template;
}

/**
 * Linux tray menu: unchanged from the Linux-only module (Show Cadence / Quit Cadence).
 * @param {TrayActionHandler} onAction
 * @returns {TrayMenuItem[]}
 */
function buildLinuxTrayMenuTemplate(onAction) {
  return [
    { label: 'Show Cadence', click: () => onAction(TRAY_ACTIONS.OPEN_APP) },
    { type: 'separator' },
    { label: 'Quit Cadence', click: () => onAction(TRAY_ACTIONS.QUIT) },
  ];
}

module.exports = {
  TRAY_ACTIONS,
  MAX_FOCUS_ITEMS_IN_MENU,
  MAX_STICKY_ITEMS_IN_MENU,
  buildTrayMenuTemplate,
  buildLinuxTrayMenuTemplate,
};
