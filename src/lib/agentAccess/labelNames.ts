/**
 * Labels as an agent reads them. It sees only the names on records it may see: a label that is on closed records alone is
 * not named, not counted, and answers like one that does not exist. Names go through the mask like every other text.
 */
import { labelNameKey, labelsById, labelsOf, type Label, type Note, type TodoItem } from '../../core/model';
import { maskText } from './mask';
import type { AgentScope, AgentScopeData } from './scope';

export const AGENT_LABELS_MAX = 200;

type Labelled = Pick<Note | TodoItem, 'labelIds'>;

/** Labels are replaced, never mutated, when they change. */
const maskedNames = new WeakMap<Label, { name: string; hidden: boolean }>();

export function maskedLabel(label: Label): { name: string; hidden: boolean } {
  const known = maskedNames.get(label);
  if (known) return known;
  const { text, hidden } = maskText(label.name.replace(/\s+/g, ' ').trim());
  const masked = { name: text, hidden: hidden > 0 };
  maskedNames.set(label, masked);
  return masked;
}

/** The names of a record's labels, for a record the agent may see. */
export function labelNamer(data: Pick<AgentScopeData, 'labels'>): (record: Labelled) => string[] {
  const byId = labelsById(data.labels);
  return (record) => (record.labelIds ? labelsOf(record, byId).map((l) => maskedLabel(l).name) : []);
}

/** `labels` for an answer; left out where there are none. */
export const labelsField = (names: string[]): { labels?: string[] } => (names.length ? { labels: names } : {});

/** The labels on what the agent may see, with how many notes and tasks each is on there. */
function used(data: Pick<AgentScopeData, 'labels'>, scope: Pick<AgentScope, 'notes' | 'tasks'>) {
  const byId = labelsById(data.labels);
  const counts = new Map<Label, { notes: number; tasks: number }>();
  const count = (records: readonly Labelled[], what: 'notes' | 'tasks') => {
    for (const record of records) {
      for (const label of record.labelIds ? labelsOf(record, byId) : []) {
        const c = counts.get(label) ?? { notes: 0, tasks: 0 };
        c[what] += 1;
        counts.set(label, c);
      }
    }
  };
  count(scope.notes, 'notes');
  count(scope.tasks, 'tasks');
  return counts;
}

export function labelRows(data: Pick<AgentScopeData, 'labels'>, scope: Pick<AgentScope, 'notes' | 'tasks'>) {
  const rows = [...used(data, scope)]
    .map(([label, c]) => ({ name: maskedLabel(label).name, ...c }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { labels: rows.slice(0, AGENT_LABELS_MAX), more: rows.length > AGENT_LABELS_MAX };
}

/** Whether a record has the label an agent named; null when no record it may see has one of that name. */
export function byLabelName(data: Pick<AgentScopeData, 'labels'>, scope: Pick<AgentScope, 'notes' | 'tasks'>, name: string): ((record: Labelled) => boolean) | null {
  const key = labelNameKey(name);
  const ids = new Set([...used(data, scope).keys()].filter((l) => !maskedLabel(l).hidden && labelNameKey(l.name) === key).map((l) => l.id));
  return key && ids.size ? (record) => record.labelIds?.some((id) => ids.has(id)) === true : null;
}
