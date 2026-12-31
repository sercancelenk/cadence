/**
 * An agent puts labels on one note or task, or takes them off, by name. The record's list must be open to it for writing;
 * nothing else in the record changes, not even its date. A name that is not there yet becomes a new label.
 *
 * Whether a name was already there is not said: a label that is only on closed records would show itself that way. One
 * way is left and accepted: the answer has the stored spelling, so an agent that guesses a whole name in an odd case can
 * check whether that label exists, ten names a call. Every miss leaves a label the user sees and counts for the brake.
 * The way out would be two labels of one name for the user. A label whose name is hidden from agents is never matched, not even
 * with an error: guesses in another case or with the other i would find out what it says.
 */
import { changeLabels } from '../../core/actions/labels';
import { cleanLabelName, LABEL_NAME_MAX, labelNameKey, labelsById, labelsOf, nextLabelColor, type AppData } from '../../core/model';
import { maskedLabel, labelNamer, labelsField } from './labelNames';
import { maskText } from './mask';
import { agentScope, NO_WRITE, type AgentGrants } from './scope';
import { answer } from './view';
import {
  AGENT_LABELS_CHANGE_MAX,
  derivedId,
  fail,
  hasMask,
  oneLine,
  taskAnswer,
  type AgentUndo,
  type AgentWriteContext,
  type AgentWriteOutcome,
  type AgentWriteRequest,
} from './writeCommon';

type LabelRequest = Extract<AgentWriteRequest, { tool: 'set_labels' }>;
type LabelUndo = Extract<AgentUndo, { kind: 'labels' }>;

/** The names, each once; null when it is not a list of names. */
function names(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > AGENT_LABELS_CHANGE_MAX) return null;
  const byKey = new Map<string, string>();
  for (const v of value) {
    // As it is stored, so that what is checked for a secret is what the label will say.
    const name = cleanLabelName(oneLine(v, LABEL_NAME_MAX) ?? '');
    if (!name || !labelNameKey(name)) return null;
    if (!byKey.has(labelNameKey(name))) byKey.set(labelNameKey(name), name);
  }
  return [...byKey.values()];
}

export function setLabels(data: AppData, grants: AgentGrants, r: LabelRequest, ctx: AgentWriteContext): AgentWriteOutcome {
  const add = names(r.add);
  const remove = names(r.remove);
  if (typeof r.id !== 'string' || !add || !remove || add.length + remove.length === 0) return fail('bad_request');
  const removeKeys = new Set(remove.map(labelNameKey));
  if (add.some((n) => removeKeys.has(labelNameKey(n)))) return fail('bad_request');

  const scope = agentScope(data, grants);
  const note = scope.notes.find((n) => n.id === r.id);
  const task = note ? undefined : scope.tasks.find((t) => t.id === r.id);
  const record = note ?? task;
  if (!record) return fail('not_found');
  const write = grants.write ?? NO_WRITE;
  const writable = task ? write.taskLists.includes(task.groupId) : note!.groupId ? write.noteLists.includes(note!.groupId) : write.unlistedNotes;
  if (!writable) return fail('read_only');
  if (hasMask(...add, ...remove)) return fail('has_mask');
  // It would come back masked, and a label is no place for a secret.
  if (add.some((n) => maskText(n).hidden > 0 || maskText(n.replace(/[\u200c\u200d\ufe0f]/g, '')).hidden > 0)) return fail('hidden_value');

  const has = new Set(record.labelIds);
  const removed = labelsOf(record, labelsById(data.labels))
    .filter((l) => !maskedLabel(l).hidden && removeKeys.has(labelNameKey(l.name)))
    .map((l) => l.id);
  let next = data;
  const readable = new Map((data.labels ?? []).filter((l) => !maskedLabel(l).hidden).map((l) => [labelNameKey(l.name), l.id]));
  const added: string[] = [];
  const created: string[] = [];
  for (const name of add) {
    let id = readable.get(labelNameKey(name));
    if (id === undefined) {
      id = created.length === 0 ? ctx.newId : derivedId(ctx.newId, created.length);
      if (next.labels?.some((l) => l.id === id)) return fail('bad_request');
      const at = ctx.now.toISOString();
      const label = { id, name, color: nextLabelColor(next.labels), createdAt: at, updatedAt: at };
      next = { ...next, labels: [...(next.labels ?? []), label] };
      created.push(id);
    }
    if (!has.has(id)) added.push(id);
  }
  next = changeLabels(next, note ? { noteIds: [note.id] } : { todoIds: [task!.id] }, { add: added, remove: removed });

  const shown = (d: AppData, extra: Record<string, unknown> = {}) => {
    if (task) return taskAnswer(d, grants, d.todoItems.find((t) => t.id === task.id)!, extra);
    const now = d.notes.find((n) => n.id === note!.id)!;
    return answer({ ...extra, note: { id: now.id, listId: now.groupId || null, labels: [], ...labelsField(labelNamer(d)(now)) } }, [now.id]);
  };
  if (added.length + removed.length === 0) return { ok: true, data, answer: shown(data, { unchanged: true }), undo: null };
  const places = removed.map((id) => ({ id, at: record.labelIds!.indexOf(id) }));
  return {
    ok: true,
    data: next,
    answer: shown(next),
    undo: { kind: 'labels', id: record.id, added, removed: places, ...(created.length ? { created } : {}) },
  };
}

/** Takes the change back: what it put on goes, what it took off returns. What the user did to other labels since stays. */
export function undoLabels(data: AppData, undo: LabelUndo): { ok: true; data: AppData } | { ok: false; error: 'gone' } {
  const record = data.notes.find((n) => n.id === undo.id) ?? data.todoItems.find((t) => t.id === undo.id);
  if (!record) return { ok: false, error: 'gone' };
  const known = labelsById(data.labels);
  const before = record.labelIds ?? [];
  const ids = before.filter((id) => !undo.added.includes(id));
  for (const { id, at } of [...undo.removed].sort((a, b) => a.at - b.at)) {
    if (known.has(id) && !ids.includes(id)) ids.splice(at, 0, id);
  }
  const labelIds = ids.length ? ids : undefined;
  const put = <T extends { id: string; labelIds?: string[] }>(records: T[]): T[] => records.map((r) => (r.id === record.id ? { ...r, labelIds } : r));
  const changed = ids.length !== before.length || ids.some((id, i) => id !== before[i]);
  const back = changed ? { ...data, notes: put(data.notes), todoItems: put(data.todoItems) } : data;
  // A label it made goes too, unless it is on something else by now or the user gave it a name or colour.
  const inUse = new Set([...back.notes, ...back.todoItems].flatMap((r) => r.labelIds ?? []));
  const going = new Set((undo.created ?? []).filter((id) => !inUse.has(id) && known.get(id)?.updatedAt === known.get(id)?.createdAt));
  const labels = back.labels?.filter((l) => !going.has(l.id));
  if (!changed && labels?.length === data.labels?.length) return { ok: false, error: 'gone' };
  return { ok: true, data: labels?.length === data.labels?.length ? back : { ...back, labels } };
}
