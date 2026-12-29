import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppData } from '../AppDataContext';
import type { AIMessage } from '../lib/ai';
import { hasUsableConnection } from '../lib/ai/connections';
import { coachTask } from '../lib/ai/prompts/coach';
import { runAiTask } from '../lib/ai/runTask';
import { useFeatures } from '../lib/features';
import { t, tx } from '../lib/i18n';
import { PATH_SETTINGS } from '../lib/routes';
import { Button } from './ui/Button';
import { AppModal } from './ui/AppModal';
import { MarkdownView } from './ui/MarkdownEditor';
import { AutoResizeTextarea } from './ui/AutoResizeTextarea';
import { AiContextChips, type AiContextChip } from './ai/AiContextChips';
import { AiLegacyNotice } from './ai/AiLegacyNotice';
import { IcAlertTriangle, IcRefresh, IcSparkles } from './icons';

type Props = {
  open: boolean;
  onClose: () => void;
  /** The task we are reasoning about. */
  task: { title: string; body?: string };
  /** `people` when the task or goal belongs to a person: it then needs a connection allowed for people data. */
  dataClass?: 'content' | 'people';
  /** Extra context the model gets and the user sees as chips. */
  context?: { listName?: string; dueAt?: string; priority?: string; linkedNoteTitle?: string };
  /** Optional callback when the user clicks "Save to task". */
  onAppendToBody?: (markdown: string) => boolean | void;
};

type Lens = 'plan' | 'risks' | 'first15';

const LENSES: { value: Lens; label: string }[] = [
  { value: 'plan', label: t('Plan') },
  { value: 'risks', label: t('Risks') },
  { value: 'first15', label: t('First 15 minutes') },
];

/** The follow-up the Continue button sends. It is part of the conversation but never shown as the user's words. */
const CONTINUE_MESSAGE =
  'Please continue from exactly where you left off — do not repeat anything you already wrote, just resume the next character.';

type Turn = {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  /** A message the app sent on the user's behalf (Continue): kept in the conversation, not displayed. */
  hidden?: boolean;
  /**
   * Only meaningful on assistant turns. Captures whether the model was cut off by the token
   * budget so the UI can offer a "Continue" affordance without guessing from the trailing text.
   */
  stopReason?: 'stop' | 'length' | 'other';
};

/**
 * Modal that asks the configured model how to approach a task (the `ai.coach` task).
 *
 * The first request is built from the task itself and is shown as context chips, never as a
 * message the user supposedly typed. Follow-ups are the user's own words. The prompt, the
 * lens text and the stored legacy instructions are handled inside `runAiTask`; nothing of
 * that is shown or editable here. Every open is a fresh question.
 */
export function AIAssistantDialog({ open, onClose, task, dataClass, context, onAppendToBody }: Props) {
  const { data } = useAppData();
  const { features } = useFeatures();
  const navigate = useNavigate();
  const aiSettings = data.aiSettings;

  const [turns, setTurns] = useState<Turn[]>([]);
  const [lens, setLens] = useState<Lens>('plan');
  const [followup, setFollowup] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; diagnostic?: string; settings?: boolean } | null>(null);
  const [connectionLabel, setConnectionLabel] = useState('');
  const [modelLabel, setModelLabel] = useState('');
  const [fellBack, setFellBack] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const turnIdRef = useRef(0);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  // Reset whenever the dialog is reopened so each open starts fresh.
  useEffect(() => {
    if (!open) return;
    setTurns([]);
    setLens('plan');
    setFollowup('');
    setError(null);
    setBusy(false);
    setConnectionLabel('');
    setModelLabel('');
    setFellBack(false);
    abortRef.current?.abort();
    abortRef.current = null;
    turnIdRef.current = 0;
  }, [open]);

  // Scroll to bottom on new content.
  useEffect(() => {
    if (!scrollerRef.current) return;
    scrollerRef.current.scrollTop = scrollerRef.current.scrollHeight;
  }, [turns, busy]);

  // Cancel any in-flight request when the dialog closes/unmounts.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;
  // Defence in depth — if a parent forgets to gate this dialog under the `features.ai` policy,
  // the dialog itself refuses to open.
  if (!features.ai) return null;

  /**
   * Runs the opening request (`pending` empty) or a follow-up (`pending` = the conversation so
   * far, ending with the user's new message). The opening request is never part of `pending`.
   */
  const send = async (pending: Turn[], withLens: Lens, userTurn?: Turn) => {
    setBusy(true);
    setError(null);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const conversation: AIMessage[] = pending.map((turn) => ({ role: turn.role, content: turn.content }));
      const result = await runAiTask({
        task: coachTask,
        input: { title: task.title, body: task.body, ...context },
        options: { lens: withLens },
        dataClass,
        settings: aiSettings,
        features: { ai: features.ai, aiPeople: features.aiPeople, aiFocusNote: features.aiFocusNote },
        legacyFocusNote: aiSettings?.systemPrompt,
        conversation,
        signal: ctrl.signal,
      });
      if (!result.ok) {
        // The question did not get an answer: take it back out of the conversation (so a retry cannot
        // leave two user turns in a row) and hand its text back to the input.
        if (userTurn) {
          setTurns((cur) => cur.filter((turn) => turn.id !== userTurn.id));
          if (!userTurn.hidden) setFollowup((cur) => cur || userTurn.content);
        }
        if (result.reason !== 'cancelled') {
          // These are fixed in Settings; a policy block is not something the user can change.
          const settings =
            result.reason === 'not-configured' || result.reason === 'capability' || result.reason === 'blocked-people';
          setError({ message: result.message, diagnostic: result.diagnostic, settings });
        }
        return;
      }
      setConnectionLabel(result.connectionName);
      setModelLabel(result.model);
      setFellBack(result.fellBack);
      setTurns((cur) => [
        ...cur,
        { id: ++turnIdRef.current, role: 'assistant', content: result.value, stopReason: result.stopReason },
      ]);
    } finally {
      if (abortRef.current === ctrl) {
        setBusy(false);
        abortRef.current = null;
      }
    }
  };

  const startInitial = () => {
    if (busy || turns.length > 0) return;
    void send([], lens);
  };

  const changeLens = (next: Lens) => {
    setLens(next);
    // Once there is an answer, a different lens means a fresh answer, not a follow-up.
    if (turns.length === 0 || busy) return;
    setTurns([]);
    void send([], next);
  };

  const sendFollowup = (text: string, hidden = false) => {
    const turn: Turn = { id: ++turnIdRef.current, role: 'user', content: text, hidden };
    const next = [...turns, turn];
    setTurns(next);
    void send(next, lens, turn);
  };

  const submitFollowup = (e: FormEvent) => {
    e.preventDefault();
    const text = followup.trim();
    if (!text || busy) return;
    setFollowup('');
    sendFollowup(text);
  };

  const lastAssistant = [...turns].reverse().find((turn) => turn.role === 'assistant');
  const canSaveToTask = !!onAppendToBody && !!lastAssistant?.content;

  /**
   * The latest assistant turn was cut off by the token budget — the provider explicitly reported
   * `stop_reason: 'max_tokens'` (or its equivalent). We do not trust heuristics on the trailing
   * text: code blocks legitimately end with `>` or `}`, and clean prose can end on a bullet.
   */
  const lastWasTruncated = !busy && lastAssistant?.stopReason === 'length';

  const continueGeneration = () => {
    if (busy) return;
    sendFollowup(CONTINUE_MESSAGE, true);
  };

  const openSettings = () => {
    onClose();
    navigate(`${PATH_SETTINGS}#ai`);
  };

  const saveToTask = () => {
    if (!lastAssistant) return;
    if (onAppendToBody?.(lastAssistant.content) === false) {
      setError({
        message: t('The answer could not be saved to the task (saving is blocked or the task is gone). It is still here, so you can copy it.'),
      });
    }
  };

  const bodyText = task.body?.trim() ?? '';
  const chips: AiContextChip[] = [
    {
      label: t('Task'),
      detail: bodyText
        ? t('details included ({n} characters)', { n: bodyText.length })
        : t('title only'),
      sent: bodyText ? `${task.title.trim()}\n\n${bodyText}` : task.title.trim(),
    },
    ...(context?.listName ? [{ label: t('List'), detail: context.listName }] : []),
    ...(context?.dueAt ? [{ label: t('Due'), detail: context.dueAt }] : []),
    ...(context?.priority ? [{ label: t('Priority'), detail: context.priority }] : []),
    ...(context?.linkedNoteTitle ? [{ label: t('Linked note'), detail: context.linkedNoteTitle }] : []),
    ...(dataClass === 'people'
      ? [{ label: t('People data'), detail: t('this person’s task or goal, sent only to a connection you allowed for it') }]
      : []),
  ];

  const followupFooter =
    turns.length > 0 ? (
      <form className="ai-dialog__followup" onSubmit={submitFollowup}>
        <AutoResizeTextarea
          className="textarea ai-dialog__followup-input"
          placeholder={t('Ask a follow-up — Enter to send, Shift+Enter for a new line')}
          value={followup}
          onChange={setFollowup}
          minRows={1}
          maxRows={5}
          submitMode="enter"
          disabled={busy}
          onSubmit={() => {
            const text = followup.trim();
            if (!text || busy) return;
            setFollowup('');
            sendFollowup(text);
          }}
          ariaLabel={t('Follow-up question')}
        />
        <div className="ai-dialog__actions">
          {lastWasTruncated ? (
            <Button
              type="button"
              variant="ghost"
              onClick={continueGeneration}
              title={t('The provider reported it cut the reply off at the token budget — click to resume.')}
            >
              {t('Continue')}
            </Button>
          ) : null}
          {busy ? (
            <Button type="button" variant="ghost" onClick={() => abortRef.current?.abort()}>
              {t('Stop')}
            </Button>
          ) : (
            <Button type="submit" variant="primary" disabled={!followup.trim()}>
              {t('Send')}
            </Button>
          )}
          {canSaveToTask ? (
            <Button
              type="button"
              variant="secondary"
              onClick={saveToTask}
            >
              {t('Save to task')}
            </Button>
          ) : null}
        </div>
      </form>
    ) : undefined;

  const lensPicker = (
    <label className="field ai-dialog__lens">
      <span>{t('Focus')}</span>
      <select className="input" value={lens} onChange={(e) => changeLens(e.target.value as Lens)} disabled={busy}>
        {LENSES.map((l) => (
          <option key={l.value} value={l.value}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );

  const visibleTurns = turns.filter((turn) => !turn.hidden);

  return (
    <AppModal
      onClose={onClose}
      title={t('AI Assistant')}
      description={trimForDisplay(task.title, 110)}
      icon={<IcSparkles size={18} />}
      size="lg"
      layout="flex"
      showCloseButton
      bodyRef={scrollerRef}
      bodyClassName="ai-dialog__scroll"
      footer={followupFooter}
    >
      {!hasUsableConnection(aiSettings) ? (
        <div className="ai-dialog__empty">
          <p>{t('AI is not connected yet.')}</p>
          <p className="muted small">
            {tx('Set it up in <b>Settings → AI Assistant</b>. Your key stays on this device.', { b: (c) => <strong>{c}</strong> })}
          </p>
          <Button type="button" variant="primary" onClick={openSettings}>
            {t('Open AI settings')}
          </Button>
        </div>
      ) : (
        <>
          <AiLegacyNotice active={features.aiFocusNote && !!aiSettings?.systemPrompt?.trim()} />
          <AiContextChips chips={chips} />
          {fellBack && connectionLabel && !busy ? (
            <p className="ai-dialog__fallback muted small">
              {t('The connection chosen for this was not available, so “{name}” was used.', { name: connectionLabel })}
            </p>
          ) : null}
          {turns.length === 0 && !busy ? (
            <div className="ai-dialog__intro">
              <p>
                {tx('Ask the assistant how to approach {title}. What it will read is listed above; nothing is sent until you ask.', {
                  title: <strong>{trimForDisplay(task.title, 80)}</strong>,
                })}
              </p>
              {lensPicker}
              <Button type="button" variant="primary" icon={<IcSparkles size={16} />} onClick={startInitial}>
                {t('Ask for recommendations')}
              </Button>
            </div>
          ) : (
            <>
              {lensPicker}
              <ul className="ai-thread">
                {visibleTurns.map((turn) => (
                  <li key={turn.id} className={`ai-turn ai-turn--${turn.role}`}>
                    <div className="ai-turn__role">{turn.role === 'user' ? t('You') : t('Assistant')}</div>
                    {turn.role === 'assistant' ? <MarkdownView value={turn.content} /> : <p className="ai-turn__text">{turn.content}</p>}
                    {turn.role === 'assistant' && turn.stopReason === 'length' ? (
                      <p className="ai-turn__truncated muted small">
                        <IcAlertTriangle size={12} />
                        <span>
                          {tx('Response hit the token limit and was cut off — click <b>Continue</b> below to resume from where it stopped.', {
                            b: (c) => <strong>{c}</strong>,
                          })}
                        </span>
                      </p>
                    ) : null}
                  </li>
                ))}
                {busy ? (
                  <li className="ai-turn ai-turn--assistant ai-turn--busy" role="status" aria-live="polite">
                    <div className="ai-turn__role">{t('Assistant')}</div>
                    <p className="ai-turn__text muted">
                      <IcRefresh size={14} className="ai-spin" /> {t('Thinking…')}
                    </p>
                    {turns.length === 0 ? (
                      <Button type="button" variant="ghost" onClick={() => abortRef.current?.abort()}>
                        {t('Stop')}
                      </Button>
                    ) : null}
                  </li>
                ) : null}
              </ul>
              {connectionLabel && !busy && lastAssistant ? (
                <p className="muted small ai-dialog__via">
                  {modelLabel
                    ? t('via {connection} · {model}', { connection: connectionLabel, model: modelLabel })
                    : t('via {connection}', { connection: connectionLabel })}
                </p>
              ) : null}
            </>
          )}
          {error ? (
            <>
              <div className="ai-dialog__error" role="alert">
                {error.message}
              </div>
              {error.diagnostic ? (
                <details className="ai-panel__diagnostic">
                  <summary>{t('Diagnostic details')}</summary>
                  <pre>{error.diagnostic}</pre>
                </details>
              ) : null}
              {error.settings ? (
                <Button type="button" variant="primary" onClick={openSettings}>
                  {t('Open AI settings')}
                </Button>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </AppModal>
  );
}

function trimForDisplay(s: string, n: number): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length <= n ? flat : `${flat.slice(0, n - 1)}…`;
}
