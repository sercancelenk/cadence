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
  const modeButtons = Array.from(document.querySelectorAll('.capture__mode'));

  const ERRORS = {
    locked: 'Cadence is locked. Open Cadence and unlock it first.',
    empty: 'Write something first.',
    'too-long': 'This is too long for a quick capture.',
    timeout: 'Cadence did not answer in time. Your text is still here.',
    unavailable: 'Cadence is not ready yet. Your text is still here.',
  };

  const isMac = api && api.platform === 'darwin';
  hintEl.textContent = isMac ? '⌘↩ to save · Esc to close' : 'Ctrl+Enter to save · Esc to close';

  const initial = new URLSearchParams(window.location.search).get('mode');
  let mode = initial === 'task' ? 'task' : 'note';
  let busy = false;

  function setMode(next) {
    mode = next;
    for (const button of modeButtons) {
      button.setAttribute('aria-checked', String(button.dataset.mode === mode));
    }
    textarea.placeholder = mode === 'task' ? 'Write a task…' : 'Write a note…';
  }

  function showError(code) {
    errorEl.textContent = ERRORS[code] || 'Could not save. Your text is still here.';
    errorEl.hidden = false;
  }

  async function submit() {
    if (busy || !api) return;
    const text = textarea.value;
    if (!text.trim()) {
      showError('empty');
      return;
    }
    busy = true;
    saveButton.disabled = true;
    errorEl.hidden = true;
    try {
      const result = await api.submit({ mode, text });
      // On success the main process closes this window.
      if (!result || result.ok !== true) showError(result && result.error);
    } catch {
      showError('unavailable');
    } finally {
      busy = false;
      saveButton.disabled = false;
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
  cancelButton.addEventListener('click', () => api && api.close());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (api) api.close();
      return;
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    }
  });

  setMode(mode);
  textarea.focus();
})();
