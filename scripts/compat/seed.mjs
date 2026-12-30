/**
 * The data every compatibility fixture holds, and how to read it back.
 * Shared by make-fixture.mjs (an OLD build writes it) and downgrade-check.mjs (the CURRENT build writes it).
 * `h` is a harness from electron/testing/mainHarness.cjs.
 */
import crypto from 'node:crypto';

export const EMAIL = 'compat@example.com';
export const PASSWORD = 'compat-password-1';
export const PIN = '1234';
export const NOTE_IDS_WITH_HISTORY = ['note-compat-0001', 'note-compat-0002', 'note-compat-0003'];

// Distinct bytes per image so a swapped or damaged image is noticed.
export const png = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from(`image-${n}-`.repeat(40))]);
export const IMAGES = { 'attachment-compat-0001': png(1), 'attachment-compat-0002': png(2) };
export const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const note = (id, title, body, updatedAt) => ({ id, title, body, createdAt: updatedAt, updatedAt });
const workspace = (notes) => ({
  version: 3,
  people: [],
  teams: [{ id: 'team-compat-0001', name: 'Compat team', createdAt: '2026-01-01T00:00:00.000Z', status: 'active' }],
  items: [],
  todoGroups: [],
  todoItems: [
    { id: 'todo-compat-0001', text: 'First task', done: false, createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' },
    { id: 'todo-compat-0002', text: 'Second task', done: true, createdAt: '2026-02-02T00:00:00.000Z', updatedAt: '2026-02-02T00:00:00.000Z' },
  ],
  notes,
  noteGroups: [],
});

/** Account, notes in two months, tasks, two images, note history, a PIN and two snapshots. */
export async function seed(h) {
  const reg = await h.invoke('account:register', { email: EMAIL, password: PASSWORD });
  if (!reg.ok) throw new Error(`register failed: ${reg.error}`);
  const uid = reg.user.id;
  for (const [id, bytes] of Object.entries(IMAGES)) {
    const r = await h.invoke('attachment:write', { attachmentId: id, dataBase64: bytes.toString('base64') });
    if (!r.ok) throw new Error(`attachment ${id} failed`);
  }
  const notes = [
    note('note-compat-0001', 'Plain note', 'Plain body one', '2026-01-10T10:00:00.000Z'),
    note('note-compat-0002', 'Note with image', 'Has an image cadence-attachment://attachment-compat-0001', '2026-01-11T10:00:00.000Z'),
    note('note-compat-0003', 'February note', 'Second month body', '2026-02-12T10:00:00.000Z'),
    note('note-compat-0004', 'Another image note', 'cadence-attachment://attachment-compat-0002', '2026-02-13T10:00:00.000Z'),
    note('note-compat-0005', 'Doomed note', 'Dropped by a later save so a snapshot holds it', '2026-02-14T10:00:00.000Z'),
    note('note-compat-0006', 'Doomed note two', 'Dropped by a later save too', '2026-02-15T10:00:00.000Z'),
  ];
  const first = await h.invoke('data:save', workspace(notes), uid, undefined);
  if (!first.ok) throw new Error(`first save failed: ${first.reason ?? first.error}`);
  let gen = first.writeGeneration;
  for (let keep = 5; keep >= 4; keep -= 1) {
    const r = await h.invoke('data:save', workspace(notes.slice(0, keep)), uid, gen);
    if (!r.ok) throw new Error(`shrinking save failed: ${r.reason ?? r.error}`);
    gen = r.writeGeneration;
    await wait(30);
  }
  const history = [
    ['note-compat-0001', 'Plain note v1', 'first draft'],
    ['note-compat-0001', 'Plain note v2', 'second draft'],
    ['note-compat-0002', 'Image note v1', 'cadence-attachment://attachment-compat-0001 first'],
    ['note-compat-0003', 'February v1', 'history only for february'],
  ];
  for (const [noteId, title, body] of history) {
    const r = await h.invoke('noteHistory:append', { noteId, trigger: 'manual', title, summary: `${title} summary`, locked: false, body, bodyFormat: 'markdown' });
    if (!r.ok) throw new Error(`history append failed: ${r.error}`);
    await wait(5);
  }
  const pin = await h.invoke('auth:setPin', { pin: PIN, accountPassword: PASSWORD });
  if (!pin.ok) throw new Error(`setPin failed: ${pin.error}`);
  return { uid, recoveryCodes: reg.recoveryCodes ?? null };
}

/** What a build holds, read through its own handlers (signed in). */
export async function readBack(h) {
  const loaded = await h.invoke('data:load');
  const out = {
    notes: loaded.notes.map((n) => ({ id: n.id, title: n.title, bodySha: sha(Buffer.from(n.body ?? '')) })).sort((a, b) => a.id.localeCompare(b.id)),
    todos: loaded.todoItems.map((t) => ({ id: t.id, text: t.text, done: t.done })).sort((a, b) => a.id.localeCompare(b.id)),
    teams: loaded.teams.map((t) => t.id).sort(),
    images: {},
    history: {},
  };
  for (const id of Object.keys(IMAGES)) {
    const r = await h.invoke('attachment:read', { attachmentId: id });
    if (r.ok) out.images[id] = sha(Buffer.from(r.dataBase64, 'base64'));
  }
  for (const noteId of NOTE_IDS_WITH_HISTORY) {
    const list = await h.invoke('noteHistory:list', { noteId });
    const revs = [];
    for (const meta of list.revisions ?? []) {
      const r = await h.invoke('noteHistory:read', { noteId, revisionId: meta.id });
      revs.push({ id: meta.id, title: r.revision.title, bodySha: sha(Buffer.from(r.revision.body ?? '')) });
    }
    out.history[noteId] = revs.sort((a, b) => a.id.localeCompare(b.id));
  }
  return { loaded, ...out };
}

// ---------------------------------------------------------------------------------------------------------------
// Archive records (downgrade-check only: older builds know nothing of them, so make-fixture.mjs does not use this).
// ---------------------------------------------------------------------------------------------------------------

export const ARCHIVE_IMAGES = { 'attachment-arch-0001': png(11), 'attachment-arch-0002': png(12) };
export const REPAIRED_ID = 'attachment-repaired-0001';
export const REPAIRED_IMAGE = png(13);
/** A file attached to a note: larger than any image may be, and the exact node the editor writes (richTextFileAttachment.ts). */
export const FILE_ID = 'note-note-file-0001-file-0a1b2c3d4e5f';
export const FILE_BYTES = Buffer.alloc(4 * 1024 * 1024, 'attached file bytes ');
export const FILE_NODE = {
  type: 'image',
  attrs: { src: `cadence-attachment://${FILE_ID}`, alt: 'Quarterly report.pdf', title: 'PDF · 4.0 MB', attachmentId: FILE_ID, width: null, height: null },
};
export const FILE_DOC = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'The report:' }] },
    FILE_NODE,
    { type: 'image', attrs: { src: `cadence-attachment://${REPAIRED_ID}`, alt: null, title: null, attachmentId: REPAIRED_ID, width: null, height: null } },
    { type: 'paragraph' },
  ],
};
const fileNote = () => ({
  id: 'note-file-0001', title: 'Note with a file', body: JSON.stringify(FILE_DOC), bodyFormat: 'prosemirror',
  bodyPlainText: 'The report:\nQuarterly report.pdf', locked: false, createdAt: T, updatedAt: T,
});
/** The one note the older build edits to force a real save. It is excluded from the "unchanged" comparison. */
export const EDITED_NOTE_ID = 'note-compat-0001';

const T = '2026-03-01T10:00:00.000Z';
const FINISHED = '2026-02-20T15:30:00.000Z';
const rich = (text) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const erd = {
  version: 1,
  tables: [{ id: 'erd-t1', name: 'users', x: 80, y: 100, columns: [{ id: 'erd-c1', name: 'id', type: 'uuid', pk: true }] }],
  relations: [],
};

/** Parents with sub-tasks (`parentId`), one per thing the older build does to a parent in downgrade-check.mjs. */
export const FAMILIES = ['edited', 'deleted', 'moved', 'archived', 'done', 'dragged'];
const family = (name, at) => {
  const task = (part, over) => ({
    id: `td-${name}-${part}`, groupId: 'tg-arch-0001', title: `${part} of ${name}`, status: 'todo', done: false,
    sortOrder: 1000 + at * 100 + Number(part.slice(-1)) * 10, createdAt: T, updatedAt: T, ...over,
  });
  const under = { parentId: `td-${name}-parent0` };
  return [
    task('parent0', { body: rich(`Body of ${name}`), bodyFormat: 'prosemirror', bodyPlainText: `Body of ${name}`, priority: 'high' }),
    task('sub1', { ...under, body: rich(`Sub body of ${name}`), bodyFormat: 'prosemirror', bodyPlainText: `Sub body of ${name}`, dueAt: '2027-01-08T09:00:00.000Z' }),
    task('sub2', { ...under, status: 'done', done: true, doneAt: T }),
    task('sub3', { ...under, planInHub: true, planUrgent: true, planOrder: 2048 + at }),
    // Archived by ARCHIVE_TARGETS.
    task('sub4', under),
  ];
};

/** Every record the archive feature touches, written WITHOUT archive flags; `ARCHIVE_TARGETS` says what to shelve. */
export const archiveRecords = () => ({
  people: [{ id: 'person-arch-0001', teamId: 'team-compat-0001', name: 'Pat Archive', createdAt: T }],
  items: [
    { id: 'item-active-0001', personId: 'person-arch-0001', kind: 'note', title: 'Active item', body: 'Active item body', done: false, createdAt: T, updatedAt: T },
    {
      id: 'item-arch-0001', personId: 'person-arch-0001', kind: 'note', title: 'Archived item with reminder',
      body: 'Item body cadence-attachment://attachment-arch-0002', done: false, remindAt: '2026-12-24T09:00:00.000Z', createdAt: T, updatedAt: T,
    },
  ],
  noteGroups: [
    { id: 'ng-arch-0001', name: 'Active list', sortOrder: 90, createdAt: T },
    { id: 'ng-arch-0002', name: 'Archived list', sortOrder: 91, createdAt: T },
  ],
  notes: [
    { id: 'note-arch-0001', title: 'Archived note in a list', body: 'Archived note body cadence-attachment://attachment-arch-0001', groupId: 'ng-arch-0001', locked: false, createdAt: T, updatedAt: T },
    { id: 'note-arch-0002', title: 'Active note in the same list', body: 'Active note body', groupId: 'ng-arch-0001', locked: false, createdAt: T, updatedAt: T },
    { id: 'note-arch-0003', title: 'Note inside the archived list', body: 'Inside archived list', groupId: 'ng-arch-0002', locked: false, createdAt: T, updatedAt: T },
  ],
  todoGroups: [
    { id: 'tg-arch-0001', name: 'Active todo list', sortOrder: 90, createdAt: T },
    { id: 'tg-arch-0002', name: 'Archived todo list', sortOrder: 91, createdAt: T },
  ],
  todoItems: [
    { id: 'td-arch-0001', groupId: 'tg-arch-0001', title: 'Archived todo', status: 'todo', done: false, createdAt: T, updatedAt: T },
    { id: 'td-arch-0002', groupId: 'tg-arch-0001', title: 'Active todo', status: 'todo', done: false, createdAt: T, updatedAt: T },
    { id: 'td-arch-0003', groupId: 'tg-arch-0002', title: 'Todo inside archived list', status: 'todo', done: false, createdAt: T, updatedAt: T },
    // Finished before it was archived: Activity and the agent's report date it by `cancelledAt` / `doneAt`.
    { id: 'td-arch-0004', groupId: 'tg-arch-0001', title: 'Cancelled, then archived', status: 'cancelled', done: false, cancelledAt: FINISHED, createdAt: T, updatedAt: T },
    { id: 'td-arch-0005', groupId: 'tg-arch-0001', title: 'Done, then archived', status: 'done', done: true, doneAt: FINISHED, createdAt: T, updatedAt: T },
    ...FAMILIES.flatMap(family),
  ],
  utilityDocumentTabs: [
    { id: 'doc-active-0001', title: 'Active document', body: 'Active document body\nsecond line', updatedAt: T },
    { id: 'doc-arch-0001', title: 'Archived document', body: rich('Archived rich body'), bodyFormat: 'prosemirror', bodyPlainText: 'Archived rich body', updatedAt: T },
  ],
  utilityStructuredTabs: [
    { id: 'json-active-0001', title: 'Active JSON', content: '{"a":1}', language: 'json', mode: 'edit', updatedAt: T },
    { id: 'yaml-arch-0001', title: 'Archived YAML', content: 'a: 1\nb: [1, 2]\n', diffContentLeft: 'a: 0\n', diffContent: 'a: 1\n', language: 'yaml', mode: 'diff', updatedAt: T },
  ],
  utilityErdDocuments: [{ id: 'erd-arch-0001', title: 'Archived ERD', createdAt: T, updatedAt: T, document: erd }],
  utilitySketchDocuments: [
    { id: 'sketch-arch-0001', title: 'Archived sketch', createdAt: T, updatedAt: T, sceneJson: '{"type":"excalidraw","version":2,"elements":[{"id":"el1","type":"rectangle","x":1,"y":2}]}' },
  ],
});

/** A note and a task as an AI agent adds them (src/lib/agentAccess/write.ts). */
const agentRecords = () => {
  const text = (value) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });
  const box = (value, checked) => ({ type: 'taskItem', attrs: { checked }, content: [text(value)] });
  const body = JSON.stringify({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Plan by an agent' }] },
      { type: 'taskList', content: [box('Call Dana', false), box('Mail', true)] },
    ],
  });
  const base = { bodyFormat: 'prosemirror', createdAt: T, updatedAt: T };
  return {
    note: { ...base, id: 'note-agent-0001', title: 'Plan by an agent', body, bodyPlainText: 'Plan by an agent\nCall Dana\nMail', groupId: 'ng-arch-0001', locked: false, pinned: false, quickCaptureId: 'agent-note-0001' },
    task: { ...base, id: 'td-agent-0001', title: 'Task by an agent', body, bodyPlainText: 'Plan by an agent', groupId: 'tg-arch-0001', status: 'todo', done: false, dueAt: '2027-01-05T09:00:00.000Z', priority: 'high', planInHub: true, planImportant: true, planUrgent: true, planOrder: 1024, quickCaptureId: 'agent-task-0001' },
  };
};

/**
 * Labels, which no build up to 2026.12.105 knows. `LABELLED` says which records have which: a note the older build edits,
 * archived, locked and listed notes, a parent and its sub-tasks, and an id whose label is not there.
 */
export const LABELS = [
  { id: 'label-compat-0001', name: 'Baskı', color: 'orange', createdAt: T, updatedAt: T },
  { id: 'label-compat-0002', name: 'İstanbul 🎈', color: 'teal', createdAt: T, updatedAt: T },
  { id: 'label-compat-0003', name: 'On nothing', color: 'a-later-colour', createdAt: T, updatedAt: T },
];
const [ONE, TWO] = LABELS.map((l) => l.id);
export const LABELLED = {
  [EDITED_NOTE_ID]: [ONE, TWO], 'note-compat-0003': [TWO], 'note-arch-0001': [TWO, ONE], 'note-arch-0002': [ONE], 'note-arch-0003': [ONE],
  'note-locked-0001': [ONE], 'note-agent-0001': [TWO], 'todo-compat-0001': [ONE], 'td-arch-0001': [ONE], 'td-arch-0003': [TWO, 'label-not-here'],
  ...Object.fromEntries(FAMILIES.flatMap((name) => [[`td-${name}-parent0`, [ONE]], [`td-${name}-sub1`, [ONE, TWO]], [`td-${name}-sub4`, [TWO]]])),
};
export const withLabels = (d) => {
  const on = (r) => (LABELLED[r.id] ? { ...r, labelIds: LABELLED[r.id] } : r);
  return { ...d, labels: LABELS, notes: d.notes.map(on), todoItems: d.todoItems.map(on) };
};
/** Ids of the records in a stored workspace that lost or changed their labels. */
export const labelsLost = (stored) => {
  const records = new Map([...stored.notes, ...stored.todoItems].map((r) => [r.id, r]));
  return [
    ...(canon(stored.labels) === canon(LABELS) ? [] : ['labels']),
    ...Object.entries(LABELLED).filter(([id, ids]) => records.has(id) && canon(records.get(id).labelIds) !== canon(ids)).map(([id]) => id),
  ];
};

/** What the archive actions are applied to. `allTabs`: the second scenario, where no visible Document / JSON tab is left. */
export const ARCHIVE_TARGETS = (actions, allTabs) => [
  (d) => actions.setDocumentTabArchived(d, 'doc-arch-0001', true),
  (d) => actions.setStructuredTabArchived(d, 'yaml-arch-0001', true),
  (d) => actions.setUtilityErdDocumentArchived(d, 'erd-arch-0001', true),
  (d) => actions.setUtilitySketchDocumentArchived(d, 'sketch-arch-0001', true),
  (d) => actions.setItemArchived(d, 'item-arch-0001', true),
  (d) => actions.patchNote(d, 'note-arch-0001', { archived: true }),
  (d) => actions.updateNoteGroup(d, 'ng-arch-0002', { archived: true }),
  (d) => actions.updateTodoItem(d, 'td-arch-0001', { archived: true }),
  (d) => actions.updateTodoItem(d, 'td-arch-0004', { archived: true }),
  (d) => actions.updateTodoItem(d, 'td-arch-0005', { archived: true }),
  (d) => actions.updateTodoGroup(d, 'tg-arch-0002', { archived: true }),
  (d) => FAMILIES.reduce((x, name) => actions.updateTodoItem(x, `td-${name}-sub4`, { archived: true }), d),
  ...(allTabs
    ? [(d) => actions.setDocumentTabArchived(d, 'doc-active-0001', true), (d) => actions.setStructuredTabArchived(d, 'json-active-0001', true)]
    : []),
];

/** `d` plus one archivable record of every kind (none archived yet), a legacy single document and JSON buffer, and active tab ids. */
export function withArchiveRecords(d) {
  const extra = archiveRecords();
  return {
    ...d,
    people: [...d.people, ...extra.people],
    items: [...d.items, ...extra.items],
    noteGroups: [...d.noteGroups, ...extra.noteGroups],
    notes: [...d.notes, ...extra.notes, agentRecords().note],
    todoGroups: [...d.todoGroups, ...extra.todoGroups],
    todoItems: [...d.todoItems, ...extra.todoItems, agentRecords().task],
    utilityDocumentTabs: extra.utilityDocumentTabs,
    activeDocumentTabId: 'doc-active-0001',
    utilityDocument: { body: 'Legacy single document', updatedAt: T },
    utilityDocumentLegacySeenAt: T,
    utilityStructuredTabs: extra.utilityStructuredTabs,
    activeStructuredTabId: 'json-active-0001',
    utilityStructuredText: { content: '{"legacy":true}', language: 'json', updatedAt: T },
    utilityErdDocuments: extra.utilityErdDocuments,
    utilitySketchDocuments: extra.utilitySketchDocuments,
    // As an agent, or the user, links them.
    noteTodoLinks: [...(d.noteTodoLinks ?? []), { id: 'link-agent-0001', noteId: 'note-agent-0001', todoId: 'td-agent-0001', createdAt: T }],
    agentAccessStamp: 'compat-agent-stamp',
  };
}

/**
 * Locked notes under a real Notes lock (made with src/lib/notesCrypto.ts; passphrase `LOCKED_NOTES_PASSPHRASE`,
 * bodies "Locked compat body one" / "... two"), one per month so both sit in different shards. The CURRENT build
 * writes them without `lockedBodySignature` (T006); every older build must keep the notes and the lock unchanged.
 * Downgrade-check only, like the archive records: make-fixture.mjs and the committed fixtures do not use this.
 */
export const LOCKED_NOTES_PASSPHRASE = 'compat-notes-passphrase';
export const LOCKED_NOTES_LOCK = {
  saltB64: 'YZqFf9qwUGu4PlgqMEf/Lw==',
  verifierIvB64: 'tWNZ/YIoOvQLLmP4',
  verifierCipherB64: 's5fhYLc/f0Yud7O40kXsPafEh89AjYCZkkshK+WJEzY=',
};
const lockedNote = (id, cipher, updatedAt) => ({ id, title: `Locked ${id}`, body: '', bodyFormat: 'markdown', locked: true, cipher, createdAt: updatedAt, updatedAt });
export const lockedNotes = () => [
  lockedNote('note-locked-0001', { ivB64: '7zVTNuRf/gU2xUxj', cipherB64: 'brJeU+AudZrNwvF6rNGjPPbCAZb300xQs5gbgzPB+CfGIVK4c0c=' }, '2026-01-20T10:00:00.000Z'),
  lockedNote('note-locked-0002', { ivB64: 'Q0cGw83J8k3c8Vj+', cipherB64: 'O7ZIAQQWujC84Ngg05FeZd1yCbhnWNLL2BxkoY3Dz8IkHgQiEDM=' }, '2026-02-20T10:00:00.000Z'),
];

export function withLockedNotes(d) {
  return { ...d, notesLock: LOCKED_NOTES_LOCK, notes: [...d.notes, ...lockedNotes()] };
}

/**
 * The CURRENT build adds archived and plain records of every kind to the signed-in workspace, through its own
 * parser, its real archive actions and its real serialiser. Also a legacy single document and JSON buffer (a user
 * who migrated long ago still has them), and the active tab ids a user would have.
 */
export async function seedArchive(h, uid, renderer, { allTabs }) {
  for (const [id, bytes] of Object.entries(ARCHIVE_IMAGES)) {
    const r = await h.invoke('attachment:write', { attachmentId: id, dataBase64: bytes.toString('base64') });
    if (!r.ok) throw new Error(`attachment ${id} failed`);
  }
  // Up to v2026.12.97-beta.1 a build has neither of the next two; there both are ordinary images.
  if (h.has('attachedFile:write')) {
    // One more the way a missing image is put back from an older version's unencrypted copy (plainImageCopies.cjs).
    const repaired = await h.invoke('plainImageCopies:settle', { userId: uid, attachmentId: REPAIRED_ID, bytes: REPAIRED_IMAGE });
    if (!repaired.removable) throw new Error(`image repair failed: ${repaired.reason}`);
    const file = await h.invoke('attachedFile:write', { attachmentId: FILE_ID, bytes: FILE_BYTES });
    if (!file.ok) throw new Error(`attached file failed: ${file.error}`);
  } else {
    for (const [id, bytes] of [[REPAIRED_ID, REPAIRED_IMAGE], [FILE_ID, png(14)]]) {
      const r = await h.invoke('attachment:write', { attachmentId: id, dataBase64: bytes.toString('base64') });
      if (!r.ok) throw new Error(`attachment ${id} failed`);
    }
  }
  // Loaded here, not at the top: renderer.mjs needs esbuild, which the vitest (jsdom) import of this file must not pull in.
  const { rendererSave } = await import('./renderer.mjs');
  await rendererSave(h, renderer, uid, (d) => {
    const records = withLabels(withLockedNotes(withArchiveRecords(d)));
    let next = renderer.model.normalizeData({ ...records, notes: [...records.notes, fileNote()] });
    for (const apply of ARCHIVE_TARGETS(renderer.actions, allTabs)) next = apply(next);
    return next;
  });
}

/** Collections the archive feature touches, in the order the table prints them. */
export const ARCHIVE_KINDS = [
  ['documentTabs', 'utilityDocumentTabs'],
  ['jsonYamlTabs', 'utilityStructuredTabs'],
  ['erdDocuments', 'utilityErdDocuments'],
  ['sketchDocuments', 'utilitySketchDocuments'],
  ['personItems', 'items'],
  ['people', 'people'],
  ['notes', 'notes'],
  ['noteLists', 'noteGroups'],
  ['todos', 'todoItems'],
  ['todoLists', 'todoGroups'],
];

/** Keys sorted recursively, so two records compare equal whatever order a build wrote them in. */
export const canon = (v) =>
  JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

const FLAGS = ['archived', 'archivedAt'];
const sansFlags = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => !FLAGS.includes(k)));

/** Read a signed-in build's stored workspace as plain JSON (no parser in between) plus the archive images. */
export async function readArchive(h) {
  const stored = await h.invoke('data:load');
  const images = {};
  for (const id of [...Object.keys(ARCHIVE_IMAGES), FILE_ID, REPAIRED_ID]) {
    const r = await h.invoke('attachment:read', { attachmentId: id });
    if (r.ok) images[id] = sha(Buffer.from(r.dataBase64, 'base64'));
  }
  return { stored, images };
}

/**
 * Compare what the current build wrote (`a`) with what a later state holds (`b`), per kind:
 *   intact   every record id is still there, no extra ones, same array order
 *   content  every record is identical except the archive flags (the edited note is skipped)
 *   flags    which of the records that had `archived` / `archivedAt` still have each
 */
export function compareArchive(a, b) {
  const rows = [];
  for (const [kind, key] of ARCHIVE_KINDS) {
    const left = (a.stored[key] ?? []).filter((r) => r.id !== EDITED_NOTE_ID);
    const right = (b.stored[key] ?? []).filter((r) => r.id !== EDITED_NOTE_ID);
    const intact = canon(left.map((r) => r.id)) === canon(right.map((r) => r.id));
    const byId = new Map(right.map((r) => [r.id, r]));
    const content = intact && left.every((r) => canon(sansFlags(r)) === canon(sansFlags(byId.get(r.id))));
    const flagged = left.filter((r) => r.archived === true || r.archivedAt !== undefined);
    const kept = (f) => flagged.filter((r) => byId.get(r.id)?.[f] === r[f]).length;
    rows.push({ kind, records: left.length, intact, content, flagged: flagged.length, archived: kept('archived'), archivedAt: kept('archivedAt') });
  }
  const otherKeys = Object.keys(a.stored).filter((k) => !ARCHIVE_KINDS.some(([, key]) => key === k));
  const topLevel = otherKeys.filter((k) => canon(a.stored[k]) !== canon(b.stored[k]));
  return { rows, topLevel, images: canon(a.images) === canon(b.images) };
}
