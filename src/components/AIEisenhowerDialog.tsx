import { useMemo, useRef, useState } from 'react';
import { legacyBodyPlainText } from '../features/todos/todoBody';
import { toLocalDatetimeValue } from '../lib/datetime';
import { eisenhowerTask, type EisenhowerItem } from '../lib/ai/prompts/eisenhower';
import { planningQuadrantFromItem, PLANNING_QUADRANT_META } from '../lib/planningMatrix';
import { useAiRun } from '../lib/ai/useAiRun';
import { t, tn } from '../lib/i18n';
import type { TodoGroup, TodoItem } from '../model';
import { AiResultPanel } from './ai/AiResultPanel';
import type { AiContextChip } from './ai/AiContextChips';
import { IcRefresh, IcSparkles } from './icons';
import { Button } from './ui/Button';

type Props = {
  open: boolean;
  onClose: () => void;
  /** The unsorted tasks to classify. */
  tasks: TodoItem[];
  groups: TodoGroup[];
  /** Writes the two axes for the accepted rows; false when saving did not happen. */
  onApply: (assignments: Array<{ id: string; important: boolean; urgent: boolean }>) => boolean;
  /** Team members a task can be handed to. Only names are shown here; they are never sent to the model. */
  delegates?: Array<{ id: string; name: string; teamName?: string }>;
  /** Adds one new task for that person (title only); false when saving did not happen. */
  onDelegate?: (personId: string, title: string) => boolean;
  /** The notes a task is linked to (title and start of the text); sent with the task as background. */
  notesFor?: (taskId: string) => Array<{ title: string; text: string }>;
};

const MAX_TASKS = 40;

type Row = {
  id: string;
  important: boolean;
  urgent: boolean;
  reason?: string;
  include: boolean;
};

/**
 * "Classify with AI": suggests the two Eisenhower axes for tasks that have none. Each suggestion
 * can be edited or left out, and nothing is written until Apply. Only the two axes are touched.
 */
export function AIEisenhowerDialog({ open, onClose, tasks, groups, onApply, delegates, onDelegate, notesFor }: Props) {
  const run = useAiRun(eisenhowerTask);
  const [rows, setRows] = useState<Row[]>([]);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [delegated, setDelegated] = useState<Record<string, string>>({});
  const suggested = useRef<Map<string, { important: boolean; urgent: boolean }>>(new Map());

  const sent = useMemo(() => tasks.slice(0, MAX_TASKS), [tasks]);
  const byId = useMemo(() => new Map(sent.map((todo) => [todo.id, todo])), [sent]);
  const groupName = (todo: TodoItem) => groups.find((g) => g.id === todo.groupId)?.name;

  if (!open || !run.enabled) return null;

  /** Rows the user changed, left out, or picked a delegate for would be lost by asking again. */
  const edited =
    Object.entries(picked).some(([id, person]) => person && !delegated[id]) ||
    rows.some((r) => {
      const was = suggested.current.get(r.id);
      return !r.include || !was || was.important !== r.important || was.urgent !== r.urgent;
    });
  const regenerate = () => {
    if (edited && !window.confirm(t('Regenerate replaces the suggestions, including the changes you made. Continue?'))) return;
    void classify();
  };

  const classify = async () => {
    setRows([]);
    setApplyError(null);
    setPicked({});
    const result = await run.run({
      input: {
        tasks: sent.map((todo) => {
          const notes = notesFor?.(todo.id) ?? [];
          return {
            id: todo.id,
            title: todo.title,
            body: legacyBodyPlainText(todo) || undefined,
            due: todo.dueAt ? toLocalDatetimeValue(todo.dueAt).slice(0, 10) || undefined : undefined,
            priority: todo.priority,
            list: groupName(todo),
            ...(notes.length > 0 ? { notes } : {}),
          };
        }),
      },
    });
    if (result?.ok) {
      const fresh = result.value.filter((i: EisenhowerItem) => byId.has(i.id)).map((i: EisenhowerItem) => ({ ...i, include: true }));
      suggested.current = new Map(fresh.map((r: Row) => [r.id, { important: r.important, urgent: r.urgent }]));
      setRows(fresh);
    }
  };

  const chosen = rows.filter((r) => r.include);
  const apply = () => {
    if (chosen.length === 0 || run.truncated) return;
    if (onApply(chosen.map(({ id, important, urgent }) => ({ id, important, urgent }))) === false) {
      setApplyError(t('The tasks could not be saved (saving is blocked right now). Nothing was changed.'));
      return;
    }
    onClose();
  };

  const delegateTask = (taskId: string) => {
    const title = byId.get(taskId)?.title;
    const person = delegates?.find((d) => d.id === picked[taskId]);
    if (!title || !person || !onDelegate || delegated[taskId]) return;
    if (!onDelegate(person.id, title)) {
      setApplyError(t('The task could not be saved for {name} (saving is blocked right now). Nothing was changed.', { name: person.name }));
      return;
    }
    setApplyError(null);
    setDelegated((cur) => ({ ...cur, [taskId]: person.name }));
  };
  const listArchived = (todo: TodoItem | undefined) => !!todo && groups.find((g) => g.id === todo.groupId)?.archived === true;
  const canDelegate = !!onDelegate && (delegates?.length ?? 0) > 0;

  const patch = (id: string, change: Partial<Row>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const quadrantTitle = (r: Row) =>
    PLANNING_QUADRANT_META.find(
      (m) =>
        m.id ===
        planningQuadrantFromItem({
          planImportant: r.important,
          planUrgent: r.urgent,
        }),
    )?.title ?? '';
  const missing = sent.filter((todo) => !rows.some((r) => r.id === todo.id));

  const chips: AiContextChip[] = [
    {
      label: t('Tasks'),
      detail: notesFor
        ? tn(
            sent.length,
            '{n} task: titles, details, due dates, priority and list names, plus the start of any linked notes',
            '{n} tasks: titles, details, due dates, priority and list names, plus the start of any linked notes',
          )
        : tn(sent.length, '{n} task: titles, details, due dates, priority and list names', '{n} tasks: titles, details, due dates, priority and list names'),
      sent: sent.map((todo) => `${todo.title}${todo.dueAt ? ` (due ${toLocalDatetimeValue(todo.dueAt).slice(0, 10)})` : ''}`).join('\n') || undefined,
    },
  ];

  return (
    <AiResultPanel
      open
      title={t('Classify with AI')}
      connectionLabel={run.connectionLabel || undefined}
      modelLabel={run.modelLabel || undefined}
      chips={chips}
      status={run.blockedView ? 'blocked' : run.busy ? 'running' : 'ready'}
      message={run.blockedView?.message}
      blockedAction={
        run.blockedView?.canOpenSettings
          ? {
              label: t('Open AI settings'),
              onClick: () => run.openSettings(onClose),
            }
          : undefined
      }
      truncated={run.truncated}
      closeLabel={rows.length === 0 ? t('Close') : undefined}
      applyLabel={tn(chosen.length, 'Apply to {n} task', 'Apply to {n} tasks')}
      onApply={rows.length > 0 ? apply : undefined}
      applyDisabled={run.truncated || chosen.length === 0}
      onRegenerate={rows.length > 0 ? regenerate : undefined}
      onClose={onClose}
    >
      {run.fellBack && run.connectionLabel ? (
        <p className="ai-dialog__fallback muted small">{t('The connection chosen for this was not available, so “{name}” was used.', { name: run.connectionLabel })}</p>
      ) : null}
      <p className="muted small" style={{ marginTop: 0 }}>
        {t(
          'Suggests whether each task is important and urgent. Only those two settings change, and only for the rows you keep ticked. You can undo it right after.',
        )}
      </p>
      {tasks.length > MAX_TASKS ? (
        <p className="muted small">{t('Only the first {n} of {total} tasks are classified at a time.', { n: MAX_TASKS, total: tasks.length })}</p>
      ) : null}
      {rows.length === 0 ? (
        <div className="row" style={{ marginTop: 10, marginBottom: 12 }}>
          <Button
            type="button"
            variant="primary"
            icon={run.busy ? <IcRefresh size={16} className="ai-spin" /> : <IcSparkles size={16} />}
            onClick={() => void classify()}
            disabled={run.busy || sent.length === 0}
          >
            {tn(sent.length, 'Classify {n} task', 'Classify {n} tasks')}
          </Button>
        </div>
      ) : null}

      {run.error || applyError ? (
        <>
          <div className="ai-dialog__error" role="alert" style={{ marginBottom: 12 }}>
            {applyError ?? run.error?.message}
          </div>
          {run.error?.diagnostic && !applyError ? (
            <details className="ai-panel__diagnostic">
              <summary>{t('Diagnostic details')}</summary>
              <pre>{run.error.diagnostic}</pre>
            </details>
          ) : null}
        </>
      ) : null}

      {rows.length > 0 ? (
        <>
          <ul className="ai-extract-list">
            {rows.map((r) => (
              <li key={r.id} className="ai-extract-row">
                <div className="ai-extract-row__main">
                  <label className="ai-eisenhower__include">
                    <input
                      type="checkbox"
                      checked={r.include}
                      aria-label={t('Include {title}', { title: byId.get(r.id)?.title ?? t('task') })}
                      onChange={(e) => patch(r.id, { include: e.target.checked })}
                    />
                    <strong>{byId.get(r.id)?.title}</strong>
                  </label>
                  {r.reason ? (
                    <p className="muted small" style={{ margin: '4px 0 0' }}>
                      {r.reason}
                    </p>
                  ) : null}
                  {canDelegate && !r.important && r.urgent && !listArchived(byId.get(r.id)) ? (
                    delegated[r.id] ? (
                      <p className="muted small" style={{ margin: '4px 0 0' }}>{t('Added to {name} as a task.', { name: delegated[r.id] })}</p>
                    ) : (
                      <div className="row" style={{ gap: 8, marginTop: 6 }}>
                        <select
                          className="input"
                          aria-label={t('Delegate {title} to', { title: byId.get(r.id)?.title ?? t('task') })}
                          value={picked[r.id] ?? ''}
                          onChange={(e) =>
                            setPicked((cur) => ({
                              ...cur,
                              [r.id]: e.target.value,
                            }))
                          }
                        >
                          <option value="">{t('Choose a person…')}</option>
                          {delegates?.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.teamName ? `${d.name} (${d.teamName})` : d.name}
                            </option>
                          ))}
                        </select>
                        <Button type="button" variant="ghost" size="sm" disabled={!picked[r.id]} onClick={() => delegateTask(r.id)}>
                          {t('Add as a task for {name}', { name: delegates?.find((d) => d.id === picked[r.id])?.name ?? '…' })}
                        </Button>
                      </div>
                    )
                  ) : null}
                </div>
                <div className="ai-extract-row__meta">
                  <label className="small">
                    <input
                      type="checkbox"
                      checked={r.important}
                      onChange={(e) => patch(r.id, { important: e.target.checked })}
                      aria-label={t('Important')}
                    />{' '}
                    {t('Important')}
                  </label>
                  <label className="small">
                    <input type="checkbox" checked={r.urgent} onChange={(e) => patch(r.id, { urgent: e.target.checked })} aria-label={t('Urgent')} />{' '}
                    {t('Urgent')}
                  </label>
                  <span className="pill">{quadrantTitle(r)}</span>
                </div>
              </li>
            ))}
          </ul>
          {missing.length > 0 ? (
            <p className="muted small">{tn(missing.length, 'No suggestion for {n} task: {titles}.', 'No suggestion for {n} tasks: {titles}.', {
                titles: missing.map((todo) => todo.title).join(', '),
              })}</p>
          ) : null}
        </>
      ) : null}
    </AiResultPanel>
  );
}
