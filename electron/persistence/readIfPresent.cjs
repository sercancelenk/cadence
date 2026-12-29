'use strict';

const fs = require('fs');

const isMissing = (err) => err?.code === 'ENOENT' || err?.code === 'ENOTDIR';

/**
 * The text of a file, or null when there is none. Every other failure throws: code that writes a file back must never
 * take "could not be read just now" for "empty" (`fs.existsSync` answers "no" to every error).
 */
function readTextIfPresent(file, fsImpl = fs) {
  try {
    return fsImpl.readFileSync(file, 'utf8');
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

module.exports = { isMissing, readTextIfPresent };
