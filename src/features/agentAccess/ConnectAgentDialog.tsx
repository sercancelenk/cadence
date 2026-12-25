import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AppModal } from '../../components/ui/AppModal';
import { Button } from '../../components/ui/Button';
import { useAppDataActions } from '../../providers/AppDataContext';
import { useSession } from '../../providers/AuthContext';
import { NO_GRANTS, type AgentGrants } from '../../lib/agentAccess/scope';
import type { AgentAccessApi, AgentAccessResult, AgentAccessStatus, AgentEntryPlan } from '../../vite-env';
import { AGENTS, agentName } from './agents';
import { AgentListPicker } from './AgentListPicker';
import { SetupSteps, type SetupStep } from './SetupSteps';
import { onlyOpenIn, sameGrants, withoutGoneLists } from './agentLists';

type Step =
  | { at: 'agent' }
  | { at: 'pin' }
  | { at: 'lists' }
  | { at: 'review'; plan: AgentEntryPlan }
  | { at: 'adding' }
  | { at: 'failed'; reason: string; detail: string }
  | { at: 'byHand'; steps: SetupStep[] }
  | { at: 'done' };

const START_AGAIN: Record<string, string> = {
  'claude-code': 'Open a new Claude Code session',
  codex: 'Quit the ChatGPT app and open it again (or start Codex again)',
  cursor: 'Open a new chat in Cursor',
};

/** These ask the user in their own window before they add anything. */
const ASKS_THERE = ['cursor'];

function failureText(reason: string, agent: string): { title: string; text: string } {
  switch (reason) {
    case 'not-found':
      return { title: `Cadence could not find ${agent}`, text: `It looks for a copy signed by its maker in the usual places. You can still add Cadence yourself.` };
    case 'settings':
      return { title: `Cadence does not change these ${agent} settings`, text: 'The file is a link, or written in a way Cadence cannot change safely. You can add Cadence yourself.' };
    case 'timeout':
      return { title: `${agent} did not answer`, text: ASKS_THERE.some((k) => agentName(k) === agent) ? 'Its install question may still be open: say yes there, then try again. You can also add Cadence yourself.' : 'Try again, or add Cadence yourself.' };
    default:
      return { title: `Cadence could not be added to ${agent}`, text: 'Try again, or add Cadence yourself.' };
  }
}

/**
 * Connects one agent: pick it, choose lists and enter the PIN, see what is added to its settings, add it. The PIN is
 * asked before anything exists that could connect. Leaving before the end deletes the key made on the way.
 * @param resume a client whose entry was not added yet
 */
export function ConnectAgentDialog({ api, status, change, resume, asked, onClose }: {
  api: AgentAccessApi;
  status: AgentAccessStatus;
  change: (run: () => Promise<AgentAccessResult>, confirms?: boolean) => Promise<AgentAccessResult>;
  resume?: { id: string; kind: string; entryName: string | null };
  /** The agent a link from outside named: chosen already, everything else is still the user's. */
  asked?: string;
  /** `result`: of disconnecting what was not finished */
  onClose: (result?: AgentAccessResult) => void;
}) {
  const { getLatestSnapshot } = useAppDataActions();
  const { refresh } = useSession();
  const [step, setStep] = useState<Step>(asked ? { at: status.pinSet ? 'lists' : 'pin' } : { at: 'agent' });
  const [kind, setKind] = useState(resume?.kind ?? asked ?? '');
  const [found, setFound] = useState<string[] | null>(null);
  const [grants, setGrants] = useState<AgentGrants>(status.grants ?? NO_GRANTS);
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [repeat, setRepeat] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Made for this agent and not in its settings yet. */
  const pending = useRef<string | null>(resume?.id ?? null);
  const clientId = useRef<string | null>(resume?.id ?? null);
  /** The entry name last on screen. */
  const shownName = useRef(resume?.entryName ?? undefined);
  const openBefore = useRef(status.grants ?? NO_GRANTS).current;
  const wasOff = useRef(!status.enabled).current;
  const agent = agentName(kind) ?? 'the assistant';
  const connected = status.clients.find((c) => c.id === clientId.current)?.connected === true;

  const go = (next: Step) => {
    setError(null);
    setStep(next);
  };
  const guarded = async (run: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await run();
    } catch {
      setError('Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const showByHand = async () => {
    const r = await api.setup({ clientId: clientId.current!, entryName: shownName.current ?? undefined });
    if (r.ok) go({ at: 'byHand', steps: r.steps });
    else setError(r.error);
  };
  const showPlan = async (entryName?: string) => {
    const plan = await api.plan({ clientId: clientId.current!, entryName });
    if (!plan.ok) setError(plan.error);
    else {
      shownName.current = plan.entryName;
      if (plan.state === 'unknown') go({ at: 'failed', reason: 'settings', detail: '' });
      else go({ at: 'review', plan });
    }
  };

  useEffect(() => {
    void api.agents().then(
      (r) => setFound(r.found),
      () => setFound([]),
    );
    if (resume) void guarded(() => showPlan(resume.entryName ?? undefined));
    // Once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () =>
    guarded(async () => {
      const id = pending.current;
      // One left over from before stays listed in Settings, where it can be finished or removed.
      if (!id || resume) return onClose();
      const left = await change(() => (wasOff ? api.setEnabled({ enabled: false }) : api.revoke({ clientId: id })));
      // Lists opened on the way would stay open to the other agents.
      const now = left.ok ? left.status.grants : null;
      const kept = now && onlyOpenIn(now, openBefore);
      if (!wasOff && kept && !sameGrants(now, kept)) await change(() => api.setGrants({ grants: kept }));
      onClose(left);
    });

  const choose = (next: string) => {
    setKind(next);
    go({ at: status.pinSet ? 'lists' : 'pin' });
  };

  const createPin = () =>
    guarded(async () => {
      if (newPin.trim().length < 4 || newPin !== repeat) {
        setError('The PIN needs at least 4 characters, the same in both fields.');
        return;
      }
      const r = await window.cadence?.authSetPin?.({ pin: newPin.trim(), accountPassword: password });
      setPassword('');
      if (!r?.ok) {
        setError(r?.error ?? 'The PIN could not be saved.');
        return;
      }
      await refresh();
      setPin(newPin.trim());
      go({ at: 'lists' });
    });

  const openLists = () =>
    guarded(async () => {
      const chosen = withoutGoneLists(grants, getLatestSnapshot());
      const r = await change(() => api.connect({ kind, pin, grants: chosen }), wasOff);
      setPin('');
      if (!r.ok) {
        setError(r.error);
        return;
      }
      clientId.current = r.clientId ?? null;
      pending.current = clientId.current;
      const automatic = r.status.clients.some((c) => c.id === clientId.current && c.entry === 'pending');
      return automatic ? showPlan() : showByHand();
    });

  const add = (entryName: string) =>
    guarded(async () => {
      go({ at: 'adding' });
      const r = await change(() => api.addEntry({ clientId: clientId.current!, entryName }));
      if (r.ok) {
        pending.current = null;
        go({ at: 'done' });
      } else if (r.reason === 'cancelled') {
        await showPlan(entryName);
        setError(`If the install question is still open in ${agent}, say no there or press Connect again.`);
      } else if (r.reason === 'taken') {
        return showPlan(entryName);
      } else {
        go({ at: 'failed', reason: r.reason ?? 'failed', detail: r.error });
      }
    });

  const finishByHand = () =>
    guarded(async () => {
      const r = await change(() => api.addedByHand({ clientId: clientId.current! }));
      if (!r.ok) {
        setError(r.error);
        return;
      }
      pending.current = null;
      go({ at: 'done' });
    });

  let body: ReactNode;
  let footer: ReactNode = null;
  const byHand = (
    <Button type="button" variant="ghost" disabled={busy} onClick={() => void guarded(showByHand)}>
      Add it yourself instead
    </Button>
  );
  const cancel = (
    <Button type="button" variant="secondary" disabled={busy && step.at !== 'adding'} onClick={() => void close()}>
      Cancel
    </Button>
  );

  switch (step.at) {
    case 'agent': {
      const first = AGENTS.filter((a) => found?.includes(a.kind));
      const rest = AGENTS.filter((a) => !found?.includes(a.kind));
      body = (
        <>
          <p className="muted">Which one do you want to connect?</p>
          {found === null || resume ? (
            <p className="muted">Looking for assistants on this Mac…</p>
          ) : (
            [...first, ...rest].map((a) => (
              <button key={a.kind} type="button" className="agent-access__choice" onClick={() => choose(a.kind)}>
                <span className="agent-access__choice-name">
                  <strong>{a.label}</strong>
                  <span className="muted small">{a.covers}</span>
                </span>
                {found.includes(a.kind) ? <span className="muted small">Found</span> : null}
              </button>
            ))
          )}
        </>
      );
      footer = cancel;
      break;
    }
    case 'pin':
      body = (
        <form
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void createPin();
          }}
        >
          <p className="muted">
            A PIN makes sure that only you can open lists. Cadence asks for it at launch too. If you forget it, you can reset it
            from the lock screen with your account password.
          </p>
          <input className="input" type="password" aria-label="Account password" placeholder="Account password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          <input className="input" type="password" aria-label="New PIN" placeholder="New PIN" value={newPin} onChange={(e) => setNewPin(e.target.value)} />
          <input className="input" type="password" aria-label="Repeat PIN" placeholder="Repeat PIN" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          <button type="submit" hidden />
        </form>
      );
      footer = (
        <>
          {cancel}
          <Button type="button" variant="primary" disabled={busy || !password || !newPin} onClick={() => void createPin()}>
            Set PIN
          </Button>
        </>
      );
      break;
    case 'lists': {
      const nothing = sameGrants({ ...grants, hiddenNotes: [], hiddenTasks: [] }, NO_GRANTS);
      body = (
        <form
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (pin && !nothing) void openLists();
          }}
        >
          <p className="muted">
            Choose what {agent} may read, and where it may also add or change things. What it reads goes to its provider. Values that look like passwords or keys are
            hidden, but Cadence cannot recognize every one.
            {status.clients.length > 0 ? ' All connected assistants share these lists.' : ''}
          </p>
          <AgentListPicker grants={grants} onChange={setGrants} disabled={busy} />
          <input className="input" type="password" aria-label="PIN" placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value)} />
          <button type="submit" hidden />
        </form>
      );
      footer = (
        <>
          {cancel}
          <Button type="button" variant="primary" disabled={busy || !pin || nothing} onClick={() => void openLists()}>
            Open lists and continue
          </Button>
        </>
      );
      break;
    }
    case 'review': {
      const { plan } = step;
      body =
        plan.state === 'taken' ? (
          <p>
            {agent} already has an entry called “{plan.entryName}”{' '}
            {plan.byCadence ? 'from another copy of Cadence or another data folder' : 'that Cadence did not make'}, so it stays as
            it is. Cadence can use the name “{plan.otherName}” instead.
          </p>
        ) : (
          <>
            <p className="muted">
              {kind === 'claude-code'
                ? 'Cadence runs Claude Code’s own command:'
                : kind === 'cursor'
                  ? 'Cursor opens and asks you to install this:'
                  : `Cadence adds this to the end of ${plan.where}, the settings ChatGPT and Codex share. It keeps a copy of the file first.`}
            </p>
            <pre className="agent-access__code">{plan.text}</pre>
            <p className="muted">
              Nothing else in {agent} changes. {plan.state === 'ours' ? 'This replaces the entry Cadence added before. ' : ''}
              Disconnecting removes only this.
            </p>
          </>
        );
      footer = (
        <>
          {plan.state === 'taken' ? null : byHand}
          {cancel}
          {plan.state === 'taken' ? (
            <Button type="button" variant="primary" disabled={busy} onClick={() => void guarded(() => showPlan(plan.otherName))}>
              Use “{plan.otherName}”
            </Button>
          ) : (
            <Button type="button" variant="primary" disabled={busy} onClick={() => void add(plan.entryName)}>
              Connect
            </Button>
          )}
        </>
      );
      break;
    }
    case 'adding':
      body = <p role="status">{ASKS_THERE.includes(kind) ? `Say yes in ${agent} to finish.` : `Adding Cadence to ${agent}…`}</p>;
      footer =
        ASKS_THERE.includes(kind) ? (
          <Button type="button" variant="secondary" onClick={() => void api.cancelEntry()}>
            Cancel
          </Button>
        ) : null;
      break;
    case 'failed': {
      const { title, text } = failureText(step.reason, agent);
      body = (
        <div className="stack" role="alert">
          <strong>{title}</strong>
          <p>{text}</p>
          {step.detail ? <pre className="agent-access__code">{step.detail}</pre> : null}
        </div>
      );
      footer = (
        <>
          {byHand}
          {cancel}
          <Button type="button" variant="primary" disabled={busy} onClick={() => void guarded(() => showPlan())}>
            Try again
          </Button>
        </>
      );
      break;
    }
    case 'byHand':
      body = <SetupSteps steps={step.steps} />;
      footer = (
        <>
          {cancel}
          <Button type="button" variant="primary" disabled={busy} onClick={() => void finishByHand()}>
            I added it
          </Button>
        </>
      );
      break;
    case 'done':
      body = (
        <div className="stack">
          <p role="status">
            <strong>{connected ? `Connected: ${agent}` : `Cadence is set up for ${agent}`}</strong>
          </p>
          <p>{START_AGAIN[kind] ?? 'Start your assistant again'}, then ask, for example:</p>
          <ul>
            <li>Make me a plan for today from my Cadence notes and tasks.</li>
            <li>What is due this week in Cadence?</li>
            {status.grants?.write ? <li>Add these as tasks in Cadence and put the urgent ones into Do first.</li> : null}
          </ul>
          {kind === 'codex' ? <p className="muted">In the ChatGPT app, ask in Work with this computer selected, or in Codex. Ordinary Chat and work that runs in the cloud may not offer Cadence.</p> : null}
          <p className="muted">
            Cadence does not ask you again. You can change the lists, pause it or disconnect it in Settings at any time.
            {connected ? '' : ' If it does not find Cadence, close its open sessions and start a new one.'}
          </p>
        </div>
      );
      footer = (
        <Button type="button" variant="primary" onClick={() => onClose()}>
          Done
        </Button>
      );
  }

  const title = step.at === 'agent' ? 'Connect an assistant' : step.at === 'pin' ? 'Set a PIN first' : `Connect ${agent}`;
  return (
    <AppModal title={title} onClose={() => void (step.at === 'done' ? onClose() : step.at === 'adding' ? api.cancelEntry() : close())} size="md" closeOnBackdrop={false} footer={<div className="agent-access__actions">{footer}</div>}>
      <div className="stack agent-access">
        {asked && (step.at === 'pin' || step.at === 'lists') ? (
          <p role="note">A link from outside Cadence opened this window. Continue only if you asked {agent} to connect.</p>
        ) : null}
        {body}
        {error ? <p role="alert">{error}</p> : null}
      </div>
    </AppModal>
  );
}
