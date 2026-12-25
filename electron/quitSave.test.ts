import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createQuitSave, SAVE_WAIT_MS, CLOSE_WAIT_MS } = require('./quitSave.cjs');
const { loadMain } = require('./testing/mainHarness.cjs');

type Question = { message: string; buttons: string[]; defaultId: number; cancelId: number; signal: AbortSignal; answer: (n: number) => void };

function setup() {
  const sent: string[] = [];
  const questions: Question[] = [];
  let crashed = false;
  let gone = false;
  let finishing = false;
  const state = { importing: false, others: false };
  const win = {
    isDestroyed: () => gone,
    destroy: vi.fn(() => (gone = true)),
    webContents: { isDestroyed: () => gone, isCrashed: () => crashed, send: (channel: string) => sent.push(channel) },
  };
  const deps = {
    getWindow: () => win,
    showWindow: vi.fn(),
    // Electron answers an aborted question with its cancel button.
    ask: vi.fn((o: Omit<Question, 'answer'>) =>
      new Promise<{ response: number }>((resolve) => {
        o.signal.addEventListener('abort', () => resolve({ response: o.cancelId }));
        questions.push({ ...o, answer: (response) => resolve({ response }) });
      })),
    finish: vi.fn(() => (finishing = true)),
    stay: vi.fn(),
    isFinishing: () => finishing,
    importing: () => state.importing,
    holdOthers: vi.fn((_forced: boolean) => state.others),
  };
  const quit = createQuitSave(deps);
  quit.setReady(true);
  return { quit, deps, sent, questions, win, state, crash: () => (crashed = true), cancelled: () => (finishing = false) };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('the last save before a quit', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('quits as soon as the page says everything is saved', async () => {
    const { quit, deps, sent, questions } = setup();
    quit.request();
    expect(sent).toEqual(['app:request-flush']);
    expect(deps.finish).not.toHaveBeenCalled();
    quit.answered({ saved: true });
    expect(deps.finish).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS * 3);
    expect(questions).toHaveLength(0);
    expect(deps.finish).toHaveBeenCalledTimes(1);
  });

  it('waits for nothing when no page listens (loading, crashed) and when the page goes away', async () => {
    const loading = setup();
    loading.quit.setReady(false);
    loading.quit.request();
    expect(loading.deps.finish).toHaveBeenCalledTimes(1);

    const crashed = setup();
    crashed.crash();
    crashed.quit.request();
    expect(crashed.deps.finish).toHaveBeenCalledTimes(1);

    const reloaded = setup();
    reloaded.quit.request();
    reloaded.quit.setReady(false);
    expect(reloaded.deps.finish).toHaveBeenCalledTimes(1);
  });

  it('a second Quit neither restarts the wait nor ends it', async () => {
    const { quit, deps, sent, questions } = setup();
    quit.request();
    await vi.advanceTimersByTimeAsync(6000);
    quit.request();
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS - 6000);
    expect(questions).toHaveLength(1);
    expect(deps.finish).not.toHaveBeenCalled();
    quit.request();
    expect(deps.showWindow).toHaveBeenCalledTimes(1);
    expect(questions).toHaveLength(1);
  });

  it('never quits by itself on a page that has not answered: it asks, and waiting is the safe answer', async () => {
    const { quit, deps, questions } = setup();
    quit.request();
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
    expect(questions[0]).toMatchObject({ buttons: ['Keep waiting', 'Quit anyway'], defaultId: 0, cancelId: 0 });
    questions[0].answer(0);
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS - 1);
    expect(questions).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(questions).toHaveLength(2);
    expect(deps.finish).not.toHaveBeenCalled();
    expect(deps.stay).not.toHaveBeenCalled();
  });

  it('an answer that comes while the question is open closes it and quits', async () => {
    const { quit, deps, questions } = setup();
    quit.request();
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
    quit.answered({ saved: true });
    await flush();
    expect(questions[0].signal.aborted).toBe(true);
    expect(deps.finish).toHaveBeenCalledTimes(1);
  });

  it('a failed last save asks, also when it arrives over the first question', async () => {
    for (const late of [false, true]) {
      const { quit, deps, questions } = setup();
      quit.request();
      if (late) await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
      quit.answered({ saved: false });
      await flush();
      const last = questions.at(-1)!;
      expect(last.message).toBe('Your last changes could not be saved');
      expect(last.buttons).toEqual(['Go back to Cadence', 'Quit anyway']);
      expect(deps.finish).not.toHaveBeenCalled();
      last.answer(0);
      await flush();
      expect(deps.stay).toHaveBeenCalledTimes(1);
      expect(quit.isWaiting()).toBe(false);
      // Back at work: a late answer means nothing, and the next Quit asks the page again.
      quit.answered({ saved: true });
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS * 2);
      expect(deps.finish).not.toHaveBeenCalled();
      quit.request();
      quit.answered({ saved: true });
      expect(deps.finish).toHaveBeenCalledTimes(1);
    }
  });

  it('"Quit anyway" quits, and closes a window that hangs', async () => {
    const { quit, deps, questions, win } = setup();
    quit.request();
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
    questions[0].answer(1);
    await flush();
    expect(deps.finish).toHaveBeenCalledTimes(1);
    expect(win.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_MS);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it('"Quit anyway" leaves the window alone when the page kept it open for a draft', async () => {
    const { quit, questions, win, cancelled } = setup();
    quit.request();
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
    questions[0].answer(1);
    await flush();
    cancelled();
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_MS);
    expect(win.destroy).not.toHaveBeenCalled();
  });

  describe('text typed in another window while the page was saving', () => {
    it('is asked about before Cadence quits; that window starts the quit again', async () => {
      const { quit, deps, sent, state } = setup();
      quit.request();
      state.others = true;
      quit.answered({ saved: true });
      expect(deps.holdOthers).toHaveBeenCalledWith(false);
      expect(deps.finish).not.toHaveBeenCalled();
      expect(quit.isWaiting()).toBe(false);
      state.others = false;
      quit.request();
      quit.answered({ saved: true });
      expect(sent).toHaveLength(2);
      expect(deps.finish).toHaveBeenCalledTimes(1);
    });

    it('is asked about after "Quit anyway" too, but not through a page that does not answer', async () => {
      const slow = setup();
      slow.quit.request();
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
      slow.questions[0].answer(1);
      await flush();
      expect(slow.deps.holdOthers).toHaveBeenCalledWith(true);

      const failed = setup();
      failed.quit.request();
      failed.quit.answered({ saved: false });
      await flush();
      failed.state.others = true;
      failed.questions[0].answer(1);
      await flush();
      expect(failed.deps.holdOthers).toHaveBeenCalledWith(false);
      await vi.advanceTimersByTimeAsync(CLOSE_WAIT_MS);
      expect(failed.deps.finish).not.toHaveBeenCalled();
      expect(failed.win.destroy).not.toHaveBeenCalled();
    });
  });

  describe('while a backup is being imported', () => {
    it('says so soon, waits for the end, has the page save once more, and quits', async () => {
      const { quit, deps, sent, questions, state } = setup();
      state.importing = true;
      quit.request();
      quit.answered({ saved: true });
      await vi.advanceTimersByTimeAsync(1000);
      expect(questions[0]).toMatchObject({ message: 'Cadence is importing a backup', buttons: ['Keep waiting', 'Quit anyway'], defaultId: 0, cancelId: 0 });
      questions[0].answer(0);
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS * 3);
      quit.request();
      expect(questions).toHaveLength(1);
      expect(deps.finish).not.toHaveBeenCalled();
      state.importing = false;
      quit.importEnded();
      expect(sent).toHaveLength(2);
      expect(deps.finish).not.toHaveBeenCalled();
      quit.answered({ saved: true });
      expect(deps.finish).toHaveBeenCalledTimes(1);
    });

    it('a page that waits for the import itself answers once; an open question goes away with it', async () => {
      const { quit, deps, sent, questions, state } = setup();
      state.importing = true;
      quit.request();
      await vi.advanceTimersByTimeAsync(1000);
      state.importing = false;
      quit.importEnded();
      expect(sent).toHaveLength(1);
      quit.answered({ saved: true });
      await flush();
      expect(questions[0].signal.aborted).toBe(true);
      expect(deps.finish).toHaveBeenCalledTimes(1);
    });

    it('goes on without a window and quits at the end', async () => {
      const { quit, deps, state } = setup();
      state.importing = true;
      quit.request();
      quit.setReady(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(deps.finish).not.toHaveBeenCalled();
      state.importing = false;
      quit.importEnded();
      expect(deps.finish).toHaveBeenCalledTimes(1);
    });

    it('"Quit anyway" quits, and a cancelled quit forgets the wait', async () => {
      const { quit, deps, questions, state } = setup();
      state.importing = true;
      quit.request();
      await vi.advanceTimersByTimeAsync(1000);
      questions[0].answer(1);
      await flush();
      expect(deps.finish).toHaveBeenCalledTimes(1);

      const other = setup();
      other.state.importing = true;
      other.quit.request();
      other.quit.answered({ saved: true });
      other.quit.cancel();
      other.state.importing = false;
      other.quit.importEnded();
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS * 2);
      expect(other.deps.finish).not.toHaveBeenCalled();
      expect(other.questions).toHaveLength(0);
    });
  });

  it('a question that cannot be shown keeps Cadence open', async () => {
    const { quit, deps } = setup();
    deps.ask.mockRejectedValue(new Error('no window'));
    quit.request();
    quit.answered({ saved: false });
    await flush();
    expect(deps.finish).not.toHaveBeenCalled();
    expect(deps.stay).toHaveBeenCalledTimes(1);
  });
});

/** Stands in for the parts of Electron these tests do not look at. */
const anything: any = new Proxy(function () {}, {
  get: (_t, key) => (key === 'then' || key === Symbol.toPrimitive ? undefined : anything),
  apply: () => undefined,
  construct: () => anything,
});

describe('quitting the real main.cjs', () => {
  let h: any;
  let win: any;
  let quits: number;
  let visible: boolean;
  let boxes: string[];
  const appEvents = new EventEmitter();
  /** What macOS and the menu do: `before-quit`, which main may hold. */
  const quit = () => {
    let held = false;
    appEvents.emit('before-quit', { preventDefault: () => (held = true) });
    return held;
  };
  const say = (channel: string, value: unknown) => h.listeners.get(channel)({ sender: win.webContents }, value);

  beforeEach(async () => {
    process.removeAllListeners('uncaughtException');
    process.removeAllListeners('unhandledRejection');
    win = null;
    quits = 0;
    visible = true;
    boxes = [];
    h = loadMain(path.resolve(__dirname, 'main.cjs'), {
      extend: (stub: any) => {
        class Page extends EventEmitter {
          sent: string[] = [];
          isDestroyed = () => false;
          isCrashed = () => false;
          isLoading = () => false;
          setWindowOpenHandler = () => {};
          send = (channel: string) => void this.sent.push(channel);
        }
        stub.BrowserWindow = class extends EventEmitter {
          static getAllWindows = () => (win ? [win] : []);
          static getFocusedWindow = () => null;
          webContents = new Page();
          constructor() {
            super();
            win = this;
          }
          isDestroyed = () => false;
          isVisible = () => visible;
          isMinimized = () => false;
          isFullScreen = () => false;
          show() {}
          hide() {}
          focus() {}
          loadFile() {}
          loadURL() {}
        };
        stub.app.on = (event: string, cb: () => void) => appEvents.on(event, cb);
        stub.app.quit = () => void (quits += 1);
        stub.dialog.showMessageBox = async (_win: unknown, o: { message: string }) => {
          boxes.push(o.message);
          return { response: 0 };
        };
        stub.app.getAppPath = () => __dirname;
        stub.app.whenReady = async () => {};
        stub.Tray = anything;
        stub.screen = anything;
        stub.globalShortcut = { register: () => true, unregisterAll: () => {}, unregister: () => {}, isRegistered: () => false };
        stub.session.defaultSession = anything;
      },
    });
    await vi.waitFor(() => expect(win).toBeTruthy());
  });
  afterEach(() => {
    appEvents.removeAllListeners();
    h.dispose();
  });

  it('waits for the page that listens, and only for its answer', () => {
    say('app:flush-ready', true);
    expect(quit()).toBe(true);
    expect(win.webContents.sent).toContain('app:request-flush');
    h.listeners.get('app:flush-done')({ sender: {} }, { saved: true });
    expect(quits).toBe(0);
    say('app:flush-done', { saved: true });
    expect(quits).toBe(1);
    expect(quit()).toBe(false);
  });

  it('quits at once from a page that does not listen yet, or no longer after a reload', () => {
    say('app:flush-ready', true);
    win.webContents.emit('did-navigate');
    quit();
    expect(quits).toBe(1);
  });

  it('asks on a window that is on screen, never on one still hidden in the menu bar', async () => {
    visible = false;
    say('app:flush-ready', true);
    quit();
    say('app:flush-done', { saved: false });
    await new Promise((r) => setTimeout(r, 250));
    expect(boxes).toEqual([]);
    visible = true;
    await vi.waitFor(() => expect(boxes).toEqual(['Your last changes could not be saved']));
    expect(quits).toBe(0);
  });

  it('an answer nobody waits for does not quit Cadence', () => {
    say('app:flush-ready', true);
    say('app:flush-done', { saved: true });
    expect(quits).toBe(0);
  });
});
