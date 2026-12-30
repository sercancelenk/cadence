/** What the modules that let an agent change things share: the shapes of requests, answers and undos, and input checks. */
import type { AppData, Priority, TodoItem, TodoStatus } from '../../core/model';
import type { TodoPlace } from '../../core/actions/todoTree';
import { fromLocalDatetimeValue, toLocalDatetimeValue } from '../datetime';
import type { RichTextBodyFields } from '../richTextBody';
import type { BodyFields } from './bodyEdit';
import { agentScope, type AgentGrants } from './scope';
import { AGENT_BOXES, AGENT_MARK, answer, taskRows, type AgentAnswer, type AgentBox } from './view';

export const AGENT_TITLE_MAX = 200;
export const AGENT_TEXT_MAX = 20_000;
export const AGENT_LIST_NAME_MAX = 80;
export const AGENT_SUBTASKS_ADD_MAX = 20;
/** Notes one new task can be linked to. */
export const AGENT_NOTES_ADD_MAX = 20;
/** Labels one change can put on, and take off. */
export const AGENT_LABELS_CHANGE_MAX = 10;
/** Main keeps no longer undo (`requestRelay.cjs`), and a change without one is not made. */
export const AGENT_UNDO_MAX_CHARS = 16_000;
/** The same thing added again within this time is a retry whose first answer got lost. */
export const AGENT_REPEAT_MS = 10 * 60_000;

export type AgentWriteRequest =
  | { tool: 'add_note'; title: string; text?: string; listId?: string }
  | {
      tool: 'add_task';
      title: string;
      /** Optional under a parent, whose list it is. */
      listId?: string;
      parentId?: string;
      /** Titles of sub-tasks made with it, in one change. */
      subtasks?: string[];
      /** Notes to link it to, in the same change. */
      noteIds?: string[];
      details?: string;
      due?: string;
      priority?: Priority;
      box?: AgentBox;
    }
  | { tool: 'set_status'; id: string; status: TodoStatus }
  | { tool: 'plan'; id: string; box: AgentBox }
  | {
      tool: 'edit_task';
      id: string;
      /** The task's `updatedAt` as the agent last read it. */
      updatedAt: string;
      title?: string;
      /** null clears it. */
      due?: string | null;
      priority?: Priority | null;
      appendDetails?: string;
      replace?: { find: string; with: string };
    }
  | { tool: 'move_task'; id: string; parentId?: string | null; listId?: string }
  /** `id`: the task's. */
  | { tool: 'link_note'; id: string; noteId: string }
  | { tool: 'add_task_list'; name: string }
  | {
      tool: 'edit_note';
      id: string;
      /** The note's `updatedAt` as the agent last read it. */
      updatedAt: string;
      title?: string;
      appendText?: string;
      replace?: { find: string; with: string };
    }
  | { tool: 'archive_task'; id: string }
  /** `id`: a note's or a task's. Label names. */
  | { tool: 'set_labels'; id: string; add?: string[]; remove?: string[] };

type StatusFields = Pick<TodoItem, 'status' | 'doneAt' | 'cancelledAt' | 'remindAt' | 'remindRepeat'>;
export type PlanFields = Pick<TodoItem, 'planInHub' | 'planImportant' | 'planUrgent' | 'planFocusToday' | 'planOrder'>;
export type EditFields = Pick<TodoItem, 'dueAt' | 'priority'>;
export type EditedField = 'title' | 'details' | 'due' | 'priority';

/** One change of a record, named by its `updatedAt` before and after. */
export type AgentStep = { from: string; to: string };

/** How to take one change back. Kept with its line in the activity record; holds no title and no text. */
export type AgentUndo =
  | { kind: 'added_note'; id: string; updatedAt: string }
  /** `subtasks`: made in the same change. Older versions read only `id` and archive that one. `links`: how many notes it was linked to, for the record. */
  | { kind: 'added_task'; id: string; updatedAt: string; subtasks?: { id: string; updatedAt: string }[]; links?: number }
  | { kind: 'status'; id: string; before: StatusFields & { notified: string[] }; after: Pick<TodoItem, 'status' | 'doneAt'>; step?: AgentStep }
  | { kind: 'plan'; id: string; before: PlanFields; after: PlanFields; step?: AgentStep }
  /** A title or details that changed are kept apart (`AgentWords`), under the change's key. */
  | { kind: 'edit'; id: string; fields: EditedField[]; before: EditFields; after: EditFields; step: AgentStep }
  | { kind: 'move'; id: string; before: TodoPlace[]; after: TodoPlace[]; step: AgentStep }
  /** `linkId`: the link this change made. One the user makes later between the same two is another. */
  | { kind: 'link'; id: string; noteId: string; linkId: string }
  | { kind: 'added_list'; id: string }
  /** What the note said is kept apart (`AgentWords`), always its title and its body. */
  | { kind: 'edit_note'; id: string; step: AgentStep }
  /** `at`: the one archive stamp of all of them. `tasks`: the task and the sub-tasks that went with it. */
  | { kind: 'archive'; id: string; at: string; tasks: { id: string; focus?: boolean }[]; step: AgentStep }
  /** Label ids only, never a name. `removed` with the place each had; `created`: labels this change made. */
  | { kind: 'labels'; id: string; added: string[]; removed: { id: string; at: number }[]; created?: string[] };

/** The words a change replaced, and those it left, to take it back. Never in the activity record. */
export type AgentWords = {
  title?: { before: string; after: string };
  details?: { before: BodyFields; after: BodyFields };
};

export type AgentWriteError =
  | 'bad_request'
  | 'not_found'
  | 'read_only'
  | 'has_mask'
  | 'task_closed'
  | 'changed_since'
  | 'in_use'
  | 'hidden_value'
  | 'not_unique'
  | 'unreadable'
  /** One level of sub-tasks only. */
  | 'one_level'
  | 'too_many_subtasks'
  | 'note_changed_since'
  | 'note_in_use'
  | 'note_unreadable'
  /** The note's title is not its first line, or that line is not plain text. */
  | 'title_not_plain'
  /** Only finished work goes to the archive this way. */
  | 'task_open'
  | 'cannot_create_lists';
export type AgentWriteOutcome =
  | { ok: true; data: AppData; answer: AgentAnswer; undo: AgentUndo | null; words?: AgentWords }
  | { ok: false; error: AgentWriteError };

export type AgentWriteContext = {
  now: Date;
  /** Of the note, task or list to add. Chosen by main, so its record names it before it is made. */
  newId: string;
  noteBody: (title: string, markdown: string) => RichTextBodyFields;
  taskBody: (markdown: string) => RichTextBodyFields;
  /** Whether this note is on the desktop as a sticky. An open editor is asked for apart from this. */
  noteOnDesktop?: (id: string) => boolean;
};

export const fail = (error: AgentWriteError): AgentWriteOutcome => ({ ok: false, error });

export const STATUSES: readonly string[] = ['todo', 'in_progress', 'done', 'cancelled'];
export const PRIORITIES: readonly string[] = ['low', 'normal', 'high', 'urgent'];
export const isBox = (value: unknown): value is AgentBox => (AGENT_BOXES as readonly unknown[]).includes(value);

/** Characters that are not seen, or that turn the text around them. Joiners stay: emoji and some scripts need them. */
const UNSEEN = /[\u0080-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ue000-\uf8ff\ufffc]/g;

/** Without the characters nobody sees. */
export const seenOnly = (value: unknown): unknown => (typeof value === 'string' ? value.replace(UNSEEN, '') : value);

export const oneLine = (value: unknown, max = AGENT_TITLE_MAX): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.replace(UNSEEN, '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text && text.length <= max ? text : null;
};
export const manyLines = (value: unknown): string | null => {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > AGENT_TEXT_MAX) return null;
  return value.replace(UNSEEN, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
};
/** Text copied from an answer would keep "hidden" where the real value was. */
export const hasMask = (...texts: string[]) => texts.some((t) => t.includes('⟦hidden:'));

/** A day, or a day and a time, as the user's clock shows them. A day alone means noon, as when Cadence's own AI adds tasks. */
export function dueAtFrom(due: unknown): string | undefined | null {
  if (due === undefined) return undefined;
  if (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/.test(due)) return null;
  const local = due.length === 10 ? `${due}T12:00` : due;
  const iso = fromLocalDatetimeValue(local);
  // 31 February becomes a day in March.
  return iso && toLocalDatetimeValue(iso).slice(0, 10) === due.slice(0, 10) ? iso : null;
}

/** A task as the agent sees it, in `data` as it is after the change. */
export function taskAnswer(data: AppData, grants: AgentGrants, task: TodoItem, extra: Record<string, unknown> = {}, ids: string[] = []) {
  const scope = agentScope(data, grants);
  return answer({ ...extra, task: taskRows(data, scope).row(task) }, [task.id, ...ids]);
}

/** An agent's own record with the same content, made moments ago. */
export function repeated<T extends { quickCaptureId?: string; createdAt: string; archived?: boolean }>(records: T[], now: Date, same: (r: T) => boolean) {
  const since = new Date(now.getTime() - AGENT_REPEAT_MS).toISOString();
  return records.find((r) => r.quickCaptureId?.startsWith(AGENT_MARK) && r.createdAt >= since && !r.archived && same(r));
}

/** Further ids for one change, derived from the one main chose: different from it and from each other. */
export function derivedId(newId: string, n: number): string {
  const tail = (parseInt(newId.slice(-4), 16) ^ n) & 0xffff;
  return `${newId.slice(0, -4)}${tail.toString(16).padStart(4, '0')}`;
}
