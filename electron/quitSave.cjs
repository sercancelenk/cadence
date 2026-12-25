'use strict';

/**
 * The last save before Cadence quits.
 *
 * Main asks the main window's page to write everything (`app:request-flush`) and quits when it answers. It never
 * decides on its own that waiting is over: a page that answers late, or that says its last write failed, may hold the
 * only copy of an edit, so then the user is asked.
 *
 * A page that never said it answers (`app:flush-ready`: it is still loading, its window crashed) has nothing on screen
 * that could be edited, so nothing is waited for.
 */

/** How long the page may take before the user is asked. */
const SAVE_WAIT_MS = 8000;
/** After "Quit anyway", how long a window that does not close by itself may stay. */
const CLOSE_WAIT_MS = 3000;

const QUESTIONS = {
  slow: {
    message: 'Cadence is still saving your last changes',
    detail: 'Cadence quits by itself as soon as they are saved. If you quit now, your last changes may be lost.',
    stay: 'Keep waiting',
  },
  failed: {
    message: 'Your last changes could not be saved',
    detail: 'They are still in the Cadence window. Go back to try again or to copy them. If you quit now, they are lost.',
    stay: 'Go back to Cadence',
  },
};

/**
 * @typedef {{ saved: boolean }} Answer
 * @param {{
 *   getWindow: () => import('electron').BrowserWindow | null;
 *   showWindow: () => void;
 *   ask: (options: import('electron').MessageBoxOptions) => Promise<{ response: number }>; // brings the window up first
 *   finish: () => void;
 *   stay: () => void;
 *   isFinishing: () => boolean;
 * }} deps finish: goes on with the quit. stay: the quit is off and Cadence keeps running.
 */
function createQuitSave(deps) {
  let ready = false;
  /** @type {{ timer: ReturnType<typeof setTimeout> | null; question: AbortController | null; answer: Answer | null } | null} */
  let wait = null;

  const liveWindow = () => {
    const win = deps.getWindow();
    return win && !win.isDestroyed() ? win : null;
  };

  function end() {
    const ended = wait;
    wait = null;
    if (ended?.timer) clearTimeout(ended.timer);
    ended?.question?.abort();
  }

  function finish() {
    end();
    deps.finish();
  }

  function startTimer() {
    wait.timer = setTimeout(() => void question('slow'), SAVE_WAIT_MS);
  }

  /** @param {'slow' | 'failed'} kind */
  async function question(kind) {
    const current = wait;
    if (!current || current.question) return;
    const { message, detail, stay } = QUESTIONS[kind];
    const open = new AbortController();
    current.question = open;
    let response = 0;
    try {
      const options = { type: 'warning', message, detail, buttons: [stay, 'Quit anyway'], defaultId: 0, cancelId: 0, signal: open.signal };
      response = (await deps.ask(options)).response;
    } catch (err) {
      console.warn('[cadence] the question before quitting could not be shown', err);
    }
    if (wait !== current) return;
    current.question = null;
    // The page answered while the question was open; that answer counts.
    if (current.answer) {
      const answer = current.answer;
      current.answer = null;
      settle(answer);
      return;
    }
    if (response === 1) {
      finish();
      closeIfStuck();
    } else if (kind === 'slow') startTimer();
    else {
      end();
      deps.stay();
    }
  }

  /** A page that hangs never confirms the close; the user already chose to quit without it. */
  function closeIfStuck() {
    setTimeout(() => {
      if (deps.isFinishing()) liveWindow()?.destroy();
    }, CLOSE_WAIT_MS);
  }

  /** @param {Answer} answer */
  function settle(answer) {
    if (answer.saved) {
      finish();
      return;
    }
    if (wait.timer) clearTimeout(wait.timer);
    wait.timer = null;
    void question('failed');
  }

  return {
    isWaiting: () => wait !== null,

    /** @param {boolean} value the page answers `app:request-flush` from now on, or stopped doing so */
    setReady(value) {
      ready = value;
      // Reloaded or gone while main waited: nobody is left to answer.
      if (!value && wait) finish();
    },

    /** Quit was chosen. Again while waiting: the wait goes on as it was, neither restarted nor cut short. */
    request() {
      if (wait) {
        if (wait.question) deps.showWindow();
        return;
      }
      const win = liveWindow();
      if (!win || !ready || win.webContents.isDestroyed() || win.webContents.isCrashed()) {
        finish();
        return;
      }
      wait = { timer: null, question: null, answer: null };
      startTimer();
      win.webContents.send('app:request-flush');
    },

    /** @param {unknown} raw the page's answer; counts only while main waits for one */
    answered(raw) {
      if (!wait) return;
      const answer = { saved: !(raw && typeof raw === 'object' && raw.saved === false) };
      if (wait.question) {
        wait.answer = answer;
        wait.question.abort();
        return;
      }
      settle(answer);
    },

    /** The quit was cancelled elsewhere. */
    cancel: end,
  };
}

module.exports = { createQuitSave, SAVE_WAIT_MS, CLOSE_WAIT_MS };
