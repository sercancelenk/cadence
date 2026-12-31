/**
 * Cadence was quit and an assistant asks: the packaged app, opened by the real helper through macOS, with the account's
 * own data folder. Only on a throwaway machine that has no Cadence data (scripts/smoke-desktop.mjs calls it there).
 *
 * The rules around it (who may, when not, how often) are checked by `npm run check:agent-helper`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startAgent } from './agentClient.mjs';
import { attach } from './attachedApp.mjs';

const FLAG = '--opened-for-agent';
const GRACE_MS = 30_000;

/**
 * @param {{
 *   check: (ok: unknown, what: string, detail?: string) => void;
 *   until: <T>(what: string, probe: () => Promise<T>, ms?: number) => Promise<T>;
 *   sleep: (ms: number) => Promise<void>;
 *   bundle: string; dataDir: string; helper: string; clientFile: string; pin: string; noteList: string; taskList: string; secret: string;
 *   openByHand: () => void;
 *   userGoesTo: (app: string) => Promise<void>;
 *   state: (pid: number) => { front: number; name: string; policy: number; windows: number };
 *   watch: (seconds: number) => Promise<string>;
 * }} t bundle: the installed app, quit a moment ago with one assistant connected. openByHand: the user clicks its icon.
 */
export async function agentStart(t) {
  const { check, until, sleep } = t;
  const access = path.join(t.dataDir, 'agent-access');
  const permitFile = path.join(access, 'start.json');
  const permit = () => JSON.parse(fs.readFileSync(permitFile, 'utf8'));
  const pids = () => {
    try {
      return execFileSync('pgrep', ['-x', 'Cadence'], { encoding: 'utf8' }).trim().split('\n').map(Number);
    } catch {
      return [];
    }
  };
  const args = (pid) => execFileSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8' });
  /** What the pauses after a quit and between two starts are for is checked elsewhere; here they only cost time. */
  const skipPauses = () => {
    fs.rmSync(path.join(access, 'start.lock'), { force: true });
    if (fs.existsSync(permitFile)) fs.writeFileSync(permitFile, JSON.stringify({ ...permit(), notBefore: 0 }));
  };
  const gone = () => until('Cadence ends', async () => pids().length === 0, 20_000);
  const started = () => until('Cadence runs', async () => pids()[0], 20_000);
  const agent = async (env) => {
    const a = startAgent(t.helper, t.clientFile, env);
    await a.open();
    return a;
  };
  let app = null;
  const attached = async () => {
    // The one that holds the data folder: a second one may be about to end. Earlier than that the signal that turns the
    // debugger on would end it.
    const lock = path.join(t.dataDir, 'SingletonLock');
    const holder = () => {
      try {
        return Number(fs.readlinkSync(lock).split('-').pop());
      } catch {
        return 0;
      }
    };
    const pid = await until('Cadence starts', async () => (pids().includes(holder()) ? holder() : 0), 30_000);
    return (app = await attach(pid));
  };
  const quit = async () => {
    await app.main('setImmediate(() => electron.app.quit())');
    app.detach();
    await gone();
  };
  /** The user types the PIN. */
  const unlock = async () => {
    await until('the lock screen', () => app.page(`!!document.querySelector('input[placeholder="PIN"]')`), 30_000);
    await app.page(`(() => {
      const field = document.querySelector('input[placeholder="PIN"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(t.pin)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
      setTimeout(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Unlock').click(), 100);
    })()`);
  };
  const saysLocked = (said) => said.error && said.text.includes('open in the background and locked');

  check(permit().clients.length === 1 && permit().closing === 'quit' && (fs.statSync(permitFile).mode & 0o777) === 0o600, 'the list of who may open Cadence is there after a quit, for this user alone');
  // What an agent app that is itself made with Electron may have in its environment.
  const first = await agent({ ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--no-warnings', CADENCE_USER_DATA_DIR: '/tmp/elsewhere' });
  const early = await first.call();
  await sleep(3000);
  check(early.error && /closed Cadence a moment ago/.test(early.text) && pids().length === 0, 'right after a quit it stays closed, and the agent hears why', early.text);

  await sleep(GRACE_MS);
  await first.tools();
  await sleep(1000);
  check(pids().length === 0, 'asking for the tools opens nothing');
  await t.userGoesTo('Calculator');
  const front = t.state(0).front;
  const came = t.watch(8);
  const question = first.call('cadence_search', { query: 'Smoke' }, 60_000);
  let pid = await started();
  await attached();
  await sleep(1500);
  let now = t.state(pid);
  check(args(pid).includes(FLAG) && pids().length === 1, 'a question opens the installed app, once', args(pid));
  check(now.windows === 0 && now.front === front, 'no window, and the user stays in their app', `${JSON.stringify([front, pid, now])} in front: ${await came}`);
  const env = await app.main(`return { data: electron.app.getPath('userData'), names: Object.keys(process.env).filter((k) => /ELECTRON|NODE_|CADENCE/.test(k)) }`);
  check(path.resolve(env.data) === path.resolve(t.dataDir) && env.names.length === 0, 'with its own data and nothing from the agent’s environment', JSON.stringify(env));
  check(!fs.existsSync(path.join(access, 'agent.sock')), 'and it does not listen before the PIN');
  await unlock();
  const answer = await question;
  check(!answer.error && answer.text.includes('Smoke open note') && !answer.text.includes(t.secret), 'after the PIN the same question gets its answer, without the password in it', answer.text);
  now = t.state(pid);
  check(now.windows === 0, 'still without a window', JSON.stringify(now));

  // Work, read back from the workspace itself.
  const json = async (name, a) => {
    const said = await first.call(name, a);
    if (said.error) throw new Error(`${name}: ${said.text}`);
    return JSON.parse(said.text);
  };
  const data = () => app.page('window.cadence.loadData()');
  const lists = await json('cadence_lists');
  const listId = JSON.stringify(lists).match(new RegExp(`"id":"([^"]+)","name":"${t.taskList}"`))?.[1];
  const { task } = await json('cadence_add_task', { title: 'Made in the background', list_id: listId });
  await json('cadence_set_labels', { id: task.id, add: ['smoke label'] });
  await json('cadence_set_task_status', { id: task.id, status: 'done' });
  await json('cadence_archive_task', { id: task.id });
  const finished = await json('cadence_finished', { from: '2020-01-01' });
  check(JSON.stringify(finished).includes('Made in the background'), 'an archived task is in the report of what was finished');
  const found = (await data()).notes.find((n) => n.title.startsWith('Smoke open note'));
  const read = await json('cadence_read', { id: found.id });
  await json('cadence_edit_note', { id: found.id, updated_at: read.updatedAt, append_text: 'Added by the assistant.' });
  await until('all of it is on disk', async () => {
    const d = await data();
    const label = d.labels?.find((l) => l.name === 'smoke label');
    const saved = d.todoItems.find((i) => i.id === task.id);
    const note = d.notes.find((n) => n.id === found.id);
    return saved?.archived && label && JSON.stringify(saved).includes(label.id) && JSON.stringify(note).includes('Added by the assistant.');
  }).then(
    () => check(true, 'the label, the archived task and the changed note are saved'),
    (err) => check(false, 'the label, the archived task and the changed note are saved', err.message),
  );

  // Quit in the middle of the assistant's work.
  const making = Array.from({ length: 20 }, (_, i) => first.call('cadence_add_task', { title: `Quit ${i}`, list_id: listId }, 60_000));
  await making[4];
  await quit();
  const made = (await Promise.all(making)).map((said, i) => ({ i, sure: !said.error }));
  check(permit().closing === 'declined', 'quit without a look at its window, it stays closed for longer', JSON.stringify(permit()));
  skipPauses();
  const again = first.call('cadence_lists', {}, 60_000);
  pid = await started();
  await attached();
  await unlock();
  check(!(await again).error, 'after another quit the next question opens it again');
  const titles = (await data()).todoItems.map((i) => i.title).filter((title) => title.startsWith('Quit '));
  check(new Set(titles).size === titles.length && made.every(({ i, sure }) => !sure || titles.includes(`Quit ${i}`)), 'a quit in the middle of its work makes nothing twice and loses nothing it was told is done', JSON.stringify([titles, made]));

  // Nobody unlocks it.
  await quit();
  skipPauses();
  await t.userGoesTo('Finder');
  const finder = t.state(0);
  const cameThen = t.watch(20);
  const before = Date.now();
  const locked = await first.call('cadence_lists', {}, 60_000);
  const took = Date.now() - before;
  check(saysLocked(locked) && took > 20_000 && took < 45_000, 'nobody unlocks it: the agent hears that it is locked', `${took} ms: ${locked.text}`);
  check(t.state(0).front === finder.front && finder.name === 'Finder', 'a user who is in the Finder stays there too', `${JSON.stringify(finder)} in front: ${await cameThen}`);
  const quick = Date.now();
  check(saysLocked(await first.call()) && Date.now() - quick < 5000, 'and the next question does not wait again');
  await attached();
  pid = pids()[0];
  t.openByHand();
  await until('the window', async () => t.state(pid).windows === 1, 10_000).catch(() => undefined);
  now = t.state(pid);
  check(now.windows === 1 && now.front === pid && pids().length === 1, 'opening it by hand then shows its one window in front', JSON.stringify([pid, now]));
  check((await app.main('return electron.BrowserWindow.getAllWindows().length')) === 1, 'and not a second one');
  await unlock();
  check(!(await until('an answer', async () => { const said = await first.call(); return said.error ? null : said; })).error, 'and works as always');

  // Many chats at once, while the user clicks its icon.
  await quit();
  skipPauses();
  const many = await Promise.all(Array.from({ length: 64 }, () => agent()));
  let most = 0;
  const counting = setInterval(() => (most = Math.max(most, pids().length)), 150);
  const calls = many.map((a) => a.call('cadence_lists', {}, 60_000));
  await sleep(300);
  t.openByHand();
  await attached();
  await unlock();
  const answers = await Promise.all(calls);
  clearInterval(counting);
  // The click and the question may each start one; the second sees the first and ends.
  check(pids().length === 1 && most <= 2, '64 chats and a click at the same moment end in one Cadence', `at most ${most} at once`);
  const answered = answers.filter((said) => !said.error).length;
  check(answered === 64 || answers.every((said) => !said.error || saysLocked(said)), 'each of them gets its answer or the reason', `${answered} answered; ${answers.find((s) => s.error)?.text ?? ''}`);
  check((await Promise.all(many.map((a) => a.call()))).every((said) => !said.error), 'and all of them work afterwards');
  for (const a of many) a.child.stdin.end();

  // Killed, not quit: nobody said that it should stay closed.
  pid = pids()[0];
  app.detach();
  process.kill(pid, 'SIGKILL');
  await gone();
  skipPauses();
  const afterKill = first.call('cadence_lists', {}, 60_000);
  pid = await started();
  await attached();
  await sleep(1000);
  check(!fs.existsSync(path.join(access, 'agent.sock')), 'what the crash left behind is gone, so the next chat hears “locked” and not “busy”');
  await unlock();
  check(!(await afterKill).error, 'after a crash of the whole app a question brings it back');

  // Only in the menu bar.
  await app.page(`window.cadence.setBackgroundSettings({ dockMode: 'menuBarOnly' })`);
  await quit();
  skipPauses();
  const unseen = first.call('cadence_lists', {}, 60_000);
  pid = await started();
  await attached();
  await sleep(3000);
  now = t.state(pid);
  check(now.policy === 1 && now.windows === 0, 'in “menu bar only” it stays out of the Dock', JSON.stringify(now));
  await unlock();
  check(!(await unseen).error, 'and answers the same way');

  // Off, and paused.
  for (const [what, turn, back] of [
    ['the switch is off', `window.cadence.setBackgroundSettings({ openForAgents: false })`, `window.cadence.setBackgroundSettings({ openForAgents: true })`],
    ['assistants are paused', `window.cadence.agentAccess.setPaused({ paused: true })`, null],
  ]) {
    await app.page(turn);
    await until('the list is gone', async () => !fs.existsSync(permitFile), 5000).catch(() => undefined);
    await quit();
    skipPauses();
    const refused = await first.call();
    await sleep(3000);
    check(refused.error && pids().length === 0, `nothing opens it while ${what}`, refused.text);
    if (!back) break;
    t.openByHand();
    pid = await started();
    await attached();
    await unlock();
    await until('unlocked', () => app.page(`!!document.querySelector('[aria-label="Account menu"]')`), 30_000);
    await app.page(back);
    check(await until('the list is back', async () => fs.existsSync(permitFile), 5000).catch(() => false), 'turned on again, the list is back');
  }
  first.child.stdin.end();
}
