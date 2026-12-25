'use strict';

/**
 * The `cadence` command. The program in the terminal only carries words here and prints what comes back; parsing,
 * permission and formatting are in the app, over the same answers AI clients get. Cadence cannot tell a person's
 * command from an agent's, so both see the same masks.
 *
 * One connection is one command: a line of JSON in, a line of JSON out.
 */

const { refusalText } = require('./messages.cjs');

const MAX_LINE_BYTES = 64 * 1024;
const LINE_TIMEOUT_MS = 10_000;
const EXIT = Object.freeze({ OK: 0, REFUSED: 1, USAGE: 2 });

const HELP = `Read the notes and tasks you opened for agents in Cadence.

  cadence today                 focus, due today and overdue
  cadence lists                 open lists and their ids
  cadence search <words>        notes and tasks that contain every word
  cadence read <id> [--page n]  one note or task
  cadence tasks [--list id] [--status open|all|todo|in_progress|done|cancelled] [--due days] [--page n]
  cadence session               do not ask again in this terminal for 15 minutes,
                                unless the output goes into a pipe or a file:
                                eval "$(cadence session)"
  cadence status                whether Cadence answers

  --json                        the answer as JSON

Cadence asks you before each command unless this terminal has a session.
Values that look like passwords or keys are hidden.
`;

/** Text from notes must not move the cursor, change colors, rename the window or reorder the text of a terminal. */
const printable = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, '');

const STATUSES = ['open', 'all', 'todo', 'in_progress', 'done', 'cancelled'];
const OPTIONS = {
  read: { '--page': 'page' },
  tasks: { '--list': 'listId', '--status': 'status', '--due': 'dueWithinDays', '--page': 'page' },
};
const NUMBERS = { page: { min: 1, max: 100_000 }, dueWithinDays: { min: 0, max: 3_650 } };

/** @returns {{ usage: string } | { command: string; request?: object; json: boolean }} */
function parseCommand(args) {
  const words = args.filter((a) => a !== '--json');
  const json = words.length !== args.length;
  const [command = 'help', ...rest] = words;
  const plain = (request) => (rest.length ? { usage: `cadence ${command} takes no arguments.` } : { command, request, json });

  if (['help', '--help', '-h'].includes(command)) return { command: 'help', json };
  if (command === 'today' || command === 'lists') return plain({ tool: command });
  if (command === 'session' || command === 'status') return plain(undefined);
  if (command === 'search') {
    const query = rest.join(' ').trim();
    if (!query) return { usage: 'Usage: cadence search <words>' };
    if (query.length > 200) return { usage: 'The search is too long.' };
    return { command, request: { tool: 'search', query }, json };
  }
  if (command === 'read' || command === 'tasks') {
    const request = { tool: command };
    const names = [];
    for (let i = 0; i < rest.length; i += 1) {
      if (!rest[i].startsWith('--')) {
        names.push(rest[i]);
        continue;
      }
      const field = Object.hasOwn(OPTIONS[command], rest[i]) ? OPTIONS[command][rest[i]] : null;
      const value = rest[(i += 1)];
      if (!field || value === undefined) return { usage: `Unknown or incomplete option: ${rest[i - 1]}` };
      const limits = NUMBERS[field];
      if (limits) {
        const n = /^\d{1,6}$/.test(value) ? Number(value) : NaN;
        if (!(n >= limits.min && n <= limits.max)) return { usage: `Not a valid number: ${value}` };
        request[field] = n;
      } else {
        if (field === 'status' && !STATUSES.includes(value)) return { usage: `Unknown status: ${value}` };
        request[field] = value;
      }
    }
    if (command === 'read') {
      if (names.length !== 1) return { usage: 'Usage: cadence read <id> [--page n]' };
      return { command, request: { ...request, id: names[0] }, json };
    }
    return names.length ? { usage: `Unknown argument: ${names[0]}` } : { command, request, json };
  }
  return { usage: `Unknown command: ${command}. Try: cadence help` };
}

const day = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

const BOX = { todo: '[ ]', in_progress: '[~]', done: '[x]', cancelled: '[-]' };
const taskLine = (t) => {
  const extra = [t.dueAt ? `due ${day(t.dueAt)}` : '', t.priority ?? ''].filter(Boolean).join(', ');
  return `${BOX[t.status] ?? '[ ]'} ${t.title || 'Untitled'}${extra ? `  (${extra})` : ''}\n    ${t.id}`;
};
const block = (title, lines) => (lines.length ? `${title}\n${lines.join('\n')}\n` : '');
const more = (r) => (r.more ? '\nThere is more.\n' : '');

function format(command, r) {
  switch (command) {
    case 'lists': {
      const out = [
        block('Note lists', r.noteLists.map((l) => `  ${l.name}  (${l.notes})\n    ${l.id}`)),
        r.notesInNoList === undefined ? '' : `Notes in no list  (${r.notesInNoList})\n`,
        block('Task lists', r.taskLists.map((l) => `  ${l.name}  (${l.openTasks} open)\n    ${l.id}`)),
      ].filter(Boolean);
      return out.length ? out.join('\n') : 'No list is open for agents.\n';
    }
    case 'search':
      if (!r.results.length) return 'Nothing found.\n';
      return (
        r.results
          .map((h) => `${h.type === 'task' ? 'Task' : 'Note'}: ${h.title || 'Untitled'}\n    ${h.id}\n    ${h.snippet.replace(/\s+/g, ' ')}\n`)
          .join('\n') + more(r)
      );
    case 'read':
      return `${r.title || 'Untitled'}\n\n${r.text}\n${r.more ? `\nThere is more: --page ${r.page + 1}\n` : ''}`;
    case 'tasks':
      return r.tasks.length ? `${r.tasks.map(taskLine).join('\n')}\n${r.more ? `\nThere is more: --page ${r.page + 1}\n` : ''}` : 'No tasks.\n';
    case 'today': {
      const out = [
        block('Focus', r.focus.map(taskLine)),
        block('Overdue', r.overdue.map(taskLine)),
        block('Due today', r.dueToday.map(taskLine)),
      ].filter(Boolean);
      return (out.length ? out.join('\n') : 'Nothing for today.\n') + more(r);
    }
    default:
      return '';
  }
}

/** @returns {{ args: string[]; token?: string; terminal: boolean } | null} */
function parseLine(line) {
  try {
    const o = JSON.parse(line);
    if (!o || o.v !== 1 || !Array.isArray(o.args) || o.args.length > 100) return null;
    if (!o.args.every((a) => typeof a === 'string')) return null;
    const token = typeof o.session === 'string' && /^[\w-]{1,100}$/.test(o.session) ? o.session : undefined;
    return { args: o.args, token, terminal: o.terminal === true };
  } catch {
    return null;
  }
}

/**
 * @param {{ args: string[]; token?: string; terminal: boolean }} call `terminal`: the output goes to a screen, not a pipe
 * @param {{
 *   handle: (request: object, options: { command: string; terminalToken?: string }) => Promise<{ ok: true; result: any } | { ok: false; error: string }>;
 *   startTerminal: () => Promise<{ ok: true; token: string } | { ok: false; error: string }>;
 *   status: () => string;
 * }} app
 * @returns {Promise<{ exit: number; out: string; err: string }>}
 */
async function runCommand(call, app) {
  const done = (out) => ({ exit: EXIT.OK, out: printable(out), err: '' });
  const refused = (error) => ({ exit: EXIT.REFUSED, out: '', err: `${refusalText(error)}\n` });
  const parsed = parseCommand(call.args);
  if ('usage' in parsed) return { exit: EXIT.USAGE, out: '', err: `${printable(parsed.usage)}\n` };
  if (parsed.command === 'help') return done(HELP);
  if (parsed.command === 'status') return done(`${app.status()}\n`);
  if (parsed.command === 'session') {
    // On a screen the token would only be shown, not set, and it would stay in the scrollback.
    if (call.terminal) return { exit: EXIT.USAGE, out: '', err: 'Run it like this:\n\n  eval "$(cadence session)"\n' };
    const started = await app.startTerminal();
    return started.ok ? done(`export CADENCE_SESSION='${started.token}'\n`) : refused(started.error);
  }
  const outcome = await app.handle(parsed.request, {
    // The name alone: words an agent chose do not belong in a question to the user.
    command: parsed.command,
    // A program that reads the output through a pipe inherits the terminal's environment, so it is asked for.
    terminalToken: call.terminal ? call.token : undefined,
  });
  if (!outcome.ok) return refused(outcome.error);
  return done(parsed.json ? `${JSON.stringify(outcome.result, null, 2)}\n` : format(parsed.command, outcome.result));
}

/** @param {{ stream: import('stream').Duplex; app: Parameters<typeof runCommand>[1]; timeoutMs?: number }} deps */
function serveCli({ stream, app, timeoutMs = LINE_TIMEOUT_MS }) {
  let received = Buffer.alloc(0);
  let taken = false;
  const timer = setTimeout(() => stream.destroy(), timeoutMs);
  const reply = (value) => {
    if (!stream.destroyed) stream.end(`${JSON.stringify(value)}\n`);
  };
  // A connection that breaks is over; without a listener it would be an error of the app.
  stream.on('error', () => {});
  stream.on('close', () => clearTimeout(timer));
  stream.on('data', (chunk) => {
    if (taken) return;
    received = Buffer.concat([received, chunk]);
    const end = received.indexOf(0x0a);
    if (end === -1 && received.length <= MAX_LINE_BYTES) return;
    taken = true;
    clearTimeout(timer);
    const call = end === -1 || end > MAX_LINE_BYTES ? null : parseLine(received.subarray(0, end).toString('utf8'));
    if (!call) {
      reply({ exit: EXIT.USAGE, out: '', err: 'The command was not understood.\n' });
      return;
    }
    runCommand(call, app).then(reply, () => reply({ exit: EXIT.REFUSED, out: '', err: `${refusalText('failed')}\n` }));
  });
}

module.exports = { parseCommand, runCommand, serveCli, printable, EXIT };
