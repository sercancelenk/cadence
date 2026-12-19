'use strict';

/**
 * Checks for everything that crosses into or out of the sticky note windows. Pure: no Electron import.
 *
 * A sticky window only ever gets a display model that went through `sanitizeDisplayModel` here: a fresh
 * object with known fields of known types, plain strings only. The sticky page draws it with DOM text nodes,
 * never as HTML.
 */

const STICKY_COLORS = Object.freeze(['yellow', 'pink', 'blue', 'green', 'purple', 'gray']);
const DEFAULT_STICKY_COLOR = 'yellow';
/** Approved limit (decision Y4): at most 8 sticky notes. */
const MAX_STICKIES = 8;
const MIN_STICKY_WIDTH = 180;
const MIN_STICKY_HEIGHT = 140;
const NOTE_ID_MAX_LENGTH = 200;

const BLOCK_TYPES = Object.freeze(['heading', 'paragraph', 'bullet', 'ordered', 'task']);
const MAX_TITLE_LENGTH = 200;
const MAX_BLOCKS = 300;
const MAX_RUNS_PER_BLOCK = 200;
/** The renderer truncates to about 4000 characters; main refuses to carry more than this in any case. */
const MAX_MODEL_TEXT = 6000;
const MAX_TASK_INDEX = 9999;
const MAX_REVISION_LENGTH = 100;
const MAX_REQUEST_ID_LENGTH = 100;
const TOGGLE_ERRORS = Object.freeze(['stale', 'busy', 'locked', 'not-found', 'unavailable', 'failed', 'invalid']);
/** Names that reach Object.prototype through a plain object: never used as a map key. */
const RESERVED_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** @param {unknown} value @returns {value is string} */
function isValidNoteId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= NOTE_ID_MAX_LENGTH &&
    !CONTROL_CHARS.test(value) &&
    !RESERVED_KEYS.includes(value)
  );
}

/** @param {unknown} value @returns {value is string} */
function isStickyColor(value) {
  return typeof value === 'string' && STICKY_COLORS.includes(value);
}

/**
 * A note revision as the renderer reports it (the note's `updatedAt`, or a revision field).
 * @param {unknown} value
 * @returns {string | number | null}
 */
function sanitizeRevision(value) {
  if (typeof value === 'string' && value.length > 0 && value.length <= MAX_REVISION_LENGTH && !CONTROL_CHARS.test(value)) {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

/**
 * @typedef {{ text: string; bold?: true; italic?: true; code?: true; strike?: true }} StickyRun
 * @typedef {{ type: 'heading' | 'paragraph' | 'bullet' | 'ordered' | 'task'; runs: StickyRun[]; level?: number; depth?: number; checked?: boolean; taskIndex?: number }} StickyBlock
 * @typedef {{ title: string; blocks: StickyBlock[]; truncated: boolean }} StickyDisplayModel
 */

/**
 * @param {unknown} raw
 * @param {{ left: number }} budget characters still allowed in the model
 * @returns {StickyRun[]}
 */
function sanitizeRuns(raw, budget) {
  /** @type {unknown[]} */
  let list = [];
  if (Array.isArray(raw)) list = raw.slice(0, MAX_RUNS_PER_BLOCK);
  /** @type {StickyRun[]} */
  const runs = [];
  for (const item of list) {
    if (budget.left <= 0) break;
    if (!item || typeof item !== 'object') continue;
    const r = /** @type {Record<string, unknown>} */ (item);
    if (typeof r.text !== 'string' || r.text.length === 0) continue;
    const text = r.text.slice(0, budget.left);
    budget.left -= text.length;
    /** @type {StickyRun} */
    const run = { text };
    if (r.bold === true) run.bold = true;
    if (r.italic === true) run.italic = true;
    if (r.code === true) run.code = true;
    if (r.strike === true) run.strike = true;
    runs.push(run);
  }
  return runs;
}

/** @param {unknown} v @param {number} min @param {number} max */
function intInRange(v, min, max) {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

/**
 * Rebuilds a display model from what the renderer sent, keeping only known fields. A block's text may come
 * as `runs` (preferred) or as a plain `text` string.
 * @param {unknown} raw
 * @returns {StickyDisplayModel | null} null when it is not a model at all
 */
function sanitizeDisplayModel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const m = /** @type {Record<string, unknown>} */ (raw);
  if (!Array.isArray(m.blocks)) return null;
  const title = typeof m.title === 'string' ? m.title.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, MAX_TITLE_LENGTH) : '';
  const budget = { left: MAX_MODEL_TEXT };
  let truncated = m.truncated === true || m.blocks.length > MAX_BLOCKS;
  /** @type {StickyBlock[]} */
  const blocks = [];
  for (const item of m.blocks.slice(0, MAX_BLOCKS)) {
    if (budget.left <= 0) {
      truncated = true;
      break;
    }
    if (!item || typeof item !== 'object') continue;
    const b = /** @type {Record<string, unknown>} */ (item);
    if (typeof b.type !== 'string' || !BLOCK_TYPES.includes(b.type)) continue;
    const type = /** @type {StickyBlock['type']} */ (b.type);
    const source = Array.isArray(b.runs) ? b.runs : typeof b.text === 'string' ? [{ text: b.text }] : [];
    /** @type {StickyBlock} */
    const block = { type, runs: sanitizeRuns(source, budget) };
    if (type === 'heading' && intInRange(b.level, 1, 6)) block.level = /** @type {number} */ (b.level);
    if ((type === 'bullet' || type === 'ordered' || type === 'task') && intInRange(b.depth, 0, 8)) {
      block.depth = /** @type {number} */ (b.depth);
    }
    if (type === 'task') {
      // A task the page can tick needs its index; without one it is drawn read-only.
      block.checked = b.checked === true;
      if (intInRange(b.taskIndex, 0, MAX_TASK_INDEX)) block.taskIndex = /** @type {number} */ (b.taskIndex);
    }
    blocks.push(block);
  }
  return { title, blocks, truncated };
}

/**
 * `stickies:content` from the main window's renderer.
 * @param {unknown} payload
 * @returns {{ noteId: string; model: StickyDisplayModel; revision: string | number } | null}
 */
function validateContentPush(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const p = /** @type {Record<string, unknown>} */ (payload);
  if (!isValidNoteId(p.noteId)) return null;
  const revision = sanitizeRevision(p.revision);
  if (revision === null) return null;
  const model = sanitizeDisplayModel(p.model);
  if (!model) return null;
  return { noteId: p.noteId, model, revision };
}

/**
 * A tick from a sticky window: `{ noteId, taskIndex, checked, baseRevision }`.
 * @param {unknown} payload
 * @returns {{ noteId: string; taskIndex: number; checked: boolean; baseRevision: string | number } | null}
 */
function validateToggleRequest(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const p = /** @type {Record<string, unknown>} */ (payload);
  if (!isValidNoteId(p.noteId)) return null;
  if (!intInRange(p.taskIndex, 0, MAX_TASK_INDEX)) return null;
  if (typeof p.checked !== 'boolean') return null;
  const baseRevision = sanitizeRevision(p.baseRevision);
  if (baseRevision === null) return null;
  return { noteId: p.noteId, taskIndex: /** @type {number} */ (p.taskIndex), checked: p.checked, baseRevision };
}

/**
 * `stickies:toggle-result` from the main window's renderer.
 * @param {unknown} result
 * @returns {{ requestId: string; ok: boolean; error?: string } | null}
 */
function validateToggleResult(result) {
  if (!result || typeof result !== 'object') return null;
  const r = /** @type {Record<string, unknown>} */ (result);
  if (typeof r.requestId !== 'string' || !r.requestId || r.requestId.length > MAX_REQUEST_ID_LENGTH) return null;
  if (typeof r.ok !== 'boolean') return null;
  if (r.ok) return { requestId: r.requestId, ok: true };
  const error = typeof r.error === 'string' && TOGGLE_ERRORS.includes(r.error) ? r.error : 'failed';
  return { requestId: r.requestId, ok: false, error };
}

/**
 * `{ noteId }` payloads (pin, unpin, deleted). A bare string id is accepted too.
 * @param {unknown} payload
 * @returns {string | null}
 */
function readNoteIdPayload(payload) {
  if (isValidNoteId(payload)) return payload;
  if (payload && typeof payload === 'object' && isValidNoteId(/** @type {Record<string, unknown>} */ (payload).noteId)) {
    return /** @type {string} */ (/** @type {Record<string, unknown>} */ (payload).noteId);
  }
  return null;
}

module.exports = {
  STICKY_COLORS,
  DEFAULT_STICKY_COLOR,
  MAX_STICKIES,
  MIN_STICKY_WIDTH,
  MIN_STICKY_HEIGHT,
  NOTE_ID_MAX_LENGTH,
  MAX_MODEL_TEXT,
  TOGGLE_ERRORS,
  isValidNoteId,
  isStickyColor,
  sanitizeRevision,
  sanitizeDisplayModel,
  validateContentPush,
  validateToggleRequest,
  validateToggleResult,
  readNoteIdPayload,
};
