'use strict';

// Sticky note window script. Runs with contextIsolation + sandbox; its only bridge is window.cadenceSticky
// (electron/stickies/preload.cjs). Note content is drawn with DOM text nodes only, never as HTML.
(function main() {
  const api = window.cadenceSticky;
  /** Interface texts only (electron/i18n/pageText.js); note content never goes through it. */
  const ui = window.cadencePageText || ((source) => source);
  const body = document.body;
  const titleEl = document.getElementById('title');
  const contentEl = document.getElementById('content');
  const moreEl = document.getElementById('more');
  const errorEl = document.getElementById('error');
  const colorButton = document.getElementById('color');
  const paletteEl = document.getElementById('palette');
  const onTopButton = document.getElementById('on-top');
  const openButton = document.getElementById('open');
  const unpinButton = document.getElementById('unpin');

  const COLORS = ['yellow', 'pink', 'blue', 'green', 'purple', 'gray'];
  const ERRORS = {
    stale: 'This note changed. Showing the latest.',
    busy: 'This note is open for editing in Cadence.',
    locked: 'Cadence is locked.',
    unavailable: 'Cadence is not ready yet. Try again.',
    unconfirmed: 'Could not confirm the change. Showing the latest.',
    'account-changed': 'Cadence switched accounts.',
  };

  /** @type {{ noteId: string; revision: string | number | null; onTop: boolean } | null} */
  let current = null;
  let errorTimer = null;

  function showError(code) {
    errorEl.textContent = ui(ERRORS[code] || 'Could not save the change.');
    errorEl.hidden = false;
    if (errorTimer) clearTimeout(errorTimer);
    errorTimer = setTimeout(() => {
      errorEl.hidden = true;
    }, 4000);
  }

  function setColor(color) {
    const safe = COLORS.includes(color) ? color : 'yellow';
    for (const c of COLORS) body.classList.toggle(`sticky--${c}`, c === safe);
    for (const swatch of paletteEl.querySelectorAll('[data-color]')) {
      swatch.setAttribute('aria-checked', String(swatch.getAttribute('data-color') === safe));
    }
  }

  function closePalette() {
    paletteEl.hidden = true;
    colorButton.setAttribute('aria-expanded', 'false');
  }

  /** @param {HTMLElement} parent @param {unknown} runs */
  function appendRuns(parent, runs) {
    if (!Array.isArray(runs)) return;
    for (const run of runs) {
      if (!run || typeof run.text !== 'string') continue;
      let node = document.createTextNode(run.text);
      if (run.code === true) {
        const el = document.createElement('code');
        el.appendChild(node);
        node = el;
      }
      if (run.strike === true) {
        const el = document.createElement('s');
        el.appendChild(node);
        node = el;
      }
      if (run.italic === true) {
        const el = document.createElement('em');
        el.appendChild(node);
        node = el;
      }
      if (run.bold === true) {
        const el = document.createElement('strong');
        el.appendChild(node);
        node = el;
      }
      parent.appendChild(node);
    }
  }

  function depthClass(block) {
    const depth = Number.isInteger(block.depth) && block.depth > 0 ? Math.min(block.depth, 8) : 0;
    return `sticky__block--depth-${depth}`;
  }

  /** @param {any} block @param {number} orderedNumber */
  function renderBlock(block, orderedNumber) {
    if (block.type === 'heading') {
      const el = document.createElement('p');
      const level = Number.isInteger(block.level) ? Math.min(Math.max(block.level, 1), 6) : 2;
      el.className = `sticky__block sticky__heading sticky__heading--${level}`;
      el.setAttribute('role', 'heading');
      el.setAttribute('aria-level', String(level));
      appendRuns(el, block.runs);
      return el;
    }
    if (block.type === 'bullet' || block.type === 'ordered') {
      const el = document.createElement('p');
      el.className = `sticky__block sticky__item ${depthClass(block)}`;
      const marker = document.createElement('span');
      marker.className = 'sticky__marker';
      marker.setAttribute('aria-hidden', 'true');
      marker.textContent = block.type === 'ordered' ? `${orderedNumber}.` : '•';
      el.appendChild(marker);
      const text = document.createElement('span');
      appendRuns(text, block.runs);
      el.appendChild(text);
      return el;
    }
    if (block.type === 'task') {
      const el = document.createElement('label');
      el.className = `sticky__block sticky__task ${depthClass(block)}`;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = block.checked === true;
      const tickable = Number.isInteger(block.taskIndex);
      box.disabled = !tickable;
      if (tickable) box.dataset.taskIndex = String(block.taskIndex);
      el.appendChild(box);
      const text = document.createElement('span');
      text.className = 'sticky__task-text';
      appendRuns(text, block.runs);
      el.appendChild(text);
      if (box.checked) el.classList.add('sticky__task--done');
      return el;
    }
    const el = document.createElement('p');
    el.className = 'sticky__block sticky__paragraph';
    appendRuns(el, block.runs);
    return el;
  }

  function clear() {
    current = null;
    titleEl.textContent = '';
    contentEl.replaceChildren();
    moreEl.hidden = true;
    errorEl.hidden = true;
    closePalette();
  }

  /** @param {any} payload */
  function render(payload) {
    if (!payload || typeof payload !== 'object' || typeof payload.noteId !== 'string') {
      clear();
      return;
    }
    setColor(payload.color);
    const onTop = payload.onTop === true;
    onTopButton.setAttribute('aria-pressed', String(onTop));
    if (!payload.model || !Array.isArray(payload.model.blocks)) {
      // Placement only (no content yet, or locked): nothing of the note is shown.
      current = { noteId: payload.noteId, revision: null, onTop };
      titleEl.textContent = '';
      contentEl.replaceChildren();
      moreEl.hidden = true;
      return;
    }
    current = { noteId: payload.noteId, revision: payload.revision ?? null, onTop };
    const model = payload.model;
    titleEl.textContent = typeof model.title === 'string' && model.title ? model.title : ui('Untitled note');
    const nodes = [];
    let ordered = 0;
    let lastOrderedDepth = -1;
    for (const block of model.blocks) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'ordered') {
        const depth = Number.isInteger(block.depth) ? block.depth : 0;
        ordered = depth === lastOrderedDepth ? ordered + 1 : 1;
        lastOrderedDepth = depth;
      } else {
        lastOrderedDepth = -1;
      }
      nodes.push(renderBlock(block, ordered));
    }
    contentEl.replaceChildren(...nodes);
    moreEl.hidden = model.truncated !== true;
  }

  contentEl.addEventListener('change', async (event) => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox' || !current || current.revision === null) return;
    const taskIndex = Number(box.dataset.taskIndex);
    if (!Number.isInteger(taskIndex)) return;
    const checked = box.checked;
    box.disabled = true;
    let outcome;
    try {
      outcome = await api.toggleTask({ noteId: current.noteId, taskIndex, checked, baseRevision: current.revision });
    } catch {
      outcome = { ok: false, error: 'unavailable' };
    }
    // On success the fresh content replaces this box; on failure put it back as it was.
    if (!outcome || outcome.ok !== true) {
      if (box.isConnected) {
        box.checked = !checked;
        box.disabled = false;
      }
      showError(outcome && outcome.error);
    } else if (box.isConnected) {
      box.disabled = false;
      box.closest('.sticky__task')?.classList.toggle('sticky__task--done', checked);
    }
  });

  contentEl.addEventListener('dblclick', (event) => {
    if (event.target instanceof HTMLInputElement) return;
    if (current) api.openInCadence();
  });
  openButton.addEventListener('click', () => {
    if (current) api.openInCadence();
  });
  unpinButton.addEventListener('click', () => api.unpin());
  onTopButton.addEventListener('click', () => {
    if (!current) return;
    api.setOnTop(!current.onTop);
  });
  colorButton.addEventListener('click', () => {
    const open = paletteEl.hidden;
    paletteEl.hidden = !open;
    colorButton.setAttribute('aria-expanded', String(open));
  });
  paletteEl.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-color]') : null;
    if (!target) return;
    api.setColor(target.getAttribute('data-color'));
    closePalette();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closePalette();
  });

  if (api && typeof api.onContent === 'function') api.onContent(render);
})();
