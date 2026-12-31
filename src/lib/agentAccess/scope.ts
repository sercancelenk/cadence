/**
 * What an AI agent connected to the desktop app may see: only the note and task lists the user opened for
 * agents. Everything not opened here is closed, and a closed record is indistinguishable from a missing one.
 *
 * Never visible, whatever the grants say: locked notes, archived records and anything inside an archived list,
 * records the user hid one by one, and every other part of the workspace (people, history, settings). One exception:
 * the report of finished work names finished tasks of an open list also once they are archived (`finishedTasks`).
 */
import { isTodoOpen, type AppData, type Note, type NoteGroup, type TodoGroup, type TodoItem } from '../../core/model';
import { effectivelyArchivedGroupIds, noteGroupsInDisplayOrder } from '../../core/model/noteGroupTree';

export type AgentGrants = {
  /** Note lists opened for reading, by id. A sub-list needs its own entry. */
  noteLists: readonly string[];
  /** Notes that are in no list. */
  unlistedNotes: boolean;
  taskLists: readonly string[];
  /** Records hidden one by one, even inside an open list. */
  hiddenNotes: readonly string[];
  hiddenTasks: readonly string[];
  /** Lists agents may also change; each is open for reading as well. Absent: none, which is what older settings mean. */
  write?: AgentWriteGrants;
};

export type AgentWriteGrants = {
  /** New notes may be added here, and the notes here labelled. */
  noteLists: readonly string[];
  /** The same for notes in no list. */
  unlistedNotes: boolean;
  /** Tasks may be added here, and the tasks here changed. */
  taskLists: readonly string[];
  /** Agents may make task lists; each is opened to them for writing. Absent: no, which is what older settings mean. */
  createTaskLists?: boolean;
  /** Task lists an agent made. Only a mark: what opens a list is `taskLists`. */
  madeTaskLists?: readonly string[];
  /** Existing notes may be changed here. Apart from adding notes: neither gives the other. Absent: none. */
  editNoteLists?: readonly string[];
  /** Existing notes in no list may be changed. */
  editUnlistedNotes?: boolean;
};

/** The requests that change something. Kept here because this module is always loaded; main has the same list. */
export const AGENT_WRITES: readonly string[] = ['add_note', 'add_task', 'set_status', 'plan', 'edit_task', 'move_task', 'link_note', 'add_task_list', 'set_labels', 'edit_note', 'archive_task'];

export const NO_WRITE: AgentWriteGrants = Object.freeze({ noteLists: [], unlistedNotes: false, taskLists: [] });

export const NO_GRANTS: AgentGrants = Object.freeze({
  noteLists: [],
  unlistedNotes: false,
  taskLists: [],
  hiddenNotes: [],
  hiddenTasks: [],
});

function idList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 10_000) return null;
  return value.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 200) ? [...new Set(value as string[])] : null;
}

/** `write` without what is not open for reading; undefined when nothing is left. */
export function writeWithin(grants: AgentGrants, write: AgentWriteGrants | undefined): AgentWriteGrants | undefined {
  if (!write) return undefined;
  const next: AgentWriteGrants = {
    noteLists: write.noteLists.filter((id) => grants.noteLists.includes(id)),
    unlistedNotes: write.unlistedNotes && grants.unlistedNotes,
    taskLists: write.taskLists.filter((id) => grants.taskLists.includes(id)),
    ...(write.createTaskLists === true ? { createTaskLists: true } : {}),
    ...(write.madeTaskLists?.some((id) => grants.taskLists.includes(id))
      ? { madeTaskLists: write.madeTaskLists.filter((id) => grants.taskLists.includes(id)) }
      : {}),
    ...(write.editNoteLists?.some((id) => grants.noteLists.includes(id))
      ? { editNoteLists: write.editNoteLists.filter((id) => grants.noteLists.includes(id)) }
      : {}),
    ...(write.editUnlistedNotes === true && grants.unlistedNotes ? { editUnlistedNotes: true } : {}),
  };
  const any = next.noteLists.length || next.unlistedNotes || next.taskLists.length || next.createTaskLists || next.editNoteLists || next.editUnlistedNotes;
  return any ? next : undefined;
}

/** Grants from an untrusted value. Anything malformed closes everything: half-read grants could drop a "hide". */
export function parseAgentGrants(raw: unknown): AgentGrants {
  if (!raw || typeof raw !== 'object') return NO_GRANTS;
  const r = raw as Record<string, unknown>;
  const noteLists = idList(r.noteLists);
  const taskLists = idList(r.taskLists);
  const hiddenNotes = idList(r.hiddenNotes);
  const hiddenTasks = idList(r.hiddenTasks);
  if (!noteLists || !taskLists || !hiddenNotes || !hiddenTasks || typeof r.unlistedNotes !== 'boolean') return NO_GRANTS;
  const grants = { noteLists, taskLists, hiddenNotes, hiddenTasks, unlistedNotes: r.unlistedNotes };
  if (r.write === undefined) return grants;
  const w = (r.write ?? {}) as Record<string, unknown>;
  const writeNotes = idList(w.noteLists);
  const writeTasks = idList(w.taskLists);
  const made = w.madeTaskLists === undefined ? [] : idList(w.madeTaskLists);
  const editNotes = w.editNoteLists === undefined ? [] : idList(w.editNoteLists);
  if (!writeNotes || !writeTasks || !made || !editNotes || typeof w.unlistedNotes !== 'boolean') return NO_GRANTS;
  const write = writeWithin(grants, {
    noteLists: writeNotes,
    taskLists: writeTasks,
    unlistedNotes: w.unlistedNotes,
    createTaskLists: w.createTaskLists === true,
    madeTaskLists: made,
    editNoteLists: editNotes,
    editUnlistedNotes: w.editUnlistedNotes === true,
  });
  return write ? { ...grants, write } : grants;
}

export type AgentScope = {
  noteLists: NoteGroup[];
  notes: Note[];
  taskLists: TodoGroup[];
  tasks: TodoItem[];
};

export type AgentScopeData = Pick<AppData, 'notes' | 'noteGroups' | 'todoGroups' | 'todoItems' | 'noteTodoLinks' | 'labels'>;

/** The only way agent code gets at notes and tasks. */
export function agentScope(data: AgentScopeData, grants: AgentGrants): AgentScope {
  const openNoteLists = new Set(grants.noteLists);
  const openTaskLists = new Set(grants.taskLists);
  const hiddenNotes = new Set(grants.hiddenNotes);
  const hiddenTasks = new Set(grants.hiddenTasks);

  const archivedLists = effectivelyArchivedGroupIds(data.noteGroups ?? []);
  const noteLists = noteGroupsInDisplayOrder(data.noteGroups ?? []).filter((g) => openNoteLists.has(g.id) && !archivedLists.has(g.id));
  const noteListIds = new Set(noteLists.map((g) => g.id));
  const notes = (data.notes ?? []).filter((n) => {
    if (n.locked || n.cipher || n.archived || hiddenNotes.has(n.id)) return false;
    // A note whose list no longer exists is in no open list, so it stays closed.
    return n.groupId ? noteListIds.has(n.groupId) : grants.unlistedNotes;
  });

  const taskLists = (data.todoGroups ?? []).filter((g) => openTaskLists.has(g.id) && !g.archived);
  const taskListIds = new Set(taskLists.map((g) => g.id));
  const tasks = (data.todoItems ?? []).filter(
    (t) => !t.archived && !hiddenTasks.has(t.id) && taskListIds.has(t.groupId),
  );
  return { noteLists, notes, taskLists, tasks };
}

/**
 * Finished tasks for the report, archived ones included: the only place where an agent meets an archived record, and it
 * gets its title and dates there, never its details. An open task that was archived stays closed, and so does everything
 * in an archived or closed list and what the user hid.
 */
export function finishedTasks(data: AgentScopeData, grants: AgentGrants): TodoItem[] {
  const openLists = new Set(agentScope(data, grants).taskLists.map((g) => g.id));
  const hidden = new Set(grants.hiddenTasks);
  return (data.todoItems ?? []).filter((t) => openLists.has(t.groupId) && !hidden.has(t.id) && !isTodoOpen(t.status));
}

/** Whether agents may change existing notes where this one is. */
export const mayEditNote = (grants: AgentGrants, note: Pick<Note, 'groupId'>): boolean =>
  note.groupId ? grants.write?.editNoteLists?.includes(note.groupId) === true : grants.write?.editUnlistedNotes === true;
