'use strict';

/**
 * One fixed path for the helper program, kept in Cadence's own folder: agents' settings name this link, and Cadence
 * points it at its current helper on every start. Moving or updating the app then breaks no connection.
 */

const nodeFs = require('fs');
const path = require('path');

/** Run from a disk image or macOS's temporary copy of a download: the next start is somewhere else. */
const isTemporaryPlace = (file) => file.startsWith('/Volumes/') || file.includes('/AppTranslocation/');

/** @param {{ file: string; helperPath: () => string; fs?: typeof nodeFs }} deps file: in a folder only the user can enter */
function createHelperLink({ file, helperPath, fs = nodeFs }) {
  const target = () => {
    try {
      return fs.readlinkSync(file);
    } catch {
      return null;
    }
  };

  /** @returns {boolean} whether the link points at the current helper now */
  function refresh() {
    const helper = helperPath();
    if (target() === helper) return true;
    if (isTemporaryPlace(helper)) return false;
    const tmp = `${file}.new`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.rmSync(tmp, { force: true });
      // A new link under another name, then a rename: what was there is replaced, never followed.
      fs.symlinkSync(helper, tmp);
      fs.renameSync(tmp, file);
    } catch {
      fs.rmSync(tmp, { force: true });
    }
    return target() === helper;
  }

  return { path: file, refresh };
}

module.exports = { createHelperLink, isTemporaryPlace };
