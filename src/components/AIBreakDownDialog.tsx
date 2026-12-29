import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppData } from '../AppDataContext';
import { hasUsableConnection } from '../lib/ai/connections';
import { breakdownTask, type BreakdownStep } from '../lib/ai/prompts/breakdown';
import { runAiTask } from '../lib/ai/runTask';
import { copyText } from '../lib/clipboard';
import { useFeatures } from '../lib/features';
import { t, tn } from '../lib/i18n';
import { PATH_SETTINGS } from '../lib/routes';
import { AiResultPanel } from './ai/AiResultPanel';
import type { AiContextChip } from './ai/AiContextChips';
import { IcRefresh, IcSparkles, IcTrash } from './icons';
import { AutoResizeTextarea } from './ui/AutoResizeTextarea';
import { Button } from './ui/Button';
import { useToast } from './ui/Toast';

type Props = {
  open: boolean;
  onClose: () => void;
  task: { title: string; body?: string };
  context: { listName?: string; dueAt?: string; priority?: string; linkedNoteTitle?: string };
  /** Default apply: the host adds these as a checklist in the task's details. */
  onAppendChecklist: (titles: string[]) => boolean | void;
  /**
   * Alternative apply: the host creates one task per step in the same list. `{ created }` reports a
   * partial save: that many of the LAST steps were added (new tasks go in last to first).
   */
  onCreateTasks: (steps: BreakdownStep[]) => boolean | void | { created: number };
  /**
   * Given when the task can have sub-tasks: the host adds one sub-task per step, in order, and this choice is
   * preselected. `{ created }` reports a partial save: that many of the FIRST steps were added.
   */
  onCreateSubtasks?: (steps: BreakdownStep[]) => boolean | void | { created: number };
};

type Row = { rowId: string; title: string; detail?: string };
type Mode = 'checklist' | 'tasks' | 'subtasks';

const MAX_CHARS = 16_000;

/**
 * "Break down": splits a task into steps. The steps can be edited or removed; nothing is
 * written until the user chooses where they go (a checklist in the task's details, or new tasks).
 */
export function AIBreakDownDialog({ open, onClose, task, context, onAppendChecklist, onCreateTasks, onCreateSubtasks }: Props) {
  const { data } = useAppData();
  const { features } = useFeatures();
  const navigate = useNavigate();
  const toast = useToast();

  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [started, setStarted] = useState(false);
  const [mode, setMode] = useState<Mode>(onCreateSubtasks ? 'subtasks' : 'checklist');
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<{ message: string; diagnostic?: string } | null>(null);
  const [blocked, setBlocked] = useState<{ message: string; canOpenSettings: boolean } | null>(null);
  const [connectionLabel, setConnectionLabel] = useState('');
  const [modelLabel, setModelLabel] = useState('');
  const [fellBack, setFellBack] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const seq = useRef(0);
  const generated = useRef<Map<string, string>>(new Map());

  useEffect(() => () => abortRef.current?.abort(), []);

  if (!open || !features.ai) return null;

  const configured = hasUsableConnection(data.aiSettings);

  const breakDown = async () => {
    setBusy(true);
    setError(null);
    setBlocked(null);
    setTruncated(false);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const result = await runAiTask({
        task: breakdownTask,
        input: { title: task.title, body: task.body, ...context },
        settings: data.aiSettings,
        features: { ai: features.ai, aiPeople: features.aiPeople, aiFocusNote: features.aiFocusNote },
        signal: ctrl.signal,
      });
      if (!result.ok) {
        if (result.reason === 'cancelled') return;
        if (result.reason === 'not-configured' || result.reason === 'capability' || result.reason === 'blocked-people') {
          setBlocked({ message: result.message, canOpenSettings: true });
        } else if (result.reason === 'policy') {
          setBlocked({ message: result.message, canOpenSettings: false });
        } else {
          setError({ message: result.message, diagnostic: result.diagnostic });
        }
        return;
      }
      setConnectionLabel(result.connectionName);
      setModelLabel(result.model);
      setFellBack(result.fellBack);
      setTruncated(result.stopReason === 'length');
      const fresh = result.value.map((s) => ({ rowId: `s${++seq.current}`, title: s.title, detail: s.detail }));
      generated.current = new Map(fresh.map((r) => [r.rowId, r.title]));
      setRows(fresh);
      setStarted(true);
    } finally {
      if (abortRef.current === ctrl) {
        setBusy(false);
        abortRef.current = null;
      }
    }
  };

  const edited = rows.length !== generated.current.size || rows.some((r) => generated.current.get(r.rowId) !== r.title);
  const regenerate = () => {
    if (edited && !window.confirm(t('Regenerate replaces the steps, including your edits and removals. Continue?'))) return;
    void breakDown();
  };

  const kept = rows.map((r) => ({ title: r.title.trim(), detail: r.detail })).filter((r) => r.title);
  const canApply = kept.length > 0 && !truncated;

  const apply = () => {
    if (!canApply) return;
    const steps = kept.map((r) => (r.detail ? { title: r.title, detail: r.detail } : { title: r.title }));
    const subtasks = mode === 'subtasks' && !!onCreateSubtasks;
    const done: boolean | void | { created: number } =
      mode === 'checklist'
        ? onAppendChecklist(kept.map((r) => r.title))
        : subtasks
          ? onCreateSubtasks(steps)
          : onCreateTasks(steps);
    if (done && typeof done === 'object' && done.created > 0) {
      // Keep only the steps still missing so a retry cannot duplicate: new tasks go in last to first, sub-tasks first to last.
      const total = kept.length;
      const named = rows.filter((r) => r.title.trim());
      const left = subtasks ? named.slice(done.created) : named.slice(0, Math.max(0, total - done.created));
      const missing = new Set(left.map((r) => r.rowId));
      setRows((cur) => cur.filter((r) => missing.has(r.rowId)));
      setError({
        message: t('{created} of {total} tasks were created before saving stopped. The steps not created are still here; nothing was duplicated.', {
          created: done.created,
          total,
        }),
      });
      return;
    }
    if (done === false || (done && typeof done === 'object')) {
      setError({ message: t('The steps could not be saved (saving is blocked or the task is gone). Nothing was changed; they are still here.') });
      return;
    }
    onClose();
  };

  const copy = async () => {
    if (kept.length === 0) return;
    if (await copyText(kept.map((r) => `- [ ] ${r.title}`).join('\n'))) toast.showSuccess(t('Copied'), t('The steps are on your clipboard.'));
    else toast.showWarning(t('Could not copy'), t('Select the steps and copy them by hand.'));
  };

  const sent = [task.title.trim(), task.body?.trim()].filter(Boolean).join('\n\n').slice(0, MAX_CHARS);
  const chips: AiContextChip[] = [
    { label: t('Task'), detail: t('{n} characters', { n: sent.length }), sent: sent || undefined },
    ...(context.listName ? [{ label: t('List'), detail: context.listName }] : []),
  ];

  const blockedView =
    blocked ??
    (!configured
      ? {
          message:
            t("AI is not connected yet. Open Settings → AI Assistant to set it up."),
          canOpenSettings: true,
        }
      : null);

  return (
    <AiResultPanel
      open
      title={t('Break down')}
      connectionLabel={connectionLabel || undefined}
      modelLabel={modelLabel || undefined}
      chips={chips}
      status={blockedView ? 'blocked' : busy ? 'running' : 'ready'}
      message={blockedView?.message}
      blockedAction={
        blockedView?.canOpenSettings
          ? {
              label: t('Open AI settings'),
              onClick: () => {
                onClose();
                navigate(`${PATH_SETTINGS}#ai`);
              },
            }
          : undefined
      }
      truncated={truncated}
      applyLabel={
        mode === 'checklist'
          ? t('Add checklist to details')
          : mode === 'subtasks' && onCreateSubtasks
            ? tn(kept.length, 'Add {n} sub-task', 'Add {n} sub-tasks')
            : tn(kept.length, 'Create {n} task', 'Create {n} tasks')
      }
      onCopy={started && kept.length > 0 ? () => void copy() : undefined}
      onApply={started && rows.length > 0 ? apply : undefined}
      applyDisabled={!canApply}
      onRegenerate={started ? regenerate : undefined}
      onClose={onClose}
    >
      {fellBack && connectionLabel ? (
        <p className="ai-dialog__fallback muted small">
          {t('The connection chosen for this was not available, so “{name}” was used.', { name: connectionLabel })}
        </p>
      ) : null}
      <p className="muted small" style={{ marginTop: 0 }}>
        {t('The assistant suggests small steps for “{title}”. Edit or remove any of them; nothing is saved until you choose where they go.', {
          title: task.title,
        })}
      </p>
      {!started ? (
        <div className="row" style={{ marginTop: 10, marginBottom: 12 }}>
          <Button
            type="button"
            variant="primary"
            icon={busy ? <IcRefresh size={16} className="ai-spin" /> : <IcSparkles size={16} />}
            onClick={() => void breakDown()}
            disabled={busy || !task.title.trim()}
          >
            {t('Break down')}
          </Button>
        </div>
      ) : null}

      {error ? (
        <>
          <div className="ai-dialog__error" role="alert" style={{ marginBottom: 12 }}>
            {error.message}
          </div>
          {error.diagnostic ? (
            <details className="ai-panel__diagnostic">
              <summary>{t('Diagnostic details')}</summary>
              <pre>{error.diagnostic}</pre>
            </details>
          ) : null}
        </>
      ) : null}

      {started ? (
        <>
          <ul className="ai-extract-list">
            {rows.map((r) => (
              <li key={r.rowId} className="ai-extract-row">
                <div className="ai-extract-row__main">
                  <AutoResizeTextarea
                    className="textarea"
                    value={r.title}
                    onChange={(v) => setRows((cur) => cur.map((x) => (x.rowId === r.rowId ? { ...x, title: v } : x)))}
                    minRows={1}
                    maxRows={4}
                    submitMode="mod"
                    ariaLabel={t('Step title')}
                  />
                  {r.detail ? (
                    <p className="muted small" style={{ margin: '4px 0 0' }}>
                      {r.detail}
                    </p>
                  ) : null}
                </div>
                <div className="ai-extract-row__meta">
                  <button
                    type="button"
                    className="ai-extract-row__discard"
                    aria-label={t('Remove step')}
                    title={t('Remove step')}
                    onClick={() => setRows((cur) => cur.filter((x) => x.rowId !== r.rowId))}
                  >
                    <IcTrash size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <fieldset className="ai-breakdown__mode">
            <legend className="muted small">{t('Where should the steps go?')}</legend>
            {onCreateSubtasks ? (
              <label>
                <input type="radio" name="breakdown-mode" checked={mode === 'subtasks'} onChange={() => setMode('subtasks')} />{' '}
                {t('Add as sub-tasks of this task')}
              </label>
            ) : null}
            <label>
              <input type="radio" name="breakdown-mode" checked={mode === 'checklist'} onChange={() => setMode('checklist')} />{' '}
              {t("Add as a checklist in the task's details")}
            </label>
            <label>
              <input type="radio" name="breakdown-mode" checked={mode === 'tasks'} onChange={() => setMode('tasks')} />{' '}
              {t('Create separate tasks in the same list')}
            </label>
          </fieldset>
        </>
      ) : null}
    </AiResultPanel>
  );
}
