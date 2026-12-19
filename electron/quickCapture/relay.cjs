'use strict';

/**
 * Hands quick capture text to the main window's renderer, the only writer of workspace data, and waits for
 * its answer. Requests wait in memory until the renderer says it is listening, and each one is sent at most
 * once (a resend could create the note twice). No answer within the timeout counts as a failure, so the
 * quick capture window keeps the text.
 *
 * No Electron import: the caller supplies `send`, so this is unit tested with fake timers.
 */

/**
 * @typedef {{ requestId: string; mode: 'note' | 'task'; text: string }} CapturePayload
 * @typedef {{ ok: true } | { ok: false; error: string }} CaptureOutcome
 */

/**
 * @param {{ send: (payload: CapturePayload) => boolean; newId: () => string; timeoutMs?: number }} deps
 *   send returns false when the message could not be handed to the renderer.
 */
function createCaptureRelay(deps) {
  const timeoutMs = deps.timeoutMs ?? 10_000;
  let ready = false;
  /** @type {Map<string, { payload: CapturePayload; sent: boolean; resolve: (o: CaptureOutcome) => void; timer: ReturnType<typeof setTimeout> }>} */
  const pending = new Map();

  function settle(requestId, outcome) {
    const entry = pending.get(requestId);
    if (!entry) return false;
    pending.delete(requestId);
    clearTimeout(entry.timer);
    entry.resolve(outcome);
    return true;
  }

  function trySend(entry) {
    if (!ready || entry.sent) return;
    entry.sent = true;
    let delivered = false;
    try {
      delivered = deps.send(entry.payload) === true;
    } catch {
      delivered = false;
    }
    if (!delivered) settle(entry.payload.requestId, { ok: false, error: 'unavailable' });
  }

  /**
   * @param {'note' | 'task'} mode
   * @param {string} text
   * @returns {Promise<CaptureOutcome>}
   */
  function submit(mode, text) {
    const requestId = deps.newId();
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(requestId, { ok: false, error: 'timeout' }), timeoutMs);
      const entry = { payload: { requestId, mode, text }, sent: false, resolve, timer };
      pending.set(requestId, entry);
      trySend(entry);
    });
  }

  /** The renderer started or stopped listening for `quick-capture:create`. */
  function setReady(flag) {
    ready = flag === true;
    if (!ready) return;
    for (const entry of [...pending.values()]) trySend(entry);
  }

  /** @param {{ requestId: string; ok: boolean; error?: string }} result @returns {boolean} whether it matched a request */
  function handleResult(result) {
    return settle(result.requestId, result.ok ? { ok: true } : { ok: false, error: result.error || 'failed' });
  }

  /** @param {string} error */
  function failAll(error) {
    for (const requestId of [...pending.keys()]) settle(requestId, { ok: false, error });
  }

  return { submit, setReady, handleResult, failAll, isReady: () => ready, pendingCount: () => pending.size };
}

module.exports = { createCaptureRelay };
