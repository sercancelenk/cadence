/**
 * An agent changes a note in a list opened for that: its title, or its text by adding at the end or by changing one
 * phrase (`bodyEdit.ts`). It never rewrites the text as a whole and never deletes a note; tables, pictures and files stay
 * object for object. The rules about hidden values are those of a task's details (`edit.ts`).
 *
 * What the note said is on disk before the change is made, in its version history and for Undo: the main process does both
 * when it is handed the words (`keepWords` in electron/agentAccess/controller.cjs).
 */
import { patchNote } from '../../core/actions';
import type { AppData, Note } from '../../core/model';
import { isNoteEditorOpen } from '../noteEditorBusy';
import { ownTitleOver } from '../noteTitle';
import { plainTextFromBodyFields, type RichTextBodyFields } from '../richTextBody';
import { appendToBody, renameFirstLine, replaceInBody, type BodyFields } from './bodyEdit';
import { bodyOf, FIND_MAX, keepsHidden, phrase, sameBody, WITH_MAX } from './edit';
import { hiddenValues } from './mask';
import { agentScope, mayEditNote, type AgentGrants } from './scope';
import { answer, maskedRecord, recordText } from './view';
import { fail, hasMask, manyLines, oneLine, seenOnly, type AgentWriteContext, type AgentWriteOutcome, type AgentWriteRequest } from './writeCommon';

type NoteEditRequest = Extract<AgentWriteRequest, { tool: 'edit_note' }>;

/** The first line of a text as Cadence shows it: the note's title (features/notes/noteDisplay.ts). */
const firstLine = (fields: BodyFields): string =>
  plainTextFromBodyFields({ ...fields, body: fields.body ?? '' } as RichTextBodyFields).replace(/\r\n/g, '\n').trim().split('\n')[0]!.trim();

/** The title a note has before it gets one (features/notes/notePreferences.ts). */
const UNNAMED = 'New note';

/** A title given when a note was made is cut at 120 characters; its first line is not. */
const isTitleOf = (note: Pick<Note, 'title'>) => (line: string) => line === note.title.trim() || (note.title.length === 120 && line.startsWith(note.title.trim()));

export function editNote(data: AppData, grants: AgentGrants, r: NoteEditRequest, ctx: AgentWriteContext): AgentWriteOutcome {
  if (typeof r.id !== 'string' || typeof r.updatedAt !== 'string') return fail('bad_request');
  if ([r.title, r.appendText, r.replace].every((v) => v === undefined)) return fail('bad_request');
  const title = r.title === undefined ? undefined : oneLine(r.title);
  const append = r.appendText === undefined ? undefined : manyLines(r.appendText);
  const find = r.replace === undefined ? undefined : phrase(r.replace?.find, 1, FIND_MAX);
  const by = r.replace === undefined ? undefined : phrase(seenOnly(r.replace?.with), 0, WITH_MAX);
  if (title === null || append === null || append === '' || find === null || by === null) return fail('bad_request');

  const note = agentScope(data, grants).notes.find((n) => n.id === r.id);
  if (!note) return fail('not_found');
  if (!mayEditNote(grants, note)) return fail('read_only');
  if (note.updatedAt !== r.updatedAt) return fail('note_changed_since');
  if (isNoteEditorOpen(note.id) || ctx.noteOnDesktop?.(note.id)) return fail('note_in_use');
  if (hasMask(title ?? '', append ?? '', find ?? '', by ?? '')) return fail('has_mask');
  const renames = title !== undefined && title !== note.title.trim();
  if (renames && hiddenValues(recordText(note)).length > 0) return fail('hidden_value');

  const before = bodyOf(note);
  let fields = before;
  if (find !== undefined && by !== undefined) {
    const replaced = replaceInBody({ title: note.title, ...fields }, find, by);
    if (!replaced.ok) return fail(replaced.error === 'unreadable' ? 'note_unreadable' : replaced.error);
    fields = replaced.fields;
  }
  if (append !== undefined) {
    // An empty note shows its stored title; its first text would take that place, so the title goes in front.
    const named = !before.body?.trim() && note.title.trim() && note.title.trim() !== UNNAMED;
    const addition = named ? ctx.noteBody(note.title.trim(), append) : ctx.taskBody(append);
    if (hasMask(addition.bodyPlainText ?? '')) return fail('has_mask');
    const appended = appendToBody(fields, append, addition);
    if (appended === 'unreadable') return fail('note_unreadable');
    if (appended === null) return fail('bad_request');
    fields = appended;
  }
  // The title follows the first line, as it does when the user types. One that stood apart from it before stays.
  const together = !note.title.trim() || !firstLine(before) || isTitleOf(note)(firstLine(before));
  let nextTitle = !sameBody(fields, before) && together ? firstLine(fields) || note.title : note.title;
  // A title of its own stands above the text, which then stays as it is.
  const apart = !!firstLine(before) && !together && ownTitleOver(note.title, note, plainTextFromBodyFields(note)) !== null;
  if (renames && apart) nextTitle = title;
  else if (renames) {
    const renamed = renameFirstLine(fields, isTitleOf(note), title);
    if (!renamed.ok) return fail(renamed.error === 'unreadable' ? 'note_unreadable' : renamed.error);
    // The first line really is the new title now, or it is not changed at all.
    if (firstLine(renamed.fields) && firstLine(renamed.fields) !== title) return fail('title_not_plain');
    fields = renamed.fields;
    nextTitle = title;
  }
  // A text the user has never becomes empty.
  if (before.body?.trim() && !firstLine(fields)) return fail('bad_request');
  if (!keepsHidden(recordText(note), recordText({ title: nextTitle, ...fields }))) return fail('hidden_value');

  const shown = (n: Note, extra = {}) =>
    answer({ ...extra, note: { id: n.id, title: maskedRecord(n).title, listId: n.groupId || null, updatedAt: n.updatedAt } }, [n.id]);
  if (nextTitle === note.title && sameBody(fields, before)) return { ok: true, data, answer: shown(note, { unchanged: true }), undo: null };

  const next = patchNote(data, note.id, { title: nextTitle, body: fields.body ?? '', bodyFormat: fields.bodyFormat, bodyPlainText: fields.bodyPlainText });
  const after = next.notes.find((n) => n.id === note.id)!;
  return {
    ok: true,
    data: next,
    answer: shown(after),
    undo: { kind: 'edit_note', id: note.id, step: { from: note.updatedAt, to: after.updatedAt } },
    words: { title: { before: note.title, after: after.title }, details: { before, after: bodyOf(after) } },
  };
}
