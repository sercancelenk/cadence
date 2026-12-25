/**
 * The answers of the read tools an AI agent gets. This is the only exit: everything here starts from
 * `agentScope`, is masked before it is searched or cut, and a closed record answers exactly like a missing one.
 */
import { isTodoOpen, type Note, type TodoItem, type TodoStatus } from '../../core/model';
import {
  filterFocusTodayItems,
  filterPlanningHubItems,
  groupPlanningItemsByQuadrant,
  isPlanningHubItem,
  isTodoDueWithinLocalDays,
  planningQuadrantFromItem,
  type PlanningQuadrant,
} from '../planningMatrix';
import type { RichTextBodyFields } from '../richTextBody';
import { maskText } from './mask';
import { agentPlainText } from './plainText';
import { agentScope, NO_WRITE, type AgentGrants, type AgentScope, type AgentScopeData } from './scope';

export const AGENT_SEARCH_MAX = 20;
export const AGENT_TASKS_MAX = 50;
export const AGENT_PAGE_CHARS = 8_000;
export const AGENT_QUERY_MAX = 200;
const SNIPPET_CHARS = 200;

export type AgentRequest =
  | { tool: 'lists' }
  | { tool: 'search'; query?: string; listId?: string }
  | { tool: 'read'; id: string; page?: number }
  | { tool: 'tasks'; listId?: string; status?: TodoStatus | 'open' | 'all'; dueWithinDays?: number; page?: number }
  | { tool: 'today' }
  | { tool: 'planning' };

/** The five boxes of Planning as agents name them. */
export const AGENT_BOXES = ['do_first', 'schedule', 'delegate', 'eliminate', 'unsorted'] as const;
export type AgentBox = (typeof AGENT_BOXES)[number];
export const quadrantOfBox = (box: AgentBox): PlanningQuadrant => (box === 'do_first' ? 'do' : box);
const boxOfQuadrant = (quadrant: PlanningQuadrant): AgentBox => (quadrant === 'do' ? 'do_first' : quadrant);

/** Notes and tasks an agent made carry this in front of their capture id (`write.ts`). */
export const AGENT_MARK = 'agent-';
const madeByAgent = (record: Note | TodoItem) => (record.quickCaptureId?.startsWith(AGENT_MARK) ? { createdBy: 'agent' } : {});

export type AgentAnswer = {
  /** What the agent receives. */
  result: Record<string, unknown>;
  /** For the activity log and the rate brake: which records left, and how many values were hidden in them. */
  recordIds: string[];
  hidden: number;
};

const refusal = (error: 'not_found' | 'bad_request'): AgentAnswer => ({ result: { error }, recordIds: [], hidden: 0 });

type Masked = { title: string; body: string };

/** Records are replaced, never mutated, when they change, so the record itself is the cache key. */
const maskedRecords = new WeakMap<object, Masked>();

/** Title and body are masked as one text: a "Wifi password" title says what the body holds. */
function maskedRecord(record: { title: string } & Partial<RichTextBodyFields>): Masked {
  const known = maskedRecords.get(record);
  if (known) return known;
  const { text } = maskText(`${record.title.replace(/\s+/g, ' ')}\n${agentPlainText(record)}`);
  const cut = text.indexOf('\n');
  const masked = cut === -1 ? { title: text, body: '' } : { title: text.slice(0, cut), body: text.slice(cut + 1) };
  maskedRecords.set(record, masked);
  return masked;
}

const MASK = /⟦hidden:([a-z-]+)⟧/g;

/** Numbers the masks from 1 in each answer, so equal values in two places cannot be told from different ones. */
function numberMasks(value: unknown, next: { n: number }): unknown {
  if (typeof value === 'string') return value.replace(MASK, (_all, kind: string) => `⟦hidden:${kind}#${(next.n += 1)}⟧`);
  if (Array.isArray(value)) return value.map((v) => numberMasks(v, next));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, numberMasks(v, next)]));
  }
  return value;
}

export function answer(result: Record<string, unknown>, recordIds: string[]): AgentAnswer {
  const next = { n: 0 };
  return { result: numberMasks(result, next) as Record<string, unknown>, recordIds, hidden: next.n };
}

/** A cut position that is not inside a mask or a two-unit character. */
function safeCut(text: string, at: number): number {
  if (at >= text.length) return text.length;
  if (at <= 0) return 0;
  const open = text.lastIndexOf('⟦', at - 1);
  if (open !== -1) {
    const close = text.indexOf('⟧', open);
    if (close >= at) return close + 1;
  }
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff ? at + 1 : at;
}

/** Turkish and English letters compare alike; the length stays the same, so positions carry over. */
const fold = (text: string) => text.replace(/[İIı]/g, 'i').replace(/[A-ZÇĞÖŞÜ]/g, (c) => c.toLowerCase());
/** Masks are blanked for searching: looking for "password" must not list the notes that hide one. */
const searchable = (text: string) => fold(text.replace(MASK, (m) => '\u0000'.repeat(m.length)));

const listName = (name: string) => maskText(name.replace(/\s+/g, ' ')).text;

const isPage = (page: unknown): page is number | undefined =>
  page === undefined || (typeof page === 'number' && Number.isInteger(page) && page >= 1 && page <= 100_000);

function lists(scope: AgentScope, grants: AgentGrants): AgentAnswer {
  const write = grants.write ?? NO_WRITE;
  const writable = (yes: boolean) => (yes ? { canWrite: true } : {});
  const inList = (id: string | undefined) => scope.notes.filter((n) => (n.groupId || undefined) === id).length;
  return answer(
    {
      noteLists: scope.noteLists.map((g) => ({ id: g.id, name: listName(g.name), notes: inList(g.id), ...writable(write.noteLists.includes(g.id)) })),
      ...(grants.unlistedNotes ? { notesInNoList: inList(undefined) } : {}),
      ...(write.unlistedNotes ? { canAddNotesInNoList: true } : {}),
      taskLists: scope.taskLists.map((g) => ({
        id: g.id,
        name: listName(g.name),
        openTasks: scope.tasks.filter((t) => t.groupId === g.id && isTodoOpen(t.status)).length,
        ...writable(write.taskLists.includes(g.id)),
      })),
    },
    [],
  );
}

/** Without a query: the most recently changed notes, which is how an agent finds out what is there. */
function search(scope: AgentScope, query: string | undefined, listId: string | undefined): AgentAnswer {
  const wanted = fold((query ?? '').trim());
  if ((query !== undefined && !wanted) || wanted.length > AGENT_QUERY_MAX || wanted.includes('\u0000')) return refusal('bad_request');
  if (listId !== undefined && ![...scope.noteLists, ...scope.taskLists].some((g) => g.id === listId)) return refusal('not_found');
  const words = wanted ? wanted.split(/\s+/) : [];
  const hits: { type: 'note' | 'task'; id: string; title: string; snippet: string; updatedAt: string }[] = [];
  const consider = (type: 'note' | 'task', record: Note | TodoItem) => {
    if (listId !== undefined && record.groupId !== listId) return;
    const { title, body } = maskedRecord(record);
    const inTitle = searchable(title);
    const inBody = searchable(body);
    if (!words.every((w) => inTitle.includes(w) || inBody.includes(w))) return;
    const first = words.find((w) => inBody.includes(w));
    const at = first ? inBody.indexOf(first) : 0;
    const from = safeCut(body, Math.max(0, at - 60));
    const to = safeCut(body, from + SNIPPET_CHARS);
    const snippet = `${from > 0 ? '…' : ''}${body.slice(from, to)}${to < body.length ? '…' : ''}`;
    hits.push({ type, id: record.id, title, snippet, updatedAt: record.updatedAt });
  };
  for (const note of scope.notes) consider('note', note);
  if (words.length || listId !== undefined) for (const task of scope.tasks) consider('task', task);
  hits.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  const shown = hits.slice(0, AGENT_SEARCH_MAX);
  return answer({ results: shown, more: hits.length > shown.length }, shown.map((h) => h.id));
}

export function taskRow(task: TodoItem) {
  return {
    id: task.id,
    listId: task.groupId,
    title: maskedRecord(task).title,
    status: task.status,
    ...(task.dueAt ? { dueAt: task.dueAt } : {}),
    ...(task.priority ? { priority: task.priority } : {}),
    ...(isPlanningHubItem(task) && isTodoOpen(task.status)
      ? { planning: boxOfQuadrant(planningQuadrantFromItem(task)), ...(task.planFocusToday ? { focusToday: true } : {}) }
      : {}),
    ...madeByAgent(task),
  };
}

function read(scope: AgentScope, id: string, page = 1): AgentAnswer {
  const note = scope.notes.find((n) => n.id === id);
  const task = note ? undefined : scope.tasks.find((t) => t.id === id);
  const record = note ?? task;
  if (!record) return refusal('not_found');
  const { title, body } = maskedRecord(record);
  let from = 0;
  let to = safeCut(body, AGENT_PAGE_CHARS);
  for (let p = 1; p < page; p += 1) {
    if (to >= body.length) return refusal('bad_request');
    from = to;
    to = safeCut(body, from + AGENT_PAGE_CHARS);
  }
  return answer(
    {
      ...(task ? { type: 'task', ...taskRow(task) } : { type: 'note', id, title, listId: note?.groupId || null, ...madeByAgent(record) }),
      text: body.slice(from, to),
      page,
      more: to < body.length,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    },
    [id],
  );
}

const TASK_FILTERS = ['open', 'all', 'todo', 'in_progress', 'done', 'cancelled'];

function tasks(scope: AgentScope, req: Extract<AgentRequest, { tool: 'tasks' }>, now: Date): AgentAnswer {
  const { listId, status = 'open', dueWithinDays: days, page = 1 } = req;
  if (!TASK_FILTERS.includes(status)) return refusal('bad_request');
  if (days !== undefined && !(Number.isInteger(days) && days >= 0 && days <= 3_650)) return refusal('bad_request');
  if (listId !== undefined && !scope.taskLists.some((g) => g.id === listId)) return refusal('not_found');
  const found = scope.tasks.filter(
    (t) =>
      (listId === undefined || t.groupId === listId) &&
      (status === 'all' || (status === 'open' ? isTodoOpen(t.status) : t.status === status)) &&
      (days === undefined || isTodoDueWithinLocalDays(t.dueAt, days, now)),
  );
  const shown = found.slice((page - 1) * AGENT_TASKS_MAX, page * AGENT_TASKS_MAX);
  return answer({ tasks: shown.map(taskRow), page, more: found.length > page * AGENT_TASKS_MAX }, shown.map((t) => t.id));
}

function today(scope: AgentScope, now: Date): AgentAnswer {
  const focus = filterFocusTodayItems(scope.tasks);
  const due = scope.tasks.filter((t) => isTodoOpen(t.status) && isTodoDueWithinLocalDays(t.dueAt, 0, now));
  const overdue = due.filter((t) => Date.parse(t.dueAt!) < now.getTime());
  const dueToday = due.filter((t) => !overdue.includes(t));
  const groups = { focus, overdue, dueToday };
  const shown = Object.values(groups).flatMap((g) => g.slice(0, AGENT_TASKS_MAX));
  return answer(
    {
      ...Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, g.slice(0, AGENT_TASKS_MAX).map(taskRow)])),
      more: Object.values(groups).some((g) => g.length > AGENT_TASKS_MAX),
    },
    [...new Set(shown.map((t) => t.id))],
  );
}

/** Planning as it is on screen, without the tasks of closed lists. At most 20 tasks are in it. */
function planning(scope: AgentScope): AgentAnswer {
  const hub = filterPlanningHubItems(scope.tasks);
  const boxes = groupPlanningItemsByQuadrant(hub);
  return answer(
    Object.fromEntries(AGENT_BOXES.map((box) => [box, boxes[quadrantOfBox(box)].map(taskRow)])),
    hub.map((t) => t.id),
  );
}

export type AgentPreviewRow = { id: string; title: string; text: string; hidden: number; hiddenFromAgents: boolean };

/** One list as an agent would read it, for the settings screen. Records the user hid are included and marked. */
export function previewForAgent(
  data: AgentScopeData,
  grants: AgentGrants,
  list: { noteList: string } | { taskList: string } | 'unlistedNotes',
): AgentPreviewRow[] {
  const scope = agentScope(data, {
    noteLists: typeof list === 'object' && 'noteList' in list ? [list.noteList] : [],
    taskLists: typeof list === 'object' && 'taskList' in list ? [list.taskList] : [],
    unlistedNotes: list === 'unlistedNotes',
    hiddenNotes: [],
    hiddenTasks: [],
  });
  const row = (record: Note | TodoItem, hiddenIds: readonly string[]): AgentPreviewRow => {
    const { result, hidden } = answer(maskedRecord(record), []);
    const { title, body } = result as Masked;
    return { id: record.id, title, text: body, hidden, hiddenFromAgents: hiddenIds.includes(record.id) };
  };
  return [...scope.notes.map((n) => row(n, grants.hiddenNotes)), ...scope.tasks.map((t) => row(t, grants.hiddenTasks))];
}

/** Answers one request from an agent. `request` comes from outside and is checked here. */
export function answerAgent(data: AgentScopeData, grants: AgentGrants, request: AgentRequest, now = new Date()): AgentAnswer {
  const scope = agentScope(data, grants);
  switch (request.tool) {
    case 'lists':
      return lists(scope, grants);
    case 'search':
      return [request.query, request.listId].every((v) => v === undefined || typeof v === 'string')
        ? search(scope, request.query, request.listId)
        : refusal('bad_request');
    case 'read':
      return typeof request.id === 'string' && isPage(request.page) ? read(scope, request.id, request.page) : refusal('bad_request');
    case 'tasks':
      return isPage(request.page) ? tasks(scope, request, now) : refusal('bad_request');
    case 'today':
      return today(scope, now);
    case 'planning':
      return planning(scope);
    default:
      return refusal('bad_request');
  }
}
