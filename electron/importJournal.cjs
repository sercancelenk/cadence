'use strict';

/**
 * Imports and restores that have not been seen through to the end.
 *
 * Replacing the workspace is one atomic write; the images, files and note history that belong to it follow one by
 * one. When Cadence is stopped in between, the notes are in and some of what they show is not. A line in
 * `cadence-import-<uid>.json`, written before the workspace is touched and taken out after the last file, is how the
 * next start knows.
 *
 * It holds where the backup was, its size and time, and when; no content. Older builds ignore the file. Losing it
 * costs the reminder, never data.
 */

const crypto = require('crypto');

const KINDS = ['zip', 'folder', 'snapshot'];

/**
 * @typedef {{
 *   id: string;
 *   kind: 'zip' | 'folder' | 'snapshot';
 *   path: string;
 *   size: number;
 *   mtimeMs: number;
 *   fromGeneration: number;
 *   replaced: boolean;
 *   startedAt: string;
 * }} ImportEntry `replaced`: the workspace write is known to have happened.
 *
 * @param {{ fs: typeof import('fs'); fileFor: (uid: string) => string; writeFile: (file: string, text: string) => { ok: boolean } }} deps
 */
function createImportJournal(deps) {
  /** @returns {ImportEntry[]} */
  function read(uid) {
    try {
      const { imports } = JSON.parse(deps.fs.readFileSync(deps.fileFor(uid), 'utf8'));
      return imports.filter(
        (e) => e && typeof e.id === 'string' && KINDS.includes(e.kind) && typeof e.path === 'string' && Number.isFinite(e.size) && Number.isFinite(e.fromGeneration),
      );
    } catch {
      return [];
    }
  }

  function write(uid, imports) {
    try {
      if (imports.length) return deps.writeFile(deps.fileFor(uid), JSON.stringify({ v: 1, imports })).ok === true;
      deps.fs.rmSync(deps.fileFor(uid), { force: true });
      return true;
    } catch (err) {
      console.warn('[cadence] could not note the state of an import', err);
      return false;
    }
  }

  return {
    /**
     * Call right before the workspace is replaced.
     * @param {Pick<ImportEntry, 'kind' | 'path' | 'size' | 'mtimeMs' | 'fromGeneration'>} source
     * @returns {string | null} null when it is not on disk; the import must then not start
     */
    begin(uid, source) {
      const entry = { ...source, id: crypto.randomUUID(), replaced: false, startedAt: new Date().toISOString() };
      return write(uid, [...read(uid), entry]) ? entry.id : null;
    },

    /**
     * The workspace write happened.
     * @param {boolean} whole nothing of the earlier workspace was kept, so what earlier imports still missed is moot
     */
    replaced(uid, id, whole) {
      write(uid, read(uid).filter((e) => e.id === id || !whole).map((e) => (e.id === id ? { ...e, replaced: true } : e)));
    },

    end: (uid, id) => write(uid, read(uid).filter((e) => e.id !== id)),

    /**
     * Before the first save of a session: an import that stopped before it wrote the workspace changed nothing.
     * @param {number} generation the one the workspace on disk is at
     */
    settle(uid, generation) {
      const all = read(uid);
      if (all.every((e) => e.replaced)) return;
      write(uid, all.filter((e) => e.replaced || generation > e.fromGeneration).map((e) => ({ ...e, replaced: true })));
    },

    /** Imports that replaced the workspace and did not get to their end. */
    unfinished: (uid) => read(uid).filter((e) => e.replaced),
  };
}

module.exports = { createImportJournal };
