'use strict';

const path = require('path');

/**
 * Since Electron 43 every "Open" dialog without a `defaultPath` starts in Downloads; before, macOS went back to the folder
 * used last. This brings that back for as long as Cadence runs. Only the folder is kept, and only in memory.
 * @param {Pick<import('electron').Dialog, 'showOpenDialog'>} dialog changed in place, for every caller
 */
function reopenInLastFolder(dialog) {
  const show = dialog.showOpenDialog;
  let last;
  dialog.showOpenDialog = async (...args) => {
    const options = args.at(-1);
    if (last && options && !options.defaultPath) args[args.length - 1] = { ...options, defaultPath: last };
    const pick = await show.apply(dialog, args);
    if (!pick.canceled && pick.filePaths?.[0]) last = path.dirname(pick.filePaths[0]);
    return pick;
  };
}

module.exports = { reopenInLastFolder };
