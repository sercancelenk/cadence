'use strict';

/**
 * The last save before Cadence quits.
 *
 * Main asks the main window's page to write everything (`app:request-flush`) and quits when it answers. It never
 * decides on its own that waiting is over: a page that answers late, or that says its last write failed, may hold the
 * only copy of an edit, so then the user is asked.
 *
 * A page that never said it answers (`app:flush-ready`: it is still loading, its window crashed) has nothing on screen
 * that could be edited, so it is not waited for.
 *
 * Two things can still be in the way once the page is done: a backup import, which brings in images after the notes
 * and is waited for, and text typed meanwhile in the quick capture window or an open file, which ask for themselves.
 */

const { t } = require('./i18n/index.cjs');

/** How long the page may take before the user is asked. */
const SAVE_WAIT_MS = 8000;
/** After "Quit anyway", how long a window that does not close by itself may stay. */
const CLOSE_WAIT_MS = 3000;
/** An import usually takes longer than a moment, so the user is told at once, and again only after a while. */
const IMPORT_TELL_MS = 1000;
const IMPORT_AGAIN_MS = 60_000;

/** A function, not a table: the texts are read in the language of the moment. */
const questions = () => ({
  slow: {
    message: t('Cadence is still saving your last changes'),
    detail: t('Cadence quits by itself as soon as they are saved. If you quit now, your last changes may be lost, also those in an open file.'),
    stay: t('Keep waiting'),
  },
  import: {
    message: t('Cadence is importing a backup'),
    detail: t(
      'Cadence quits by itself when the import is done. If you quit now, some images, files or older versions are missing until you finish the import; Cadence offers that the next time you open it.',
    ),
    stay: t('Keep waiting'),
  },
  failed: {
    message: t('Your last changes could not be saved'),
    detail: t('They are still in the Cadence window. Go back to try again or to copy them. If you quit now, they are lost.'),
    stay: t('Go back to Cadence'),
  },
});

/**
 * @typedef {{ saved: boolean }} Answer
 * @param {{
 *   getWindow: () => import('electron').BrowserWindow | null;
 *   showWindow: () => void;
 *   ask: (options: import('electron').MessageBoxOptions) => Promise<{ response: number }>; // brings the window up first
 *   finish: () => void;
 *   stay: () => void;
 *   isFinishing: () => boolean;
 *   importing: () => boolean;
 *   holdOthers: (forced: boolean) => boolean;
 * }} deps finish: goes on with the quit. stay: the quit is off and Cadence keeps running.
 *   holdOthers: another window has unsaved text and asks about it; it starts the quit again itself. `forced`: the user
 *   chose to quit without the main window's answer.
 */
function createQuitSave(deps) {
  let ready = false;
  /** `again`: the page is done, the import is not; the page is asked once more after it. */
  /** @type {{ timer: ReturnType<typeof setTimeout> | null; question: AbortController | null; answer: Answer | null; again: boolean } | null} */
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

  function finish(forced = false) {
    end();
    if (!deps.holdOthers(forced)) deps.finish();
  }

  /** Nothing is left to save in the page. */
  function pageDone() {
    if (!deps.importing()) {
      finish();
      return;
    }
    wait ??= { timer: null, question: null, answer: null, again: false };
    wait.again = true;
    if (!wait.timer && !wait.question) startTimer();
  }

  function askPage() {
    const win = liveWindow();
    if (!win || !ready || win.webContents.isDestroyed() || win.webContents.isCrashed()) {
      pageDone();
      return;
    }
    wait ??= { timer: null, question: null, answer: null, again: false };
    if (!wait.timer && !wait.question) startTimer();
    win.webContents.send('app:request-flush');
  }

  function startTimer(repeated = false) {
    const ms = !deps.importing() ? SAVE_WAIT_MS : repeated ? IMPORT_AGAIN_MS : IMPORT_TELL_MS;
    wait.timer = setTimeout(() => {
      if (wait) wait.timer = null;
      void question(deps.importing() ? 'import' : 'slow');
    }, ms);
  }

  /** @param {'slow' | 'import' | 'failed'} kind */
  async function question(kind) {
    const current = wait;
    if (!current || current.question) return;
    const { message, detail, stay } = questions()[kind];
    const open = new AbortController();
    current.question = open;
    let response = 0;
    try {
      const options = { type: 'warning', message, detail, buttons: [stay, t('Quit anyway')], defaultId: 0, cancelId: 0, signal: open.signal };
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
      // Only a page that does not answer cannot be asked about its open files.
      finish(kind === 'slow');
      closeIfStuck();
    } else if (kind !== 'failed') startTimer(true);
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
      pageDone();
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
      if (!value && wait) pageDone();
    },

    /** The last import is done. What it brought in is in the page only now, so the page is asked again. */
    importEnded() {
      if (!wait?.again) return;
      wait.again = false;
      if (wait.timer) clearTimeout(wait.timer);
      wait.timer = null;
      askPage();
    },

    /** Quit was chosen. Again while waiting: the wait goes on as it was, neither restarted nor cut short. */
    request() {
      if (wait) {
        if (wait.question) deps.showWindow();
        return;
      }
      askPage();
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
