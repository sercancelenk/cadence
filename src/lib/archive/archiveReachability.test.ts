/**
 * The Notes sidebar no longer shows archived notes or lists. This pins that
 * everything it used to show there is reachable from the Archive page: listed
 * directly, or listed once the archived list around it has been restored.
 */
import { describe, expect, it } from 'vitest';
import { patchNote, updateNoteGroup } from '../../core/actions';
import { emptyData, type AppData, type Note, type NoteGroup } from '../../core/model';
import { filterActiveNotes } from '../../features/notes/notePreferences';
import { buildArchiveIndex } from './archiveIndex';
import { listArchiveEntries } from './archiveCategories';

const TS = '2026-01-01T00:00:00.000Z';
const AT = '2026-02-02T00:00:00.000Z';

const note = (id: string, over: Partial<Note> = {}): Note => ({
  id, title: id, body: '', locked: false, createdAt: TS, updatedAt: TS, ...over,
});
const list = (id: string, over: Partial<NoteGroup> = {}): NoteGroup => ({ id, name: id, sortOrder: 0, createdAt: TS, ...over });
const build = (over: Partial<AppData>): AppData => ({ ...emptyData(), ...over });

const notesCategory = (d: AppData) => listArchiveEntries(buildArchiveIndex(d), 'notes', '');
const keys = (d: AppData) => notesCategory(d).map((e) => `${e.kind}:${e.id}`).sort();

/**
 * Restore through the same actions `useArchiveRestore` calls for the two note
 * kinds: `patchNote(id, { archived: false })` and
 * `updateNoteGroup(id, { archived: false })`.
 */
function restore(d: AppData, kind: string, id: string): AppData {
  return kind === 'note'
    ? patchNote(d, id, { archived: false })
    : updateNoteGroup(d, id, { archived: false });
}

/** What the Notes sidebar hides, computed the way the Notes page does. */
const hiddenFromSidebar = (d: AppData): string[] => {
  const shown = new Set(filterActiveNotes(d.notes, d.noteGroups).map((n) => n.id));
  return d.notes.filter((n) => !shown.has(n.id)).map((n) => n.id).sort();
};

/** Everything a restore must leave exactly as it was: all but the archive stamp. */
const withoutStamp = <T extends { archived?: boolean; archivedAt?: string }>(r: T) => {
  const { archived: _a, archivedAt: _t, ...rest } = r;
  return rest;
};

/**
 * Restores whatever the Archive lists until it lists nothing, returning every
 * record that was ever offered. Each restore clears at least one flag, so more
 * rounds than records means a stuck state.
 */
function drain(d: AppData): { offered: Set<string>; end: AppData } {
  const offered = new Set<string>();
  const maxRounds = d.notes.length + d.noteGroups.length + 1;
  let cur = d;
  for (let i = 0; i <= maxRounds; i += 1) {
    const entries = notesCategory(cur);
    if (entries.length === 0) {
      assertRestoreLeftContentAlone(d, cur);
      return { offered, end: cur };
    }
    for (const e of entries) offered.add(`${e.kind}:${e.id}`);
    cur = restore(cur, entries[0]!.kind, entries[0]!.id);
  }
  throw new Error('archive never drained');
}

/** Restoring changes archive flags only: no record is lost, added, moved, edited, unlocked or unpinned. */
function assertRestoreLeftContentAlone(before: AppData, after: AppData) {
  expect(after.notes.map((n) => n.id)).toEqual(before.notes.map((n) => n.id));
  expect(after.noteGroups.map((g) => g.id)).toEqual(before.noteGroups.map((g) => g.id));
  expect(after.notes.map(withoutStamp)).toEqual(before.notes.map(withoutStamp));
  expect(after.noteGroups.map(withoutStamp)).toEqual(before.noteGroups.map(withoutStamp));
}

describe('every archived note and list is reachable from the Archive page', () => {
  it('lists directly archived notes, locked and pinned ones included', () => {
    const d = build({
      notes: [
        note('plain', { archived: true, archivedAt: AT }),
        note('locked', { archived: true, locked: true }),
        note('pinned', { archived: true, pinned: true }),
        note('inList', { archived: true, groupId: 'live' }),
        note('active'),
      ],
      noteGroups: [list('live')],
    });
    expect(keys(d)).toEqual(['note:inList', 'note:locked', 'note:pinned', 'note:plain']);
  });

  it('lists an archived list and a nested archived list once, and restores them', () => {
    const d = build({
      noteGroups: [
        list('top', { archived: true }),
        list('child', { parentId: 'top', archived: true }),
        list('lone', { archived: true }),
        list('grandchild', { parentId: 'child' }),
      ],
      notes: [note('deep', { groupId: 'grandchild' })],
    });
    expect(keys(d)).toEqual(['noteList:lone', 'noteList:top']);
    const { offered, end } = drain(d);
    // The nested list surfaces as its own entry once its parent is restored.
    expect([...offered].sort()).toEqual(['noteList:child', 'noteList:lone', 'noteList:top']);
    expect(hiddenFromSidebar(end)).toEqual([]);
  });

  it('reaches a note archived only through its list by restoring that list', () => {
    const d = build({
      noteGroups: [list('arch', { archived: true })],
      notes: [note('viaList', { groupId: 'arch' }), note('locked', { groupId: 'arch', locked: true })],
    });
    expect(keys(d)).toEqual(['noteList:arch']);
    const { end } = drain(d);
    expect(hiddenFromSidebar(end)).toEqual([]);
  });

  it('reaches a note with its own flag inside an archived list after the list is restored', () => {
    const d = build({
      noteGroups: [list('arch', { archived: true })],
      notes: [note('both', { groupId: 'arch', archived: true, pinned: true })],
    });
    expect(keys(d)).toEqual(['noteList:arch']);
    const { offered, end } = drain(d);
    expect(offered.has('note:both')).toBe(true);
    expect(end.notes[0]!.archived).not.toBe(true);
    expect(hiddenFromSidebar(end)).toEqual([]);
  });

  it('keeps cyclic, dangling and missing-parent lists reachable', () => {
    const d = build({
      noteGroups: [
        list('a', { parentId: 'b', archived: true }),
        list('b', { parentId: 'a', archived: true }),
        list('c', { parentId: 'gone', archived: true }),
      ],
      notes: [note('orphan', { groupId: 'missing', archived: true })],
    });
    const { offered, end } = drain(d);
    expect([...offered].sort()).toEqual(['note:orphan', 'noteList:a', 'noteList:b', 'noteList:c']);
    expect(end.noteGroups.every((g) => g.archived !== true)).toBe(true);
    expect(hiddenFromSidebar(end)).toEqual([]);
  });

  it('whatever the sidebar hides is exactly what the Archive can surface', () => {
    const d = build({
      noteGroups: [
        list('arch', { archived: true }),
        list('sub', { parentId: 'arch' }),
        list('live'),
        list('liveChild', { parentId: 'live', archived: true }),
      ],
      notes: [
        note('a', { groupId: 'arch' }),
        note('b', { groupId: 'sub', archived: true }),
        note('c', { groupId: 'live', archived: true }),
        note('d', { groupId: 'liveChild' }),
        note('e', { groupId: 'live' }),
        note('f'),
      ],
    });
    expect(hiddenFromSidebar(d)).toEqual(['a', 'b', 'c', 'd']);
    // Draining restores every list and note until the Archive is empty; then
    // nothing is hidden from the sidebar any more, so nothing was stranded.
    const { end } = drain(d);
    expect(hiddenFromSidebar(end)).toEqual([]);
  });
});

describe('restoring through the real actions', () => {
  const rich = (id: string, over: Partial<Note> = {}) =>
    note(id, {
      body: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"${id} body"}]}]}`,
      bodyFormat: 'prosemirror',
      bodyPlainText: `${id} body`,
      attachmentRefs: [`attachment-${id}-0001`],
      sortOrder: 7,
      lastOpenedAt: AT,
      updatedAt: '2026-01-05T00:00:00.000Z',
      ...over,
    });

  it('changes only the archive stamp: id, body, lock, pin, list, attachments and timestamps stay', () => {
    const d = build({
      noteGroups: [list('arch', { archived: true, archivedAt: AT, pinned: true, sortOrder: 3 })],
      notes: [
        rich('direct', { archived: true, archivedAt: AT, pinned: true }),
        rich('viaList', { groupId: 'arch' }),
        rich('locked', { archived: true, archivedAt: AT, locked: true, cipher: { ivB64: 'iv', cipherB64: 'c' }, lockedBodySignature: 'sig' }),
        rich('both', { groupId: 'arch', archived: true, archivedAt: AT }),
      ],
    });
    const { end } = drain(d);
    for (const n of d.notes) {
      const after = end.notes.find((x) => x.id === n.id)!;
      expect(withoutStamp(after)).toEqual(withoutStamp(n));
      expect(after.archived).not.toBe(true);
    }
    expect(end.notes).toHaveLength(d.notes.length);
    expect(end.noteGroups).toHaveLength(d.noteGroups.length);
    expect(withoutStamp(end.noteGroups[0]!)).toEqual(withoutStamp(d.noteGroups[0]!));
    // Lists that are not archived any more keep their note membership.
    expect(end.notes.find((n) => n.id === 'viaList')!.groupId).toBe('arch');
  });

  it('a single restore leaves every other record untouched', () => {
    const d = build({
      noteGroups: [list('arch', { archived: true }), list('other', { archived: true })],
      notes: [rich('x', { archived: true }), rich('y', { archived: true, groupId: 'other' })],
    });
    const one = restore(d, 'note', 'x');
    expect(one.noteGroups).toEqual(d.noteGroups);
    expect(one.notes.find((n) => n.id === 'y')).toEqual(d.notes.find((n) => n.id === 'y'));
    expect(withoutStamp(one.notes.find((n) => n.id === 'x')!)).toEqual(withoutStamp(d.notes.find((n) => n.id === 'x')!));
    expect(one.notes.find((n) => n.id === 'x')!.archived).not.toBe(true);
  });
});

/** Deterministic PRNG so a failing workspace can be replayed from its index. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomWorkspace(seed: number): AppData {
  const rnd = mulberry32(seed);
  const int = (n: number) => Math.floor(rnd() * n);
  const nLists = int(5);
  const nNotes = int(7);
  const listIds = Array.from({ length: nLists }, (_, i) => `L${i}`);
  // A parent is: none, another list (cycles and self-parents possible), or a list that does not exist.
  const parentOf = () => {
    const r = int(5);
    if (r < 2 || nLists === 0) return undefined;
    if (r === 4) return 'ghost';
    return listIds[int(nLists)];
  };
  const noteGroups = listIds.map((id) => list(id, { parentId: parentOf(), archived: rnd() < 0.4 ? true : undefined, sortOrder: int(5) }));
  const notes = Array.from({ length: nNotes }, (_, i) => {
    const r = int(5);
    const groupId = r < 2 || nLists === 0 ? undefined : r === 4 ? 'ghost' : listIds[int(nLists)];
    return note(`N${i}`, {
      groupId,
      archived: rnd() < 0.35 ? true : undefined,
      locked: rnd() < 0.2,
      pinned: rnd() < 0.2 ? true : undefined,
      body: `body ${i}`,
    });
  });
  return build({ noteGroups, notes });
}

describe('property: no note is ever stranded between the sidebar and the Archive', () => {
  const ancestry = (groups: NoteGroup[], id: string | undefined): string[] => {
    const byId = new Map(groups.map((g) => [g.id, g]));
    const seen = new Set<string>();
    for (let cur = id; cur !== undefined && byId.has(cur) && !seen.has(cur); cur = byId.get(cur)!.parentId) seen.add(cur);
    return [...seen];
  };

  it('every note is visible, listed, or inside an archived list whose chain is listed; draining shows them all', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const d = randomWorkspace(seed);
      const where = `workspace seed ${seed}`;
      const visible = new Set(filterActiveNotes(d.notes, d.noteGroups).map((n) => n.id));
      const listedNotes = new Set(notesCategory(d).filter((e) => e.kind === 'note').map((e) => e.id));
      const listedLists = new Set(notesCategory(d).filter((e) => e.kind === 'noteList').map((e) => e.id));
      for (const n of d.notes) {
        if (visible.has(n.id) || listedNotes.has(n.id)) continue;
        const viaListedList = ancestry(d.noteGroups, n.groupId).some((g) => listedLists.has(g));
        expect(viaListedList, `${where}: note ${n.id} is stranded`).toBe(true);
      }

      const { end } = drain(d);
      expect(hiddenFromSidebar(end), `${where}: notes still hidden after draining`).toEqual([]);
    }
  });
});
