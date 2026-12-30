import { describe, it, expect } from 'vitest';
import { emptyData, normalizeData, nowIso, todoTree, type AppData, type Note, type TodoItem } from './index';
import { describeMergeSummary, mergeAppendWorkspace } from './mergeWorkspace';
import { createNotesLock, decryptBodyWithMaster, encryptBodyWithMaster, unlockMaster } from '../../lib/notesCrypto';

// A FIXED scaffold so `local` and `remote` share identical teams/people ids;
// otherwise `emptyData()`'s random uuids would make every merge append the
// peer's team + self/leader people and pollute the counts under test.
const T = '2024-01-01T00:00:00.000Z';
const TEAM_ID = 'team-fixed';

function baseData(): AppData {
  return {
    version: emptyData().version,
    teams: [{ id: TEAM_ID, name: 'Team', createdAt: T, status: 'active' }],
    people: [
      { id: `__self__${TEAM_ID}`, teamId: TEAM_ID, name: 'Me', isSelf: true, scratchpad: '', createdAt: T },
      { id: `__leader__${TEAM_ID}`, teamId: TEAM_ID, name: 'My leader', scratchpad: '', createdAt: T },
    ],
    items: [],
    notifiedReminderIds: [],
    lastTeamId: TEAM_ID,
    profile: { displayName: 'Me', favoriteTeamIds: [] },
    todoGroups: [],
    todoItems: [],
    notes: [],
    noteGroups: [],
  };
}

function note(id: string, over: Partial<Note> = {}): Note {
  const t = nowIso();
  return {
    id,
    title: `Note ${id}`,
    body: `body ${id}`,
    bodyPlainText: `body ${id}`,
    locked: false,
    pinned: false,
    createdAt: t,
    updatedAt: t,
    ...over,
  };
}

function todo(id: string, over: Partial<TodoItem> = {}): TodoItem {
  const t = nowIso();
  return {
    id,
    groupId: 'g1',
    title: `Todo ${id}`,
    status: 'todo',
    done: false,
    createdAt: t,
    updatedAt: t,
    ...over,
  };
}

describe('mergeAppendWorkspace', () => {
  it('appends remote-only notes and reports a summary', () => {
    const local = { ...baseData(), notes: [note('a')] };
    const remote = { ...baseData(), notes: [note('a'), note('b')] };

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(data.notes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(summary.notes).toBe(1);
    expect(summary.total).toBe(1);
  });

  it('never overwrites a local entity that shares an id (no replace)', () => {
    const local = { ...baseData(), notes: [note('a', { title: 'LOCAL', body: 'local' })] };
    const remote = { ...baseData(), notes: [note('a', { title: 'REMOTE', body: 'remote' })] };

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(data.notes).toHaveLength(1);
    expect(data.notes[0]!.title).toBe('LOCAL');
    expect(summary.total).toBe(0);
  });

  it('is idempotent — merging the result again adds nothing', () => {
    const local = { ...baseData(), notes: [note('a')] };
    const remote = { ...baseData(), notes: [note('b'), note('c')] };

    const first = mergeAppendWorkspace(local, remote);
    const second = mergeAppendWorkspace(first.data, remote);

    expect(first.data.notes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(second.summary.total).toBe(0);
    expect(second.data.notes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
  });

  it('dedupes by content signature even when ids differ', () => {
    const local = { ...baseData(), notes: [note('local-1', { title: 'Same', body: 'x', bodyPlainText: 'x' })] };
    const remote = { ...baseData(), notes: [note('remote-1', { title: 'Same', body: 'x', bodyPlainText: 'x' })] };

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(data.notes).toHaveLength(1);
    expect(summary.notes).toBe(0);
  });

  it('does not delete local items missing from remote (additive only)', () => {
    const local = { ...baseData(), notes: [note('a'), note('b')] };
    const remote = { ...baseData(), notes: [note('a')] };

    const { data } = mergeAppendWorkspace(local, remote);

    expect(data.notes.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('appends todos with their planning flags intact', () => {
    const local = { ...baseData(), todoGroups: [], todoItems: [] };
    const remote = {
      ...baseData(),
      todoItems: [todo('t1', { planInHub: true, planImportant: true, planFocusToday: true })],
    };

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(summary.todoItems).toBe(1);
    expect(data.todoItems[0]!.planInHub).toBe(true);
    expect(data.todoItems[0]!.planImportant).toBe(true);
    expect(data.todoItems[0]!.planFocusToday).toBe(true);
  });

  it('preserves locked-note ciphers and attachment refs on import', () => {
    const lockedRemote = note('locked-1', {
      locked: true,
      body: '',
      bodyPlainText: undefined,
      cipher: { ivB64: 'iv', cipherB64: 'cipher' },
      lockedBodySignature: 'sig',
      attachmentRefs: ['att-1', 'att-2'],
    });
    const local = baseData();
    const remote = { ...baseData(), notes: [lockedRemote] };

    const { data } = mergeAppendWorkspace(local, remote);

    expect(data.notes[0]!.locked).toBe(true);
    expect(data.notes[0]!.cipher).toEqual({ ivB64: 'iv', cipherB64: 'cipher' });
    expect(data.notes[0]!.attachmentRefs).toEqual(['att-1', 'att-2']);
  });

  it('keeps local singletons (profile / lastTeamId) and ignores remote ones', () => {
    const local = { ...baseData(), lastTeamId: 'local-team', profile: { displayName: 'Local Me', favoriteTeamIds: [] } };
    const remote = {
      ...baseData(),
      lastTeamId: 'remote-team',
      profile: { displayName: 'Remote Me', favoriteTeamIds: [] },
    };

    const { data } = mergeAppendWorkspace(local, remote);

    expect(data.lastTeamId).toBe('local-team');
    expect(data.profile?.displayName).toBe('Local Me');
  });

  it('unions notifiedReminderIds without duplicates', () => {
    const local = { ...baseData(), notifiedReminderIds: ['r1', 'r2'] };
    const remote = { ...baseData(), notifiedReminderIds: ['r2', 'r3'] };

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(data.notifiedReminderIds).toEqual(['r1', 'r2', 'r3']);
    expect(summary.notifiedReminderIds).toBe(1);
  });

  it('does not mutate the input workspaces', () => {
    const local = { ...baseData(), notes: [note('a')] };
    const remote = { ...baseData(), notes: [note('b')] };
    const localNotesRef = local.notes;

    mergeAppendWorkspace(local, remote);

    expect(local.notes).toBe(localNotesRef);
    expect(local.notes).toHaveLength(1);
  });

  it('describes an empty merge and a populated one', () => {
    expect(describeMergeSummary({
      notes: 0, noteGroups: 0, todoItems: 0, todoGroups: 0, noteTodoLinks: 0, labels: 0,
      items: 0, people: 0, teams: 0,
      notifiedReminderIds: 0, total: 0, skippedLockedNotes: 0,
    })).toMatch(/up to date/i);

    expect(describeMergeSummary({
      notes: 2, noteGroups: 0, todoItems: 1, todoGroups: 0, noteTodoLinks: 0, labels: 0,
      items: 0, people: 0, teams: 0,
      notifiedReminderIds: 0, total: 3, skippedLockedNotes: 0,
    })).toBe('Imported 2 notes, 1 to-do.');

    expect(describeMergeSummary({
      notes: 0, noteGroups: 0, todoItems: 0, todoGroups: 0, noteTodoLinks: 2, labels: 0,
      items: 0, people: 0, teams: 0,
      notifiedReminderIds: 0, total: 2, skippedLockedNotes: 0,
    })).toBe('Imported 2 links.');
  });

  it('appends remote-only noteTodoLinks by noteId+todoId without touching notes/todos', () => {
    const local = {
      ...baseData(),
      notes: [note('n1')],
      todoItems: [todo('t1')],
      noteTodoLinks: [
        { id: 'l-local', noteId: 'n1', todoId: 't1', createdAt: T },
      ],
    };
    const remote = {
      ...baseData(),
      notes: [note('n1'), note('n2')],
      todoItems: [todo('t1'), todo('t2')],
      noteTodoLinks: [
        { id: 'l-dup', noteId: 'n1', todoId: 't1', createdAt: T },
        { id: 'l-new', noteId: 'n2', todoId: 't2', createdAt: T },
      ],
    };
    const { data, summary } = mergeAppendWorkspace(local, remote);
    expect(data.notes.map((n) => n.id)).toEqual(['n1', 'n2']);
    expect(data.todoItems.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(data.noteTodoLinks).toHaveLength(2);
    expect(data.noteTodoLinks?.[0]).toMatchObject({ id: 'l-local', noteId: 'n1', todoId: 't1' });
    expect(data.noteTodoLinks?.[1]).toMatchObject({ noteId: 'n2', todoId: 't2' });
    expect(summary.noteTodoLinks).toBe(1);
  });
});

describe('mergeAppendWorkspace: locked notes travel with their lock (rule 6)', () => {
  const PASS_A = 'passphrase-A-long';
  const PASS_B = 'passphrase-B-long';

  async function lockedWorkspace(passphrase: string, noteId: string, secret: string): Promise<AppData> {
    const { lock, masterKey } = await createNotesLock(passphrase);
    const cipher = await encryptBodyWithMaster(masterKey, secret);
    return {
      ...baseData(),
      notesLock: lock,
      notes: [note(noteId, { locked: true, body: '', bodyPlainText: undefined, cipher }), note(`${noteId}-open`)],
      noteTodoLinks: [{ id: `l-${noteId}`, noteId, todoId: 't-x', createdAt: T }],
    };
  }

  const snapshot = (d: AppData): string => JSON.stringify(d);

  it('adopts the incoming lock when this device has none, and the note unlocks after normalisation', async () => {
    const local = { ...baseData(), notes: [note('mine')] };
    const before = snapshot(local);
    const remote = await lockedWorkspace(PASS_A, 'secret-1', 'remote secret body');

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(snapshot(local)).toBe(before);
    expect(data.notes.slice(0, 1)).toEqual(local.notes);
    expect(data.notesLock).toEqual(remote.notesLock);
    expect(summary.skippedLockedNotes).toBe(0);
    expect(summary.notes).toBe(2);

    const normalized = normalizeData(JSON.parse(JSON.stringify(data)));
    expect(normalized.notesLock).toEqual(remote.notesLock);
    const imported = normalized.notes.find((n) => n.id === 'secret-1')!;
    const key = await unlockMaster(PASS_A, normalized.notesLock!);
    expect(key).not.toBeNull();
    expect(await decryptBodyWithMaster(key!, imported.cipher!)).toBe('remote secret body');
  });

  it('adopts the incoming lock with its recovery envelope as is, even one made for another account', async () => {
    const remote = await lockedWorkspace(PASS_A, 'secret-r', 'x');
    const foreign = { ...remote, notesLock: { ...remote.notesLock!, recovery: { saltB64: 's', ivB64: 'i', cipherB64: 'c', accountId: 'other-account' } } };

    const { data } = mergeAppendWorkspace({ ...baseData(), notes: [] }, foreign);

    // Kept on purpose: without it "Forgot passphrase?" would go straight to the delete-and-reset dialog.
    expect(data.notesLock).toEqual(foreign.notesLock);
  });

  it('dedupes the same locked note under another id even when only one side carries the in-memory signature', async () => {
    const remote = await lockedWorkspace(PASS_A, 'secret-d', 'same body');
    const inMemory = { ...remote.notes[0]!, id: 'secret-d-local', lockedBodySignature: '{"text":"same body"}' };
    const local = { ...baseData(), notesLock: remote.notesLock, notes: [inMemory] };

    const { data, summary } = mergeAppendWorkspace(local, { ...remote, notes: [remote.notes[0]!] });

    expect(summary.notes).toBe(0);
    expect(data.notes.map((n) => n.id)).toEqual(['secret-d-local']);
  });

  it('does not adopt a lock when no locked note is appended', async () => {
    const remote = await lockedWorkspace(PASS_A, 'secret-1', 'x');
    const local = { ...baseData(), notes: [...remote.notes] };

    const { data } = mergeAppendWorkspace(local, remote);

    expect(data.notesLock).toBeUndefined();
  });

  it('appends locked notes when both sides share the same lock', async () => {
    const remote = await lockedWorkspace(PASS_A, 'secret-2', 'shared lock body');
    const local = { ...baseData(), notesLock: remote.notesLock, notes: [note('mine')] };
    const before = snapshot(local);

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(snapshot(local)).toBe(before);
    expect(data.notes.map((n) => n.id)).toEqual(['mine', 'secret-2', 'secret-2-open']);
    expect(data.notesLock).toBe(local.notesLock);
    expect(summary.skippedLockedNotes).toBe(0);
  });

  it('skips and counts incoming locked notes under a different lock, keeps the local lock, appends the rest', async () => {
    const localLocked = await lockedWorkspace(PASS_B, 'local-secret', 'local body');
    const local = { ...localLocked, noteTodoLinks: [] };
    const before = snapshot(local);
    const remote = await lockedWorkspace(PASS_A, 'secret-3', 'other lock body');

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(snapshot(local)).toBe(before);
    expect(data.notes.slice(0, local.notes.length)).toEqual(local.notes);
    expect(data.notes.map((n) => n.id)).toEqual(['local-secret', 'local-secret-open', 'secret-3-open']);
    expect(data.notesLock).toEqual(local.notesLock);
    expect(data.noteTodoLinks).toEqual([]);
    expect(summary.notes).toBe(1);
    expect(summary.skippedLockedNotes).toBe(1);
    expect(describeMergeSummary(summary)).toMatch(/1 locked note was not added.*export again, or choose Replace/);

    const key = await unlockMaster(PASS_B, data.notesLock!);
    expect(await decryptBodyWithMaster(key!, data.notes[0]!.cipher!)).toBe('local body');
  });

  it('treats an incoming locked note without any lock as not openable here when this device has a lock', async () => {
    const local = await lockedWorkspace(PASS_B, 'local-secret', 'local body');
    const remote: AppData = {
      ...baseData(),
      notes: [note('orphan', { locked: true, body: '', bodyPlainText: undefined, cipher: { ivB64: 'iv', cipherB64: 'c' } })],
    };

    const { data, summary } = mergeAppendWorkspace(local, remote);

    expect(data.notes.map((n) => n.id)).not.toContain('orphan');
    expect(summary.skippedLockedNotes).toBe(1);
    expect(summary.total).toBe(0);
    expect(describeMergeSummary(summary)).toMatch(/^Nothing else to import\. 1 locked note was not added/);
  });
});

describe('agent access after "Add"', () => {
  it("keeps this device's own stamp, so an added backup can neither confirm nor close agent access", () => {
    const local = { ...emptyData(), agentAccessStamp: 'here' };
    expect(mergeAppendWorkspace(local, { ...emptyData(), agentAccessStamp: 'there' }).data.agentAccessStamp).toBe('here');
    expect(mergeAppendWorkspace(emptyData(), { ...emptyData(), agentAccessStamp: 'there' }).data.agentAccessStamp).toBeUndefined();
  });
});

describe('sub-tasks in a merge', () => {
  const lists = { todoGroups: [{ id: 'g1', name: 'A', sortOrder: 0, createdAt: T }, { id: 'g2', name: 'B', sortOrder: 1, createdAt: T }] };
  const plain = (id: string, title: string, over: Partial<TodoItem> = {}) => todo(id, { title, body: undefined, bodyPlainText: undefined, groupId: 'g1', ...over });

  it('keeps a sub-task whose title exists under another parent', () => {
    const local = { ...baseData(), ...lists, todoItems: [plain('a', 'Feature A'), plain('a1', 'Tests', { parentId: 'a' })] };
    const remote = { ...baseData(), ...lists, todoItems: [plain('b', 'Feature B'), plain('b1', 'Tests', { parentId: 'b' })] };
    const { data, summary } = mergeAppendWorkspace(local, remote);
    expect(summary.todoItems).toBe(2);
    expect(todoTree(data.todoItems).parentOf.get('b1')).toBe('b');
    expect(mergeAppendWorkspace(data, remote).summary.todoItems).toBe(0);
  });

  it('puts incoming sub-tasks under the parent that is here under another id, in its list', () => {
    const local = { ...baseData(), ...lists, todoItems: [plain('mine', 'Feature', { groupId: 'g2' })] };
    // Sub-tasks first: the order in the file does not matter.
    const remote = { ...baseData(), ...lists, todoItems: [plain('s', 'Step', { parentId: 'theirs' }), plain('theirs', 'Feature')] };
    const { data } = mergeAppendWorkspace(local, remote);
    expect(data.todoItems.map((x) => x.id)).toEqual(['mine', 's']);
    expect(todoTree(data.todoItems).parentOf.get('s')).toBe('mine');
    expect(mergeAppendWorkspace(data, remote).summary.todoItems).toBe(0);
  });
});

describe('labels in a merge', () => {
  const label = (id: string, name: string, color = 'blue') => ({ id, name, color, createdAt: T, updatedAt: T });

  it('brings the labels of the notes and tasks it adds, and one of the same name is the one that is there', () => {
    const local: AppData = { ...baseData(), labels: [label('here', 'Baskı', 'pink')], notes: [note('mine', { labelIds: ['here'] })] };
    const remote: AppData = {
      ...baseData(),
      labels: [label('there', 'BASKI'), label('new', 'Fikir'), label('unused', 'Ada')],
      notes: [note('mine', { labelIds: ['new'] }), note('theirs', { labelIds: ['there', 'new', 'dangling'] })],
      todoGroups: [{ id: 'g1', name: 'G', sortOrder: 0, createdAt: T } as never],
      todoItems: [todo('t', { labelIds: ['there'] })],
    };
    const { data, summary } = mergeAppendWorkspace(local, remote);
    expect(data.labels!.map((l) => [l.id, l.name, l.color])).toEqual([['here', 'Baskı', 'pink'], ['new', 'Fikir', 'blue'], ['unused', 'Ada', 'blue']]);
    expect(data.notes.map((n) => [n.id, n.labelIds])).toEqual([['mine', ['here']], ['theirs', ['here', 'new', 'dangling']]]);
    expect(data.todoItems[0]!.labelIds).toEqual(['here']);
    expect(summary.labels).toBe(2);
    expect(describeMergeSummary(summary)).toContain('2 labels');
    const again = mergeAppendWorkspace(data, remote);
    expect(again.data.labels).toEqual(data.labels);
    expect(again.summary.total).toBe(0);
  });

  it('works with a side that has no labels', () => {
    const plain = { ...baseData(), notes: [note('a')] };
    const labelled = { ...baseData(), labels: [label('l', 'X')], notes: [note('b', { labelIds: ['l'] })] };
    expect(mergeAppendWorkspace(plain, labelled).data.labels).toHaveLength(1);
    expect(mergeAppendWorkspace(labelled, plain).data.labels).toHaveLength(1);
    expect(mergeAppendWorkspace(plain, { ...baseData(), notes: [note('c')] }).data).not.toHaveProperty('labels');
  });
});
