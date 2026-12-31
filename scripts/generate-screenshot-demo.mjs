/**
 * Writes the made-up workspace behind the pictures on the landing page and in the README.
 * Nobody in it exists. Dates are relative to "now", or to CADENCE_DEMO_NOW (an ISO time) when that is set:
 * scripts/capture-screenshots.mjs sets it, so two runs give the same pictures.
 *
 * Usage: node scripts/generate-screenshot-demo.mjs [output file]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2]
  ? resolve(process.argv[2])
  : join(dirname(fileURLToPath(import.meta.url)), '../docs/demo/cadence-screenshot-demo.json');
const NOW = process.env.CADENCE_DEMO_NOW ? new Date(process.env.CADENCE_DEMO_NOW) : new Date();

/** `days` from today at a time of day; never later than now when `past` is set. */
function at(days, hour = 9, minute = 0) {
  const d = new Date(NOW);
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const id = (block, n) => `${String(block).repeat(8)}-${String(block).repeat(4)}-4${String(block).repeat(3)}-8${String(block).repeat(3)}-${String(n).padStart(12, String(block))}`;

const start = at(-40);

// ─── People ──────────────────────────────────────────────────────────────

const STUDIO = id(1, 1);
const PARTNERS = id(1, 2);
const teams = [
  { id: STUDIO, name: 'Studio', status: 'active', createdAt: start },
  { id: PARTNERS, name: 'Partners', status: 'active', createdAt: start },
];

const ADA = id(2, 1);
const JONAS = id(2, 2);
const MEI = id(2, 3);
const people = [
  { id: `__self__${STUDIO}`, teamId: STUDIO, name: 'Me', isSelf: true, title: 'Studio lead', createdAt: start },
  { id: `__leader__${STUDIO}`, teamId: STUDIO, name: 'Ruth Okafor', title: 'Managing director', createdAt: start },
  {
    id: ADA,
    teamId: STUDIO,
    name: 'Ada Brandt',
    title: 'Designer',
    agenda:
      '## Wins\n- The new page reads well on a phone\n\n## To talk about\n- [ ] Who looks after photos in February?\n- [ ] A quieter week after the launch\n- [x] Print dates are fixed\n\n## Next steps\n- [ ] Ada: send the last two photos by Friday',
    createdAt: start,
  },
  { id: JONAS, teamId: STUDIO, name: 'Jonas Weil', title: 'Writer', createdAt: start },
  { id: MEI, teamId: STUDIO, name: 'Mei Tan', title: 'Customer care', createdAt: start },
  { id: `__self__${PARTNERS}`, teamId: PARTNERS, name: 'Me', isSelf: true, title: 'Studio lead', createdAt: start },
  { id: `__leader__${PARTNERS}`, teamId: PARTNERS, name: 'Ruth Okafor', title: 'Managing director', createdAt: start },
  { id: id(2, 4), teamId: PARTNERS, name: 'Tomas Reed', title: 'Print shop', createdAt: start },
];

const item = (n, personId, kind, title, more = {}) => ({
  id: id(4, n),
  personId,
  kind,
  title,
  body: '',
  done: false,
  createdAt: at(-9),
  updatedAt: at(-1, 15),
  ...more,
});
const items = [
  item(1, ADA, 'goal', 'Lead one project from start to finish', { goalStatus: 'active', startAt: at(-30), dueAt: at(75) }),
  item(2, ADA, 'task', 'Send the last two photos', { dueAt: at(3, 17) }),
  item(3, ADA, 'feedback', 'Clear, calm presentation to the partners', {
    feedbackKind: 'praise',
    body: 'Three slides, no jargon, and time left for questions.',
  }),
  item(4, JONAS, 'task', 'Welcome email, second draft', { dueAt: at(1, 12) }),
  item(5, JONAS, 'goal', 'One voice across page, emails and help', { goalStatus: 'active', startAt: at(-20), dueAt: at(60) }),
  item(6, MEI, 'task', 'Ten questions people ask most', { dueAt: at(6, 12) }),
  item(7, `__leader__${STUDIO}`, 'task', 'Share the launch budget', { dueAt: at(2, 11), remindAt: at(2, 9) }),
];

// ─── Notes ───────────────────────────────────────────────────────────────

const L_LAUNCH = id(5, 1);
const L_RESEARCH = id(5, 2);
const L_TEAM = id(5, 3);
const L_HOME = id(5, 4);
const noteGroups = [
  { id: L_LAUNCH, name: 'Spring launch', sortOrder: 0, createdAt: start },
  { id: L_RESEARCH, name: 'Interviews', sortOrder: 0, parentId: L_LAUNCH, createdAt: start },
  { id: L_TEAM, name: 'Studio', sortOrder: 1, createdAt: start },
  { id: L_HOME, name: 'Home', sortOrder: 2, createdAt: start },
];

// Labels, shared by notes and tasks.
const WEBSITE = id(9, 1);
const QUESTION = id(9, 2);
const label = (labelId, name, color) => ({ id: labelId, name, color, createdAt: start, updatedAt: start });
const labels = [label(WEBSITE, 'Website', 'violet'), label(QUESTION, 'Ask Ruth', 'teal')];

const plain = (body) => body.replace(/^\s*[-|>#]+\s?/gm, ' ').replace(/\[[ x]\]|[*`|]/g, ' ').replace(/\s+/g, ' ').trim();
const note = (n, groupId, title, body, updatedAt, more = {}) => ({
  id: id(7, n),
  title,
  body: `# ${title}\n\n${body}`,
  bodyPlainText: `${title}\n${plain(body)}`,
  locked: false,
  groupId,
  sortOrder: n,
  createdAt: at(-12),
  updatedAt,
  lastOpenedAt: updatedAt,
  ...more,
});
const N_PLAN = id(7, 1);
const notes = [
  note(
    1,
    L_LAUNCH,
    'Launch plan',
    `Sign-ups open on **Tuesday 2 February**. Every part has one owner.

- [x] Agree the date with the print shop
- [x] Photos for the new page
- [ ] Read the page aloud once, top to bottom
- [ ] Try the sign-up on an old phone

## Who does what

| Part | Owner | Ready by |
| --- | --- | --- |
| Page and photos | Ada | 22 January |
| Emails | Jonas | 26 January |
| Help articles | Mei | 29 January |`,
    ago(8),
    { pinned: true, labelIds: [WEBSITE] },
  ),
  note(2, L_LAUNCH, 'Words we like', 'Plain, warm, short. *Sign up*, not *register*. *Your place*, not *your slot*.', ago(95)),
  note(3, L_LAUNCH, 'Welcome email', 'Subject: Your place is ready\n\nHello, and thank you for joining us this spring.', at(-1, 16, 20)),
  note(4, L_RESEARCH, 'Interview: first-time visitor', 'Found us through a friend. Wanted to know the price before anything else.', at(-2, 14)),
  note(5, L_RESEARCH, 'Interview: returning member', 'Comes back for the people. Would bring her sister if booking for two were easier.', at(-3, 11)),
  note(6, L_TEAM, 'Notes from Monday', '- Print dates are fixed\n- Mei takes the help articles\n- No meeting on Friday', at(-1, 11, 5)),
  note(7, L_HOME, 'Kitchen shelf', 'Oak, 120 cm. Two brackets, 40 cm apart.', at(-4, 19)),
  note(8, L_HOME, 'Lemon cake', '200 g flour, 150 g sugar, 3 eggs, 2 lemons.\n\nBake 40 minutes at 170 °C.', at(-6, 18)),
];

// ─── To-dos ──────────────────────────────────────────────────────────────

const T_LAUNCH = id(6, 91);
const T_WEEK = id(6, 92);
const T_HOME = id(6, 93);
const todoGroups = [
  { id: T_LAUNCH, name: 'Spring launch', sortOrder: 0, pinned: true, createdAt: start },
  { id: T_WEEK, name: 'Studio', sortOrder: 1, createdAt: start },
  { id: T_HOME, name: 'Home', sortOrder: 2, createdAt: start },
];

let order = 0;
const task = (n, groupId, title, more = {}) => {
  const done = more.status === 'done';
  order += 1;
  return {
    id: id(6, n),
    groupId,
    title,
    status: 'todo',
    done,
    ...(done ? { doneAt: at(-1, 16) } : {}),
    sortOrder: order,
    createdAt: at(-8),
    updatedAt: at(-1, 15),
    ...more,
  };
};
const plan = (important, urgent, planOrder, today = false) => ({
  planInHub: true,
  planImportant: important,
  planUrgent: urgent,
  planOrder,
  ...(today ? { planFocusToday: true } : {}),
});
const PAGE = id(6, 1);
const todoItems = [
  task(1, T_LAUNCH, 'Finish the new page', { status: 'in_progress', priority: 'urgent', dueAt: at(0, 17), labelIds: [WEBSITE], ...plan(true, true, 0, true) }),
  task(2, T_LAUNCH, 'Choose the opening photo', { status: 'done', parentId: PAGE }),
  task(3, T_LAUNCH, 'Shorten the first paragraph', { status: 'done', parentId: PAGE }),
  task(4, T_LAUNCH, 'Read it aloud, top to bottom', { parentId: PAGE, dueAt: at(0, 15) }),
  task(5, T_LAUNCH, 'Try the sign-up on an old phone', { parentId: PAGE, priority: 'high', dueAt: at(1, 12) }),
  task(6, T_LAUNCH, 'Send the welcome email to Ruth for a last look', { priority: 'high', dueAt: at(1, 11), labelIds: [QUESTION], ...plan(true, true, 1, true) }),
  task(7, T_LAUNCH, 'Write the help article about booking for two', { dueAt: at(6, 12), ...plan(true, false, 1) }),
  task(8, T_LAUNCH, 'Order the printed cards', { status: 'done', priority: 'high' }),
  task(9, T_WEEK, 'Prepare the 1:1 with Ada', { priority: 'high', dueAt: at(0, 14), remindAt: at(0, 13, 45), ...plan(true, false, 0, true) }),
  task(10, T_WEEK, 'Plan a quieter week after the launch', { dueAt: at(9, 10), ...plan(true, false, 2) }),
  task(11, T_WEEK, 'Talk to two more members', { dueAt: at(4, 16), planInHub: true, planOrder: 0 }),
  task(12, T_WEEK, 'Book the room for February', { dueAt: at(1, 16), ...plan(false, true, 0) }),
  task(13, T_WEEK, 'Collect quotes for new chairs', { ...plan(false, true, 1) }),
  task(14, T_WEEK, 'Sort last year’s photo folders', { ...plan(false, false, 0) }),
  task(15, T_HOME, 'Buy lemons and flour', { dueAt: at(0, 19) }),
  task(16, T_HOME, 'Put up the kitchen shelf', { dueAt: at(4, 10), ...plan(false, false, 1) }),
  task(17, T_HOME, 'Renew the library card', { dueAt: at(-1, 18), priority: 'normal' }),
];

const link = (n, noteId, todoId) => ({ id: id(8, n), noteId, todoId, createdAt: at(-5) });
const noteTodoLinks = [
  link(1, N_PLAN, PAGE),
  link(2, id(7, 3), id(6, 6)),
  link(3, id(7, 5), id(6, 7)),
  link(4, id(7, 7), id(6, 16)),
];

const workspace = {
  version: 3,
  teams,
  people,
  items,
  notifiedReminderIds: [],
  lastTeamId: STUDIO,
  profile: { displayName: 'Nora Lind', jobTitle: 'Studio lead', favoriteTeamIds: [STUDIO] },
  todoGroups,
  todoItems,
  notes,
  noteGroups,
  noteTodoLinks,
  labels,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(workspace, null, 2)}\n`, 'utf8');
console.log(`Wrote ${OUT}: ${notes.length} notes, ${todoItems.length} tasks, ${people.length} people`);
