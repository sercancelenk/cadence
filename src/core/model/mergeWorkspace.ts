/**
 * Additive, one-shot workspace merge ("import missing items from another
 * device") — the engine behind Settings → "Import items from paired device".
 *
 * Why this exists
 * ===============
 *
 * The steady-state sync (`useSyncAutoSync` / `runSyncCycle`) is a
 * whole-workspace SNAPSHOT REPLACE: a pull calls `replaceAll(remote)` and the
 * local document is overwritten. That converges two devices onto one shared
 * snapshot, but it is last-writer-wins at the document level — if a desktop
 * and a phone each created different notes while apart, replacing one with the
 * other drops the divergent items.
 *
 * This module implements the opposite, user-initiated operation: take the
 * peer's snapshot and APPEND only the entities this device does not already
 * have, never replacing, mutating or deleting anything that is already local.
 * Running it twice is a no-op (idempotent), so it is safe to repeat.
 *
 * Design contract (locked down by mergeWorkspace.test.ts)
 * ======================================================
 *
 *   1. ADDITIVE ONLY. Every local entity survives untouched. We only ever
 *      push NEW entities onto the end of each collection.
 *   2. NO OVERWRITE. If a remote entity shares an `id` with a local one, the
 *      LOCAL copy is kept verbatim and the remote copy is ignored. "Never
 *      replace" — even when the remote looks newer.
 *   3. DEDUPE BY CONTENT. For content entities (notes, todos, team items) a
 *      stable content signature is also checked, so the same logical item
 *      created independently on both devices (different `id`s, identical
 *      content) is not imported as a near-duplicate.
 *   4. NO DELETES. Tombstones do not exist in the model; a delete on one
 *      device has no effect on the other. Re-importing can resurrect a locally
 *      deleted item — that is the documented, accepted trade-off of an
 *      append-only transfer.
 *   5. SINGLETONS ARE LOCAL. Workspace-level config (`profile`, `aiSettings`,
 *      `notesLock`, `utilityDocument`, …, `lastTeamId`) is NEVER replaced by the
 *      remote — overwriting it could change the active team or, worse, swap a
 *      notes passphrase verifier and lock the user out. Only list collections
 *      are appended to, with one narrow exception for `notesLock` (rule 6).
 *   6. LOCKED NOTES TRAVEL WITH THEIR LOCK. A locked note can only be opened
 *      with the `notesLock` (salt + verifier) it was encrypted under.
 *      - Local has NO lock and at least one incoming locked note is appended:
 *        the incoming `notesLock` is adopted. Nobody can be locked out, because
 *        there was no local lock to lose.
 *      - Local HAS a lock: it is never replaced. Incoming locked notes are
 *        appended only when the incoming lock is the same lock (same salt and
 *        verifier). Otherwise they are NOT appended (they could never be opened
 *        here) and `summary.skippedLockedNotes` counts them; links to them are
 *        not appended either. Everything else merges as usual.
 *      Local data is never touched in either case. The adopted lock survives
 *      `normalizeData`'s orphan-lock cleanup because a locked note came with it.
 *
 * The result is a structural union. The caller is expected to feed it to
 * `replaceAll`, which runs `normalizeData` to re-assert model invariants
 * (group reassignment, self/leader scaffolding, forward-compat extras). This
 * function deliberately does NOT normalise, so it stays pure and its output is
 * deterministic for tests.
 */

import { t, tn } from '../../lib/i18n';
import { labelNameKey } from './labels';
import { todoTree } from './todoTree';
import type {
  AppData,
  Item,
  Note,
  NoteGroup,
  NoteTodoLink,
  NotesLock,
  Label,
  Person,
  Team,
  TodoGroup,
  TodoItem,
} from './index';

/** Per-collection count of entities appended from the remote workspace. */
export interface MergeAppendSummary {
  notes: number;
  noteGroups: number;
  todoItems: number;
  todoGroups: number;
  noteTodoLinks: number;
  items: number;
  people: number;
  teams: number;
  notifiedReminderIds: number;
  labels: number;
  /** Sum of every appended entity — the single number to show the user. */
  total: number;
  /**
   * Incoming locked notes NOT appended because this device already has a
   * different Notes passphrase lock (rule 6). Not part of `total`.
   */
  skippedLockedNotes: number;
}

export interface MergeAppendResult {
  data: AppData;
  summary: MergeAppendSummary;
}

const SEP = '\u0000';

/**
 * Stable content fingerprint for a note. Excludes volatile/identity fields
 * (`id`, timestamps, sort order, pin state) so the SAME note that lives on
 * two devices dedupes even when the ids diverged. Locked notes have no
 * plaintext to hash, so they compare by ciphertext only. The in-memory
 * `lockedBodySignature` is deliberately ignored: a file copy never carries it,
 * so mixing the two keys would let the same note slip through as a duplicate.
 */
function noteSignature(n: Note): string {
  const body = n.locked ? (n.cipher?.cipherB64 ?? '') : (n.bodyPlainText ?? n.body ?? '');
  return ['note', (n.title ?? '').trim(), n.locked ? '1' : '0', body.trim()].join(SEP);
}

/** Content fingerprint for a personal to-do. Planning flags ride on the item
 *  itself and are intentionally not part of identity. */
function todoSignature(t: TodoItem): string {
  const body = t.bodyPlainText ?? t.body ?? '';
  return ['todo', (t.title ?? '').trim(), body.trim(), t.status, t.dueAt ?? ''].join(SEP);
}

/** Content fingerprint for a team item (task / note / goal / feedback / document). */
function itemSignature(it: Item): string {
  return ['item', it.kind, it.personId, (it.title ?? '').trim(), (it.body ?? '').trim(), it.dueAt ?? ''].join(
    SEP,
  );
}

/**
 * Append entities from `remote` that are absent in `local`, judged first by
 * `id` (never re-add or overwrite a known id) and then by an optional content
 * `signature` (skip independently-created duplicates). Local order and
 * contents are preserved exactly; new entities are appended in remote order.
 */
function appendMissing<T>(
  local: readonly T[],
  remote: readonly T[],
  idOf: (item: T) => string,
  signatureOf?: (item: T) => string,
): { merged: T[]; added: number } {
  const seenIds = new Set<string>();
  const seenSigs = new Set<string>();
  for (const item of local) {
    seenIds.add(idOf(item));
    if (signatureOf) seenSigs.add(signatureOf(item));
  }
  const merged = [...local];
  let added = 0;
  for (const item of remote) {
    const id = idOf(item);
    if (seenIds.has(id)) continue;
    if (signatureOf) {
      const sig = signatureOf(item);
      if (seenSigs.has(sig)) continue;
      seenSigs.add(sig);
    }
    seenIds.add(id);
    merged.push(item);
    added += 1;
  }
  return { merged, added };
}

/**
 * Personal to-dos, parents first. A parent that is here already under another id (same content) takes the incoming
 * sub-tasks: their `parentId` and list are pointed at it, otherwise they would arrive as loose tasks. The parent is part
 * of a sub-task's identity, so "Write tests" under one task is no duplicate of "Write tests" under another.
 */
function appendTodos(local: readonly TodoItem[], remote: readonly TodoItem[]): { merged: TodoItem[]; added: number } {
  const localParents = todoTree(local).parentOf;
  const remoteParents = todoTree(remote).parentOf;
  const signature = (t: TodoItem, parent: string | undefined) => (parent ? [todoSignature(t), parent].join(SEP) : todoSignature(t));
  const byId = new Map(local.map((t) => [t.id, t]));
  const bySignature = new Map<string, TodoItem>();
  for (const t of local) {
    const sig = signature(t, localParents.get(t.id));
    if (!bySignature.has(sig)) bySignature.set(sig, t);
  }
  const accepted = new Map<string, TodoItem>();
  /** Incoming parent id → the task that stands for it here. */
  const standsFor = new Map<string, TodoItem>();
  const take = (t: TodoItem, parent: string | undefined) => {
    const known = byId.get(t.id);
    if (known) return void standsFor.set(t.id, known);
    const sig = signature(t, parent);
    const twin = bySignature.get(sig);
    if (twin) return void standsFor.set(t.id, twin);
    byId.set(t.id, t);
    bySignature.set(sig, t);
    accepted.set(t.id, t);
    standsFor.set(t.id, t);
  };
  for (const t of remote) if (!remoteParents.has(t.id)) take(t, undefined);
  for (const t of remote) {
    const parentId = remoteParents.get(t.id);
    if (!parentId) continue;
    const parent = standsFor.get(parentId);
    const at = parent && parent.id !== parentId ? { ...t, parentId: parent.id, groupId: parent.groupId } : t;
    take(at, parent?.id ?? parentId);
  }
  const appended = remote.flatMap((t) => accepted.get(t.id) ?? []);
  return { merged: [...local, ...new Map(appended.map((t) => [t.id, t])).values()], added: accepted.size };
}

/**
 * Labels by id, then by name: a label this device has under another id stands for the incoming one, and `standsFor` says
 * which, so the notes and tasks that come along point at it. The local label keeps its name and colour.
 */
function appendLabels(local: readonly Label[], remote: readonly Label[]): { merged: Label[]; added: number; standsFor: Map<string, string> } {
  const ids = new Set(local.map((l) => l.id));
  const byName = new Map<string, string>();
  for (const l of local) if (!byName.has(labelNameKey(l.name))) byName.set(labelNameKey(l.name), l.id);
  const merged = [...local];
  const standsFor = new Map<string, string>();
  for (const l of remote) {
    if (ids.has(l.id)) continue;
    const twin = byName.get(labelNameKey(l.name));
    if (twin !== undefined) {
      standsFor.set(l.id, twin);
      continue;
    }
    ids.add(l.id);
    byName.set(labelNameKey(l.name), l.id);
    merged.push(l);
  }
  return { merged, added: merged.length - local.length, standsFor };
}

/** Only records that come in are pointed at the labels of this device; local ones stay as they are. */
function withLocalLabels<T extends { labelIds?: string[] }>(records: readonly T[], standsFor: ReadonlyMap<string, string>): readonly T[] {
  if (standsFor.size === 0) return records;
  return records.map((r) =>
    r.labelIds?.some((id) => standsFor.has(id)) ? { ...r, labelIds: [...new Set(r.labelIds.map((id) => standsFor.get(id) ?? id))] } : r,
  );
}

/** Same lock = same master-key salt and the same verifier; the recovery envelope may differ. */
function sameNotesLock(a: NotesLock, b: NotesLock): boolean {
  return (
    a.saltB64 === b.saltB64 &&
    a.verifierIvB64 === b.verifierIvB64 &&
    a.verifierCipherB64 === b.verifierCipherB64
  );
}

/** Union two id-less string lists (e.g. `notifiedReminderIds`) additively. */
function appendMissingStrings(
  local: readonly string[],
  remote: readonly string[],
): { merged: string[]; added: number } {
  const seen = new Set(local);
  const merged = [...local];
  let added = 0;
  for (const value of remote) {
    if (seen.has(value)) continue;
    seen.add(value);
    merged.push(value);
    added += 1;
  }
  return { merged, added };
}

/**
 * Merge `remote` into `local` additively and return the new workspace plus a
 * summary of what was appended. Pure: neither argument is mutated.
 *
 * Groups, people and teams are deduped by `id` ONLY (not by name): when the
 * two devices share a workspace their ids already match, and when they do not
 * we would rather keep two same-named lists than risk re-pointing imported
 * items at the wrong group. Content entities also dedupe by signature.
 */
export function mergeAppendWorkspace(local: AppData, remote: AppData): MergeAppendResult {
  const idOf = (x: { id: string }): string => x.id;

  const labels = appendLabels(local.labels ?? [], remote.labels ?? []);
  const localNotes = local.notes ?? [];
  const notesAll = appendMissing<Note>(localNotes, withLocalLabels(remote.notes ?? [], labels.standsFor), idOf, noteSignature);
  const appendedNotes = notesAll.merged.slice(localNotes.length);
  const appendedLocked = appendedNotes.some((n) => n.locked);
  // Rule 6: with a local lock, incoming locked notes come only if they share it.
  const rejectIncomingLocked =
    local.notesLock !== undefined &&
    appendedLocked &&
    (remote.notesLock === undefined || !sameNotesLock(local.notesLock, remote.notesLock));
  const skippedNoteIds = new Set(
    rejectIncomingLocked ? appendedNotes.filter((n) => n.locked).map((n) => n.id) : [],
  );
  const notes = rejectIncomingLocked
    ? {
        merged: [...localNotes, ...appendedNotes.filter((n) => !skippedNoteIds.has(n.id))],
        added: notesAll.added - skippedNoteIds.size,
      }
    : notesAll;
  const adoptRemoteLock =
    local.notesLock === undefined && remote.notesLock !== undefined && appendedLocked;
  const noteGroups = appendMissing<NoteGroup>(local.noteGroups ?? [], remote.noteGroups ?? [], idOf);
  const todoItems = appendTodos(local.todoItems ?? [], withLocalLabels(remote.todoItems ?? [], labels.standsFor));
  const todoGroups = appendMissing<TodoGroup>(local.todoGroups ?? [], remote.todoGroups ?? [], idOf);
  const items = appendMissing<Item>(local.items ?? [], remote.items ?? [], idOf, itemSignature);
  const people = appendMissing<Person>(local.people ?? [], remote.people ?? [], idOf);
  const teams = appendMissing<Team>(local.teams ?? [], remote.teams ?? [], idOf);
  const notified = appendMissingStrings(
    local.notifiedReminderIds ?? [],
    remote.notifiedReminderIds ?? [],
  );
  // Links are identity = (noteId, todoId). Deduping by link `id` alone would
  // re-import the same pair after independently-created link rows.
  const noteTodoLinks = appendMissing<NoteTodoLink>(
    local.noteTodoLinks ?? [],
    (remote.noteTodoLinks ?? []).filter((l) => !skippedNoteIds.has(l.noteId)),
    (l) => `${l.noteId}\0${l.todoId}`,
  );

  const summary: MergeAppendSummary = {
    notes: notes.added,
    noteGroups: noteGroups.added,
    todoItems: todoItems.added,
    todoGroups: todoGroups.added,
    noteTodoLinks: noteTodoLinks.added,
    items: items.added,
    people: people.added,
    teams: teams.added,
    notifiedReminderIds: notified.added,
    labels: labels.added,
    total:
      notes.added +
      noteGroups.added +
      todoItems.added +
      todoGroups.added +
      noteTodoLinks.added +
      items.added +
      people.added +
      teams.added +
      notified.added +
      labels.added,
    skippedLockedNotes: skippedNoteIds.size,
  };

  // Singletons (profile, aiSettings, notesLock, utility*, lastTeamId, version)
  // are taken from LOCAL via the spread — the remote copies are intentionally
  // discarded so an import can never change this device's config or lock it.
  // The only exception is adopting a lock where there was none (rule 6).
  const data: AppData = {
    ...local,
    ...(adoptRemoteLock ? { notesLock: remote.notesLock } : {}),
    teams: teams.merged,
    people: people.merged,
    items: items.merged,
    notifiedReminderIds: notified.merged,
    todoGroups: todoGroups.merged,
    todoItems: todoItems.merged,
    notes: notes.merged,
    noteGroups: noteGroups.merged,
    noteTodoLinks: noteTodoLinks.merged,
    ...(labels.added ? { labels: labels.merged } : {}),
  };

  return { data, summary };
}

/** Compact one-line description for toasts / logs ("Added 3 notes, 2 to-dos"). */
export function describeMergeSummary(summary: MergeAppendSummary): string {
  const skipped = describeSkippedLockedNotes(summary.skippedLockedNotes);
  if (summary.total === 0) {
    return skipped ? t('Nothing else to import. {skipped}', { skipped }) : t('Already up to date — nothing new to import.');
  }
  const parts: string[] = [];
  const push = (n: number, text: string): void => {
    if (n > 0) parts.push(text);
  };
  push(summary.notes, tn(summary.notes, '{n} note', '{n} notes'));
  push(summary.todoItems, tn(summary.todoItems, '{n} to-do', '{n} to-dos'));
  push(summary.items, tn(summary.items, '{n} team item', '{n} team items'));
  push(summary.noteTodoLinks, tn(summary.noteTodoLinks, '{n} link', '{n} links'));
  const lists = summary.noteGroups + summary.todoGroups;
  push(lists, tn(lists, '{n} list', '{n} lists'));
  push(summary.labels, tn(summary.labels, '{n} label', '{n} labels'));
  push(summary.people, tn(summary.people, '{n} person', '{n} people'));
  push(summary.teams, tn(summary.teams, '{n} team', '{n} teams'));
  const lead = t('Imported {list}.', { list: parts.join(', ') });
  return skipped ? `${lead} ${skipped}` : lead;
}

function describeSkippedLockedNotes(n: number): string {
  if (n <= 0) return '';
  if (n === 1) {
    return t(
      '1 locked note was not added: it uses a different Notes passphrase than this device, so it could not be opened here. To bring it over, unlock it on the other device and export again, or choose Replace.',
    );
  }
  return t(
    '{n} locked notes were not added: they use a different Notes passphrase than this device, so they could not be opened here. To bring them over, unlock them on the other device and export again, or choose Replace.',
    { n },
  );
}
