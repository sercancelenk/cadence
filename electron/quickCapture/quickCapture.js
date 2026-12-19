'use strict';

// Quick capture window script. Runs with contextIsolation + sandbox; its only bridge is
// window.cadenceQuickCapture (electron/quickCapture/preload.cjs). On any failure the text stays in the box.
(function main() {
  const api = window.cadenceQuickCapture;
  const form = document.getElementById('capture');
  const textarea = document.getElementById('text');
  const errorEl = document.getElementById('error');
  const hintEl = document.getElementById('hint');
  const saveButton = document.getElementById('save');
  const cancelButton = document.getElementById('cancel');
  const discardEl = document.getElementById('discard');
  const noticeEl = document.getElementById('notice');
  const discardYes = document.getElementById('discard-yes');
  const discardKeep = document.getElementById('discard-keep');
  const modeButtons = Array.from(document.querySelectorAll('.capture__mode'));

  const ERRORS = {
    locked: 'Cadence is locked. Open Cadence and unlock it first.',
    empty: 'Write something first.',
    'too-long': 'This is too long for a quick capture.',
    unavailable: 'Cadence is not ready yet. Your text is still here.',
    unconfirmed: 'It may already be saved. Check Notes/To-dos before saving again.',
    'account-changed': 'Cadence switched accounts before this was saved. Your text is still here.',
  };

  const isMac = api && api.platform === 'darwin';
  hintEl.textContent = isMac ? '⌘↩ to save · Esc to close' : 'Ctrl+Enter to save · Esc to close';

  const initial = new URLSearchParams(window.location.search).get('mode');
  let mode = initial === 'task' ? 'task' : 'note';
  let busy = false;
  let notesEncrypted = false;
  /**
   * One id per text: a retry of the same text and mode reuses it, so main and the main window can tell a
   * retry from a new capture and never create it twice. Any change to the text or mode gets a new id.
   * @type {{ captureId: string; mode: string; text: string } | null}
   */
  let lastSubmitted = null;

  function newCaptureId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function captureIdFor(currentMode, text) {
    if (lastSubmitted && lastSubmitted.mode === currentMode && lastSubmitted.text === text) {
      return lastSubmitted.captureId;
    }
    lastSubmitted = { captureId: newCaptureId(), mode: currentMode, text };
    return lastSubmitted.captureId;
  }

  function setMode(next) {
    mode = next;
    for (const button of modeButtons) {
      button.setAttribute('aria-checked', String(button.dataset.mode === mode));
    }
    textarea.placeholder = mode === 'task' ? 'Write a task…' : 'Write a note…';
    noticeEl.hidden = !(mode === 'note' && notesEncrypted);
  }

  function showError(code) {
    errorEl.textContent = ERRORS[code] || 'Could not save. Your text is still here.';
    errorEl.hidden = false;
  }

  function setBusy(next) {
    busy = next;
    saveButton.disabled = next;
    cancelButton.disabled = next;
    // Text typed while saving would be lost when the window closes on success.
    textarea.readOnly = next;
  }

  function isDiscardShown() {
    return !discardEl.hidden;
  }

  function hideDiscard() {
    discardEl.hidden = true;
    textarea.focus();
  }

  /** Esc, Cancel and the window frame's close all come here. */
  function requestClose() {
    if (!api || busy) return; // never close while a save is in flight
    if (!textarea.value.trim()) {
      api.close();
      return;
    }
    if (isDiscardShown()) return;
    discardEl.hidden = false;
    discardKeep.focus();
  }

  async function submit() {
    if (busy || !api) return;
    const text = textarea.value;
    if (!text.trim()) {
      showError('empty');
      return;
    }
    if (isDiscardShown()) discardEl.hidden = true;
    const captureId = captureIdFor(mode, text);
    setBusy(true);
    errorEl.hidden = true;
    try {
      const result = await api.submit({ mode, text, captureId });
      // On success the main process closes this window.
      if (!result || result.ok !== true) showError(result && result.error);
    } catch {
      showError('unavailable');
    } finally {
      setBusy(false);
    }
  }

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      setMode(button.dataset.mode === 'task' ? 'task' : 'note');
      textarea.focus();
    });
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  cancelButton.addEventListener('click', requestClose);
  discardKeep.addEventListener('click', hideDiscard);
  discardYes.addEventListener('click', () => {
    if (api && !busy) api.close();
  });
  if (api && typeof api.onCloseRequested === 'function') api.onCloseRequested(requestClose);
  document.addEventListener('keydown', (event) => {
    // An input method (Japanese, Chinese, Korean…) uses Esc and Enter to edit its own composition.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (isDiscardShown()) hideDiscard();
      else requestClose();
      return;
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    }
  });

  setMode(mode);
  textarea.focus();
  if (api && typeof api.getHints === 'function') {
    api
      .getHints()
      .then((hints) => {
        notesEncrypted = !!(hints && hints.notesEncrypted === true);
        setMode(mode);
      })
      .catch(() => {
        /* no hint */
      });
  }
})();
