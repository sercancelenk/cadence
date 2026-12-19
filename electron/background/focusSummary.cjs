'use strict';

/**
 * Today's focus items for the menu bar menu. The renderer sends a short list; main keeps it in memory only
 * and hands it out only while the lock gate allows content and only to the account that sent it.
 */

const MAX_ITEMS = 5;
const MAX_ID_LENGTH = 200;
const MAX_TITLE_LENGTH = 80;

/**
 * @typedef {{ id: string; title: string; done: boolean }} FocusItem
 */

/**
 * Validates the renderer's list. Anything malformed rejects the whole list (null), so a half-valid
 * payload never shows. At most the first 5 items are kept; titles are trimmed and cut to 80 characters.
 * @param {unknown} input
 * @returns {FocusItem[] | null}
 */
function validateFocusSummary(input) {
  if (!Array.isArray(input)) return null;
  /** @type {FocusItem[]} */
  const out = [];
  for (const raw of input.slice(0, MAX_ITEMS)) {
    if (!raw || typeof raw !== 'object') return null;
    const { id, title, done } = /** @type {Record<string, unknown>} */ (raw);
    if (typeof id !== 'string' || !id || id.length > MAX_ID_LENGTH) return null;
    if (typeof title !== 'string') return null;
    if (typeof done !== 'boolean') return null;
    // Array.from splits by code point, so a cut never leaves half of a surrogate pair.
    const chars = Array.from(title.trim());
    const cut = chars.length > MAX_TITLE_LENGTH ? chars.slice(0, MAX_TITLE_LENGTH).join('') : chars.join('');
    out.push({ id, title: cut, done });
  }
  return out;
}

/**
 * @param {{ contentAllowed: () => boolean; currentUserId: () => string | null }} gate
 */
function createFocusSummaryStore(gate) {
  /** @type {{ uid: string; items: FocusItem[] } | null} */
  let stored = null;

  /** @param {unknown} input @returns {boolean} whether the list was kept */
  function set(input) {
    const items = validateFocusSummary(input);
    if (!items) return false;
    const uid = gate.currentUserId();
    if (!uid || !gate.contentAllowed()) {
      stored = null;
      return false;
    }
    stored = { uid, items };
    return true;
  }

  /** @returns {FocusItem[]} */
  function get() {
    if (!stored) return [];
    if (!gate.contentAllowed() || gate.currentUserId() !== stored.uid) {
      stored = null;
      return [];
    }
    return stored.items.map((item) => ({ ...item }));
  }

  function clear() {
    stored = null;
  }

  return { set, get, clear };
}

module.exports = { validateFocusSummary, createFocusSummaryStore, MAX_ITEMS, MAX_TITLE_LENGTH, MAX_ID_LENGTH };
