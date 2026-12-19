'use strict';

/**
 * Hands quick capture text to the main window's renderer, the only writer of workspace data, and waits for
 * its answer. Requests wait in memory until the renderer says it is listening, and each one is sent at most
 * once (a resend could create the note twice).
 *
 * Two kinds of failure, so the quick capture window can tell the user the truth:
 * - never sent (renderer not ready in time, could not be handed over, account changed before sending):
 *   nothing was created, the error says so;
 * - sent but no answer (timeout after sending, the main renderer reloaded or closed, the app locked):
 *   'unconfirmed', because the renderer may have created it. The window keeps the text and the same
 *   `captureId` for a retry; the renderer answers a repeated `captureId` without creating it again.
 *
 * Each request is bound to the account that was signed in at submit. If another account is signed in when
 * it would be sent, or when its answer comes back, it is refused with 'account-changed'.
 *
 * No Electron import: the caller supplies `send`, so this is unit tested with fake timers.
 */

/**
 * @typedef {{ requestId: string; captureId: string; mode: 'note' | 'task'; text: string }} CapturePayload
 * @typedef {{ ok: true } | { ok: false; error: string }} CaptureOutcome
 */

/**
 * @param {{
 *   send: (payload: CapturePayload) => boolean;
 *   newId: () => string;
 *   currentAccount?: () => string | null;
 *   timeoutMs?: number;
 *   readyTimeoutMs?: number;
 * }} deps
 *   send returns false when the message could not be handed to the renderer.
 *   timeoutMs: how long to wait for the answer once sent. readyTimeoutMs: how long a request may wait for
 *   the renderer to start listening (a hidden window loading, an unlock) before it is refused unsent.
 */
function createCaptureRelay(deps) {
  const timeoutMs = deps.timeoutMs ?? 10_000;
  const readyTimeoutMs = deps.readyTimeoutMs ?? 30_000;
  const currentAccount = deps.currentAccount ?? (() => null);
  let ready = false;
  /** @type {Map<string, { payload: CapturePayload; accountId: string | null; sent: boolean; resolve: (o: CaptureOutcome) => void; timer: ReturnType<typeof setTimeout> }>} */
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
    if (currentAccount() !== entry.accountId) {
      settle(entry.payload.requestId, { ok: false, error: 'account-changed' });
      return;
    }
    entry.sent = true;
    // The answer clock starts now, not at submit: the time spent waiting for the renderer is not its fault.
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => settle(entry.payload.requestId, { ok: false, error: 'unconfirmed' }), timeoutMs);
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
   * @param {string} captureId the quick capture window's id for this text, the same on every retry of it
   * @returns {Promise<CaptureOutcome>}
   */
  function submit(mode, text, captureId) {
    const requestId = deps.newId();
    const accountId = currentAccount();
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(requestId, { ok: false, error: 'unavailable' }), readyTimeoutMs);
      const entry = { payload: { requestId, captureId, mode, text }, accountId, sent: false, resolve, timer };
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
    const entry = pending.get(result.requestId);
    if (!entry || !entry.sent) return false;
    if (currentAccount() !== entry.accountId) {
      // Already sent: the old account may have created it, so the text is not "still unsaved".
      return settle(result.requestId, { ok: false, error: 'unconfirmed' });
    }
    return settle(result.requestId, result.ok ? { ok: true } : { ok: false, error: result.error || 'failed' });
  }

  /**
   * The main renderer reloaded or navigated: requests it already received will never be answered, and it may
   * have created them. Unsent requests keep waiting for the new document to listen.
   */
  function failSent() {
    for (const entry of [...pending.values()]) {
      if (entry.sent) settle(entry.payload.requestId, { ok: false, error: 'unconfirmed' });
    }
  }

  /**
   * Settles every pending request (lock, sign-out, main window closed). A request already sent becomes
   * 'unconfirmed' whatever the reason, since the renderer may have created it.
   * @param {string} error
   */
  function failAll(error) {
    for (const entry of [...pending.values()]) {
      settle(entry.payload.requestId, { ok: false, error: entry.sent ? 'unconfirmed' : error });
    }
  }

  return {
    submit,
    setReady,
    handleResult,
    failSent,
    failAll,
    isReady: () => ready,
    pendingCount: () => pending.size,
  };
}

module.exports = { createCaptureRelay };
