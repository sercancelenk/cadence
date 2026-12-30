/**
 * The answers of the read tools an AI agent gets. This is the only exit: everything here starts from
 * `agentScope`, is masked before it is searched or cut, and a closed record answers exactly like a missing one.
 */
import { isTodoOpen, todoFinishedAt, todoProgress, todoTree, type Note, type TodoItem, type TodoStatus } from '../../core/model';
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
import { byLabelName, labelNamer, labelRows, labelsField } from './labelNames';
import { maskText } from './mask';
import { agentPlainText } from './plainText';
import { agentScope, finishedTasks, NO_WRITE, type AgentGrants, type AgentScope, type AgentScopeData } from './scope';

export const AGENT_SEARCH_MAX = 20;
export const AGENT_TASKS_MAX = 50;
export const AGENT_PAGE_CHARS = 8_000;
export const AGENT_QUERY_MAX = 200;
const SNIPPET_CHARS = 200;

export type AgentRequest =
  | { tool: 'lists' }
  | { tool: 'labels' }
  | { tool: 'search'; query?: string; listId?: string; label?: string }
  | { tool: 'read'; id: string; page?: number }
  | { tool: 'tasks'; listId?: string; status?: TodoStatus | 'open' | 'all'; dueWithinDays?: number; label?: string; page?: number }
  | { tool: 'today' }
  | { tool: 'planning'; box?: AgentBox; page?: number }
  /** Days as the user's clock has them, both included. `to`: today when left out. */
  | { tool: 'finished'; from: string; to?: string; listId?: string; page?: number };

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

/** Title and body as the one text that is masked: a "Wifi password" title says what the body holds. */
export const recordText = (record: { title: string } & Partial<RichTextBodyFields>): string =>
  `${record.title.replace(/\s+/g, ' ')}\n${agentPlainText(record)}`;

/** Title and body are masked as one text: a "Wifi password" title says what the body holds. */
export function maskedRecord(record: { title: string } & Partial<RichTextBodyFields>): Masked {
  const known = maskedRecords.get(record);
  if (known) return known;
  const { text } = maskText(recordText(record));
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

const isLabel = (label: unknown) => label === undefined || (typeof label === 'string' && label.length <= AGENT_QUERY_MAX);

function lists(scope: AgentScope, grants: AgentGrants): AgentAnswer {
  const write = grants.write ?? NO_WRITE;
  const writable = (yes: boolean) => (yes ? { canWrite: true } : {});
  const editable = (yes: boolean | undefined) => (yes ? { canEditNotes: true } : {});
  const inList = (id: string | undefined) => scope.notes.filter((n) => (n.groupId || undefined) === id).length;
  return answer(
    {
      noteLists: scope.noteLists.map((g) => ({ id: g.id, name: listName(g.name), notes: inList(g.id), ...writable(write.noteLists.includes(g.id)), ...editable(write.editNoteLists?.includes(g.id)) })),
      ...(grants.unlistedNotes ? { notesInNoList: inList(undefined) } : {}),
      ...(write.unlistedNotes ? { canAddNotesInNoList: true } : {}),
      ...(write.editUnlistedNotes ? { canEditNotesInNoList: true } : {}),
      ...(write.createTaskLists ? { canCreateTaskLists: true } : {}),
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
function search(data: AgentScopeData, scope: AgentScope, { query, listId, label }: Extract<AgentRequest, { tool: 'search' }>): AgentAnswer {
  const wanted = fold((query ?? '').trim());
  if ((query !== undefined && !wanted) || wanted.length > AGENT_QUERY_MAX || wanted.includes('\u0000')) return refusal('bad_request');
  if (listId !== undefined && ![...scope.noteLists, ...scope.taskLists].some((g) => g.id === listId)) return refusal('not_found');
  const labelled = label === undefined ? () => true : byLabelName(data, scope, label);
  if (!labelled) return refusal('not_found');
  const namesOf = labelNamer(data);
  const words = wanted ? wanted.split(/\s+/) : [];
  const hits: { type: 'note' | 'task'; id: string; title: string; labels?: string[]; snippet: string; updatedAt: string }[] = [];
  const consider = (type: 'note' | 'task', record: Note | TodoItem) => {
    if ((listId !== undefined && record.groupId !== listId) || !labelled(record)) return;
    const { title, body } = maskedRecord(record);
    const inTitle = searchable(title);
    const inBody = searchable(body);
    const labels = namesOf(record);
    const inLabels = searchable(labels.join('\n'));
    if (!words.every((w) => inTitle.includes(w) || inBody.includes(w) || inLabels.includes(w))) return;
    const first = words.find((w) => inBody.includes(w));
    const at = first ? inBody.indexOf(first) : 0;
    const from = safeCut(body, Math.max(0, at - 60));
    const to = safeCut(body, from + SNIPPET_CHARS);
    const snippet = `${from > 0 ? '…' : ''}${body.slice(from, to)}${to < body.length ? '…' : ''}`;
    hits.push({ type, id: record.id, title, ...labelsField(labels), snippet, updatedAt: record.updatedAt });
  };
  for (const note of scope.notes) consider('note', note);
  if (words.length || listId !== undefined || label !== undefined) for (const task of scope.tasks) consider('task', task);
  hits.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  const shown = hits.slice(0, AGENT_SEARCH_MAX);
  return answer({ results: shown, more: hits.length > shown.length }, shown.map((h) => h.id));
}

/**
 * How tasks are shown, given everything an agent may see. Sub-tasks and their parent are named only when the agent may
 * see them: a parent it cannot see is not mentioned, and progress counts only the sub-tasks it can see.
 */
export type TaskRows = {
  row: (task: TodoItem) => ReturnType<typeof taskRowWith>;
  /** The sub-tasks of `id` the agent may see, in list order. */
  subtasks: (id: string) => TodoItem[];
};

export function taskRows(data: Pick<AgentScopeData, 'todoItems' | 'labels'>, scope: Pick<AgentScope, 'tasks'>): TaskRows {
  const tree = todoTree(data.todoItems ?? []);
  const namesOf = labelNamer(data);
  const visible = new Set(scope.tasks.map((t) => t.id));
  const subtasks = (id: string) => (tree.childrenOf.get(id) ?? []).filter((t) => visible.has(t.id));
  return {
    subtasks,
    row: (task) => {
      const parentId = tree.parentOf.get(task.id);
      return taskRowWith(task, parentId !== undefined && visible.has(parentId) ? parentId : undefined, subtasks(task.id), namesOf(task));
    },
  };
}

function taskRowWith(task: TodoItem, parentId: string | undefined, subtasks: readonly TodoItem[], labels: string[]) {
  const progress = subtasks.length ? todoProgress(subtasks) : null;
  return {
    id: task.id,
    listId: task.groupId,
    ...(parentId ? { parentId } : {}),
    title: maskedRecord(task).title,
    status: task.status,
    ...labelsField(labels),
    ...(progress ? { subtasks: { done: progress.done, total: progress.total } } : {}),
    updatedAt: task.updatedAt,
    ...(task.dueAt ? { dueAt: task.dueAt } : {}),
    ...(task.priority ? { priority: task.priority } : {}),
    ...(isPlanningHubItem(task) && isTodoOpen(task.status)
      ? { planning: boxOfQuadrant(planningQuadrantFromItem(task)), ...(task.planFocusToday ? { focusToday: true } : {}) }
      : {}),
    ...madeByAgent(task),
  };
}

/** Sub-tasks named in a parent's own answer; the rest are found with cadence_tasks. */
export const AGENT_SUBTASKS_MAX = 50;
/** Linked notes or tasks named in one answer. */
export const AGENT_LINKS_MAX = 50;

/** The other ends of a record's links, from what the agent may see. A link to anything else is not mentioned or counted. */
function linkedTo(data: AgentScopeData, scope: AgentScope, record: { note: string } | { task: string }) {
  const links = data.noteTodoLinks ?? [];
  if ('task' in record) {
    const ids = new Set(links.filter((l) => l.todoId === record.task).map((l) => l.noteId));
    const notes = scope.notes.filter((n) => ids.has(n.id));
    const shown = notes.slice(0, AGENT_LINKS_MAX).map((n) => ({ id: n.id, title: maskedRecord(n).title }));
    return { ids: shown.map((n) => n.id), fields: shown.length ? { linkedNotes: shown, ...(notes.length > shown.length ? { linkedNotesMore: true } : {}) } : {} };
  }
  const ids = new Set(links.filter((l) => l.noteId === record.note).map((l) => l.todoId));
  const tasks = scope.tasks.filter((t) => ids.has(t.id));
  const shown = tasks.slice(0, AGENT_LINKS_MAX).map((t) => ({ id: t.id, title: maskedRecord(t).title, status: t.status }));
  return { ids: shown.map((t) => t.id), fields: shown.length ? { linkedTasks: shown, ...(tasks.length > shown.length ? { linkedTasksMore: true } : {}) } : {} };
}

function read(data: AgentScopeData, scope: AgentScope, rows: TaskRows, id: string, page = 1): AgentAnswer {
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
  const subtasks = task ? rows.subtasks(task.id) : [];
  const shown = subtasks.slice(0, AGENT_SUBTASKS_MAX);
  const linked = linkedTo(data, scope, note ? { note: id } : { task: id });
  return answer(
    {
      ...(task ? { type: 'task', ...rows.row(task) } : { type: 'note', id, title, listId: note?.groupId || null, ...labelsField(labelNamer(data)(record)), ...madeByAgent(record) }),
      ...(shown.length
        ? {
            subtaskList: shown.map((t) => ({ id: t.id, title: maskedRecord(t).title, status: t.status })),
            ...(subtasks.length > shown.length ? { subtaskListMore: true } : {}),
          }
        : {}),
      ...linked.fields,
      text: body.slice(from, to),
      page,
      more: to < body.length,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    },
    [id, ...linked.ids],
  );
}

const TASK_FILTERS = ['open', 'all', 'todo', 'in_progress', 'done', 'cancelled'];

function tasks(data: AgentScopeData, scope: AgentScope, rows: TaskRows, req: Extract<AgentRequest, { tool: 'tasks' }>, now: Date): AgentAnswer {
  const { listId, status = 'open', dueWithinDays: days, label, page = 1 } = req;
  if (!TASK_FILTERS.includes(status)) return refusal('bad_request');
  if (days !== undefined && !(Number.isInteger(days) && days >= 0 && days <= 3_650)) return refusal('bad_request');
  if (listId !== undefined && !scope.taskLists.some((g) => g.id === listId)) return refusal('not_found');
  const labelled = label === undefined ? () => true : byLabelName(data, scope, label);
  if (!labelled) return refusal('not_found');
  const found = scope.tasks.filter(
    (t) =>
      labelled(t) &&
      (listId === undefined || t.groupId === listId) &&
      (status === 'all' || (status === 'open' ? isTodoOpen(t.status) : t.status === status)) &&
      (days === undefined || isTodoDueWithinLocalDays(t.dueAt, days, now)),
  );
  const shown = found.slice((page - 1) * AGENT_TASKS_MAX, page * AGENT_TASKS_MAX);
  return answer({ tasks: shown.map(rows.row), page, more: found.length > page * AGENT_TASKS_MAX }, shown.map((t) => t.id));
}

function today(scope: AgentScope, rows: TaskRows, now: Date): AgentAnswer {
  const focus = filterFocusTodayItems(scope.tasks);
  const due = scope.tasks.filter((t) => isTodoOpen(t.status) && isTodoDueWithinLocalDays(t.dueAt, 0, now));
  const overdue = due.filter((t) => Date.parse(t.dueAt!) < now.getTime());
  const dueToday = due.filter((t) => !overdue.includes(t));
  const groups = { focus, overdue, dueToday };
  const shown = Object.values(groups).flatMap((g) => g.slice(0, AGENT_TASKS_MAX));
  return answer(
    {
      ...Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, g.slice(0, AGENT_TASKS_MAX).map(rows.row)])),
      more: Object.values(groups).some((g) => g.length > AGENT_TASKS_MAX),
    },
    [...new Set(shown.map((t) => t.id))],
  );
}

/**
 * Planning as it is on screen, without the tasks of closed lists. Planning has no limit, so each box comes in pages of
 * AGENT_TASKS_MAX; `counts` says how many each holds and `more` which boxes have another page.
 */
function planning(scope: AgentScope, rows: TaskRows, req: Extract<AgentRequest, { tool: 'planning' }>): AgentAnswer {
  const { box, page = 1 } = req;
  if (box !== undefined && !(AGENT_BOXES as readonly unknown[]).includes(box)) return refusal('bad_request');
  const groups = groupPlanningItemsByQuadrant(filterPlanningHubItems(scope.tasks));
  const asked = box === undefined ? AGENT_BOXES : [box];
  const pages = asked.map((b) => {
    const all = groups[quadrantOfBox(b)];
    return { box: b, all, shown: all.slice((page - 1) * AGENT_TASKS_MAX, page * AGENT_TASKS_MAX) };
  });
  const more = pages.filter((p) => p.all.length > page * AGENT_TASKS_MAX).map((p) => p.box);
  return answer(
    {
      ...Object.fromEntries(pages.map((p) => [p.box, p.shown.map(rows.row)])),
      counts: Object.fromEntries(pages.map((p) => [p.box, p.all.length])),
      page,
      ...(more.length ? { more } : {}),
    },
    pages.flatMap((p) => p.shown.map((t) => t.id)),
  );
}

/** A day as a person writes it, at its local midnight; null when there is no such day. */
function localDay(value: unknown): Date | null {
  const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!m) return null;
  const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // 31 February becomes a day in March; a year below 100 one in the 1900s.
  return day.getFullYear() === Number(m[1]) && day.getMonth() === Number(m[2]) - 1 && day.getDate() === Number(m[3]) ? day : null;
}

/** What was finished from one day to another, latest first. Archived tasks are in it, without their details. */
function finished(data: AgentScopeData, grants: AgentGrants, scope: AgentScope, req: Extract<AgentRequest, { tool: 'finished' }>, now: Date): AgentAnswer {
  const { listId, page = 1 } = req;
  const from = localDay(req.from);
  const last = req.to === undefined ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : localDay(req.to);
  if (!from || !last || last < from || (listId !== undefined && typeof listId !== 'string')) return refusal('bad_request');
  if (listId !== undefined && !scope.taskLists.some((g) => g.id === listId)) return refusal('not_found');
  const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
  const all = finishedTasks(data, grants);
  const nameable = new Map([...scope.tasks, ...all].map((t) => [t.id, t]));
  const { parentOf } = todoTree(data.todoItems ?? []);
  const found = all
    .flatMap((task) => {
      const at = new Date(todoFinishedAt(task) ?? '');
      return at >= from && at < end && (listId === undefined || task.groupId === listId) ? [{ task, at: at.toISOString() }] : [];
    })
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const shown = found.slice((page - 1) * AGENT_TASKS_MAX, page * AGENT_TASKS_MAX);
  const count = (status: TodoStatus) => found.filter(({ task }) => task.status === status).length;
  return answer(
    {
      done: count('done'),
      cancelled: count('cancelled'),
      tasks: shown.map(({ task, at }) => {
        const parent = nameable.get(parentOf.get(task.id) ?? '');
        return {
          id: task.id,
          listId: task.groupId,
          ...(parent ? { parentId: parent.id, parentTitle: maskedRecord(parent).title } : {}),
          title: maskedRecord(task).title,
          status: task.status,
          finishedAt: at,
          ...(task.archived ? { archived: true } : {}),
        };
      }),
      page,
      more: found.length > page * AGENT_TASKS_MAX,
    },
    [...new Set(shown.flatMap(({ task }) => [task.id, nameable.get(parentOf.get(task.id) ?? '')?.id ?? task.id]))],
  );
}

/** `archived`: a finished task the report names; an agent gets its title and dates, not its details or labels. */
export type AgentPreviewRow = { id: string; title: string; labels: string[]; text: string; hidden: number; hiddenFromAgents: boolean; archived?: true };

/** One list as an agent would read it, for the settings screen. Records the user hid are included and marked. */
export function previewForAgent(
  data: AgentScopeData,
  grants: AgentGrants,
  list: { noteList: string } | { taskList: string } | 'unlistedNotes',
): AgentPreviewRow[] {
  const open: AgentGrants = {
    noteLists: typeof list === 'object' && 'noteList' in list ? [list.noteList] : [],
    taskLists: typeof list === 'object' && 'taskList' in list ? [list.taskList] : [],
    unlistedNotes: list === 'unlistedNotes',
    hiddenNotes: [],
    hiddenTasks: [],
  };
  const scope = agentScope(data, open);
  const namesOf = labelNamer(data);
  const row = (record: Note | TodoItem, hiddenIds: readonly string[]): AgentPreviewRow => {
    const { result, hidden } = answer({ ...maskedRecord(record), labels: namesOf(record) }, []);
    const { title, body, labels } = result as Masked & { labels: string[] };
    return { id: record.id, title, labels, text: body, hidden, hiddenFromAgents: hiddenIds.includes(record.id) };
  };
  const archived = finishedTasks(data, open)
    .filter((t) => t.archived)
    .map((t): AgentPreviewRow => {
      const { result, hidden } = answer({ title: maskedRecord(t).title }, []);
      return { id: t.id, title: result.title as string, labels: [], text: '', hidden, hiddenFromAgents: grants.hiddenTasks.includes(t.id), archived: true };
    });
  return [...scope.notes.map((n) => row(n, grants.hiddenNotes)), ...scope.tasks.map((t) => row(t, grants.hiddenTasks)), ...archived];
}

/** Answers one request from an agent. `request` comes from outside and is checked here. */
export function answerAgent(data: AgentScopeData, grants: AgentGrants, request: AgentRequest, now = new Date()): AgentAnswer {
  const scope = agentScope(data, grants);
  const rows = taskRows(data, scope);
  switch (request.tool) {
    case 'lists':
      return lists(scope, grants);
    case 'labels':
      return answer(labelRows(data, scope), []);
    case 'search':
      return [request.query, request.listId].every((v) => v === undefined || typeof v === 'string') && isLabel(request.label)
        ? search(data, scope, request)
        : refusal('bad_request');
    case 'read':
      return typeof request.id === 'string' && isPage(request.page) ? read(data, scope, rows, request.id, request.page) : refusal('bad_request');
    case 'tasks':
      return isPage(request.page) && isLabel(request.label) ? tasks(data, scope, rows, request, now) : refusal('bad_request');
    case 'today':
      return today(scope, rows, now);
    case 'planning':
      return isPage(request.page) ? planning(scope, rows, request) : refusal('bad_request');
    case 'finished':
      return isPage(request.page) ? finished(data, grants, scope, request, now) : refusal('bad_request');
    default:
      return refusal('bad_request');
  }
}
