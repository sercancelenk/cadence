'use strict';

/**
 * Checks for the quick capture window's payload and the main renderer's answer. Pure.
 *
 * Text is never cut: a payload over the limit is refused, so the window keeps the user's text.
 */

const QUICK_CAPTURE_MODES = Object.freeze(['note', 'task']);
const MAX_QUICK_CAPTURE_TEXT = 20000;
const MAX_REQUEST_ID_LENGTH = 100;
const MAX_ERROR_LENGTH = 200;

/**
 * @param {unknown} input
 * @returns {{ ok: true; mode: 'note' | 'task'; text: string } | { ok: false; error: 'invalid' | 'empty' | 'too-long' }}
 */
function validateQuickCaptureInput(input) {
  if (!input || typeof input !== 'object') return { ok: false, error: 'invalid' };
  const { mode, text } = /** @type {Record<string, unknown>} */ (input);
  if (typeof mode !== 'string' || !QUICK_CAPTURE_MODES.includes(mode)) return { ok: false, error: 'invalid' };
  if (typeof text !== 'string') return { ok: false, error: 'invalid' };
  if (text.length > MAX_QUICK_CAPTURE_TEXT) return { ok: false, error: 'too-long' };
  if (!text.trim()) return { ok: false, error: 'empty' };
  return { ok: true, mode: /** @type {'note' | 'task'} */ (mode), text };
}

/**
 * The main renderer's `quick-capture:result`.
 * @param {unknown} input
 * @returns {{ requestId: string; ok: boolean; error?: string } | null}
 */
function validateQuickCaptureResult(input) {
  if (!input || typeof input !== 'object') return null;
  const { requestId, ok, error } = /** @type {Record<string, unknown>} */ (input);
  if (typeof requestId !== 'string' || !requestId || requestId.length > MAX_REQUEST_ID_LENGTH) return null;
  if (typeof ok !== 'boolean') return null;
  if (ok) return { requestId, ok: true };
  const message = typeof error === 'string' && error ? error.slice(0, MAX_ERROR_LENGTH) : 'failed';
  return { requestId, ok: false, error: message };
}

module.exports = {
  QUICK_CAPTURE_MODES,
  MAX_QUICK_CAPTURE_TEXT,
  validateQuickCaptureInput,
  validateQuickCaptureResult,
};
