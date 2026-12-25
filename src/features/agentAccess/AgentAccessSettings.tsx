import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CollapsibleCard } from '../../components/ui/CollapsibleCard';
import { AppModal, AppModalActions } from '../../components/ui/AppModal';
import { Button } from '../../components/ui/Button';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import { useToast } from '../../components/ui/Toast';
import { useAppDataActions, useAppDataSelector } from '../../providers/AppDataContext';
import { NO_GRANTS, type AgentGrants } from '../../lib/agentAccess/scope';
import type { AppData } from '../../model';
import type { AgentAccessClient, AgentAccessResult, AgentAccessStatus, AgentActivityRow } from '../../vite-env';
import { AGENTS } from './agents';
import { sameGrants, toggleId, withoutGoneLists } from './agentLists';
import { AgentListPicker } from './AgentListPicker';
import { ConnectAgentDialog } from './ConnectAgentDialog';
import { onConnectRequest, takeConnectRequest } from './connectRequest';
import { SetupSteps, type SetupStep } from './SetupSteps';
import { AgentPreviewDialog, type PreviewTarget } from './AgentPreviewDialog';

const api = () => window.cadence?.agentAccess;

/** Only the macOS app has the helper program agents connect through. */
export function agentAccessAvailable(): boolean {
  return typeof window !== 'undefined' && window.cadence?.windowChrome?.platform === 'darwin' && !!api();
}

const PROBLEMS: Record<string, string> = {
  'path-too-long': 'Agents cannot connect: the path of Cadence’s data folder is too long for a local connection.',
};

const ACTIONS: Record<string, string> = {
  lists: 'Listed the open lists',
  search: 'Searched',
  read: 'Read',
  tasks: 'Listed tasks',
  today: 'Looked at today',
  session: 'Started a terminal session',
};

function PinDialog({ title, detail, confirmLabel, onCancel, onSubmit }: {
  title: string;
  detail: string;
  confirmLabel: string;
  onCancel: () => void;
  /** Resolves to an error to show, or null when done. */
  onSubmit: (pin: string) => Promise<string | null>;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!pin || busy) return;
    setBusy(true);
    const problem = await onSubmit(pin);
    // On success the parent has taken this dialog down.
    if (problem === null) return;
    setPin('');
    setError(problem);
    setBusy(false);
  };
  return (
    <AppModal
      title={title}
      onClose={onCancel}
      size="sm"
      footer={<AppModalActions onCancel={onCancel} onConfirm={() => void submit()} confirmLabel={confirmLabel} confirmDisabled={!pin} busy={busy} />}
    >
      <form
        className="stack"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="muted">{detail}</p>
        <input className="input" type="password" aria-label="PIN" placeholder="PIN" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} />
        {error ? <p role="alert">{error}</p> : null}
      </form>
    </AppModal>
  );
}

type PinAsk = {
  title: string;
  detail: string;
  confirmLabel: string;
  run: (pin: string) => Promise<AgentAccessResult>;
  /** The user confirms the settings as a whole with this PIN. */
  confirms?: boolean;
  done?: () => void;
};

const selectStamp = (d: AppData) => d.agentAccessStamp;

const isStale = (status: AgentAccessStatus, stamp: string | undefined) => status.enabled && status.stamp !== stamp;
const canConnect = (status: AgentAccessStatus, stamp: string | undefined) =>
  !status.noKey && !status.helperMissing && !status.misplaced && !isStale(status, stamp);

export function AgentAccessSettings() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const { setAgentAccessStamp, flushPendingSave, isPersistBlocked, getLatestSnapshot } = useAppDataActions();
  const stamp = useAppDataSelector(selectStamp);
  const [status, setStatus] = useState<AgentAccessStatus | null>(null);
  const [draft, setDraft] = useState<AgentGrants>(NO_GRANTS);
  const [pinAsk, setPinAsk] = useState<PinAsk | null>(null);
  const [setup, setSetup] = useState<{ title: string; note: string; steps: SetupStep[] } | null>(null);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [activity, setActivity] = useState<{ rows: AgentActivityRow[] } | null>(null);
  const [connecting, setConnecting] = useState<{ resume?: AgentAccessClient; asked?: string } | null>(null);
  /** An agent's link asked for the wizard. Shown once the settings are known, and never over another window. */
  const [asked, setAsked] = useState(takeConnectRequest);
  const [busy, setBusy] = useState(false);
  /** Main reports every step of a change; the result of the call is the one that counts. */
  const changing = useRef(0);
  const alive = useRef(true);
  const savedGrants = useRef<AgentGrants | null>(null);

  /** The draft follows what is saved until the user edits it. */
  const show = useCallback((next: AgentAccessStatus) => {
    const before = savedGrants.current;
    savedGrants.current = next.grants;
    setStatus(next);
    setDraft((current) => (before === null || sameGrants(current, before) ? (next.grants ?? NO_GRANTS) : current));
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await api()?.status();
      if (next && alive.current && changing.current === 0) show(next);
    } catch {
      /* the next change event asks again */
    }
  }, [show]);

  useEffect(() => {
    alive.current = true;
    void load();
    const off = api()?.onChanged(() => void load());
    return () => {
      alive.current = false;
      off?.();
    };
  }, [load]);

  /**
   * Runs one change and ties the workspace to the settings file it made. Settings that did not match the workspace
   * before stay that way, whatever else was changed in them: only `confirms`, behind the PIN, ends that. Otherwise
   * disconnecting one agent would also accept the rest of an older settings file someone put back.
   */
  const change = async (run: () => Promise<AgentAccessResult>, confirms = false): Promise<AgentAccessResult> => {
    if (isPersistBlocked()) return { ok: false, error: 'Your workspace is not being saved right now, so nothing was changed.' };
    changing.current += 1;
    setBusy(true);
    try {
      const before = (await api()!.status()).stamp;
      const matched = before !== null && before === getLatestSnapshot().agentAccessStamp;
      const result = await run();
      if (result.status) {
        if (result.status.stamp && (matched || (confirms && result.ok))) setAgentAccessStamp(result.status.stamp);
        show(result.status);
        await flushPendingSave().catch(() => {
          toast.showError('Not saved yet', 'If Cadence closes now, you will have to confirm agent access again.');
        });
      }
      return result;
    } catch {
      return { ok: false, error: 'Something went wrong. Try again.' };
    } finally {
      changing.current -= 1;
      if (alive.current) setBusy(false);
    }
  };

  const changeOrToast = async (run: () => Promise<AgentAccessResult>) => {
    const result = await change(run);
    if (!result.ok) toast.showError('Agent access was not changed', result.error);
    return result;
  };

  useEffect(() => onConnectRequest(() => setAsked(takeConnectRequest())), []);
  useEffect(() => {
    if (!asked || !status) return;
    setAsked(null);
    if (canConnect(status, stamp)) setConnecting((open) => open ?? { asked });
  }, [asked, status, stamp]);

  const access = api();
  if (!access || !status) return null;

  const stale = isStale(status, stamp);
  const dirty = !sameGrants(draft, status.grants);
  const openCount = (status.grants?.noteLists.length ?? 0) + (status.grants?.taskLists.length ?? 0) + (status.grants?.unlistedNotes ? 1 : 0);
  const badge = !status.enabled ? 'Off' : stale ? 'Needs you' : status.paused ? 'Paused' : 'On';

  const blocked = status.noKey
    ? 'Agent access needs an account whose data is encrypted.'
    : status.helperMissing
      ? 'The helper program agents connect through is missing from this copy of Cadence.'
      : status.misplaced
        ? 'Move Cadence to your Applications folder and open it from there first. From here, agents would lose it.'
        : null;

  const askToConfirm = () =>
    setPinAsk({
      title: 'Confirm agent access',
      detail: 'Only confirm if the lists and agents below are the ones you want.',
      confirmLabel: 'Confirm',
      confirms: true,
      run: (pin) => access.setEnabled({ enabled: true, pin }),
    });

  const turnOff = async () => {
    const yes = await confirm({
      title: 'Turn off agent access?',
      description: 'Every agent is disconnected and its key is deleted. To use one again you connect it again. What an agent already read stays with it.',
      confirmLabel: 'Turn off',
      danger: true,
    });
    if (yes) showLeftOver(await changeOrToast(() => access.setEnabled({ enabled: false })));
  };

  const saveLists = async () => {
    const grants = withoutGoneLists(draft, getLatestSnapshot());
    const result = await change(() => access.setGrants({ grants }));
    if (result.ok) {
      setDraft(grants);
      toast.showSuccess('Lists saved');
    } else if (result.needsPin) {
      setPinAsk({
        title: 'Open these lists to agents?',
        detail: 'Every note and task in them can be read by the agents you connect, and goes to the AI provider each one uses.',
        confirmLabel: 'Open lists',
        run: (pin) => access.setGrants({ grants, pin }),
        done: () => setDraft(grants),
      });
    } else {
      toast.showError('Lists were not saved', result.error);
    }
  };

  const showSetup = async (clientId: string, name: string) => {
    const result = await access.setup({ clientId });
    if (result.ok) setSetup({ title: `Set up ${name}`, note: 'The first time the agent asks for something, Cadence asks you.', steps: result.steps });
    else toast.showError('Could not show the setup', result.error);
  };

  /** Entries Cadence could not take out of an agent's settings. Their keys are gone, so they reach nothing. */
  const showLeftOver = (result: AgentAccessResult) => {
    if (!result.ok || !result.byHand?.length) return;
    setSetup({
      title: 'Delete what is left',
      note: 'The agent is disconnected and can read nothing. Cadence could not take its own entry out of these settings, so it is still there.',
      steps: result.byHand.map((b) => ({ label: `${b.agent}: ${b.where}`, text: b.text })),
    });
  };

  const installCommand = () =>
    setPinAsk({
      title: `Install the ${status.command.name} command`,
      detail: `Writes ${status.command.path}. It reads the same open lists, and Cadence asks you before each command.`,
      confirmLabel: 'Install',
      run: (pin) => access.installCommand({ pin }),
    });

  const disconnect = async (id: string, name: string) => {
    const yes = await confirm({
      title: `Disconnect ${name}?`,
      description: 'Its key stops working now, and Cadence takes its own entry out of its settings, or tells you how. What it already read stays with it.',
      confirmLabel: 'Disconnect',
      danger: true,
    });
    if (yes) showLeftOver(await changeOrToast(() => access.revoke({ clientId: id })));
  };

  const titleOf = (id: string) => {
    const data = getLatestSnapshot();
    return (data.notes.find((n) => n.id === id) ?? data.todoItems.find((t) => t.id === id))?.title || 'Deleted or untitled';
  };

  const activityText = (r: AgentActivityRow) => {
    if (r.action === 'restarted') return 'The record starts here. What was in it before was removed or could not be opened.';
    if (r.action === 'shortened') return `${r.records} older ${r.records === 1 ? 'line was' : 'lines were'} removed because there were too many.`;
    const who = AGENTS.find((a) => a.kind === r.kind)?.label ?? status.command.name;
    const what = r.outcome === 'denied' ? 'You said no' : (ACTIONS[r.action] ?? r.action);
    const records = r.records === 0 ? '' : ` · ${r.records === 1 ? titleOf(r.ids[0]!) : `${r.records} records`}`;
    const hidden = r.hidden === 0 ? '' : ` · ${r.hidden} hidden ${r.hidden === 1 ? 'value' : 'values'}`;
    const times = (r.times ?? 1) > 1 ? ` · ${r.times} times` : '';
    return `${who}: ${what}${records}${hidden}${times}`;
  };

  return (
    <CollapsibleCard id="agent-access" title="Agent access" defaultOpen={false} badge={badge}>
      <div className="stack agent-access">
        <p className="muted">
          Let AI agents on this Mac, such as Claude Code, read the note and task lists you open here. They cannot change
          anything. What an agent reads goes to the AI provider it uses. Locked and archived notes, people, teams and
          images are never given. Values that look like passwords or keys are hidden, but Cadence cannot recognize every one.
        </p>

        {blocked && !status.enabled ? <p role="note">{blocked}</p> : null}
        {status.unreadable ? <p role="note">The saved agent access settings could not be opened. Turning it on starts over.</p> : null}
        {status.enabled && !status.pinSet ? <p role="alert">Agents get nothing: the PIN was removed. Set one in Account & security.</p> : null}
        {status.problem ? <p role="alert">{PROBLEMS[status.problem] ?? 'Agents cannot connect right now. Turn agent access off and on again.'}</p> : null}
        {stale ? (
          <div className="stack" role="alert">
            <p>
              These settings do not match your workspace, which happens after restoring a backup. Agents get nothing until you
              check the lists and agents below and confirm.
            </p>
            <div>
              <Button type="button" variant="primary" disabled={busy || !status.pinSet} onClick={askToConfirm}>
                Confirm
              </Button>
            </div>
          </div>
        ) : null}

        <div className="row">
          {status.enabled ? (
            <>
              <Button type="button" variant="danger" disabled={busy} onClick={() => void turnOff()}>
                Turn off agent access
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void access.setPaused({ paused: !status.paused })}>
                {status.paused ? 'Resume' : 'Pause'}
              </Button>
            </>
          ) : (
            <Button type="button" variant="primary" disabled={busy || blocked !== null} onClick={() => setConnecting({})}>
              Connect an agent
            </Button>
          )}
        </div>

        {status.enabled ? (
          <>
            <AgentListPicker grants={draft} onChange={setDraft} onPreview={setPreview} disabled={busy} />
            {dirty ? (
              <div className="row">
                <Button type="button" variant="primary" disabled={busy} onClick={() => void saveLists()}>
                  Save lists
                </Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setDraft(status.grants ?? NO_GRANTS)}>
                  Undo changes
                </Button>
              </div>
            ) : null}

            <h4>Connected agents</h4>
            {status.clients.length === 0 ? <p className="muted">None yet.</p> : null}
            {status.clients.map((c) => (
              <div key={c.id} className="agent-access__client">
                <div className="stack" style={{ gap: 0 }}>
                  <strong>{c.name}</strong>
                  <span className="muted small">
                    {c.paused
                      ? 'Paused after you said no twice'
                      : c.connected
                        ? 'Connected now'
                        : c.entry === 'pending'
                          ? 'Not finished: Cadence is not in its settings yet'
                          : 'Not connected now'}{' '}
                    · added{' '}
                    {new Date(c.createdAt).toLocaleDateString()}
                  </span>
                </div>
                {c.paused ? (
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => void changeOrToast(() => access.resumeClient({ clientId: c.id }))}>
                    Resume
                  </Button>
                ) : null}
                {c.entry === 'pending' && !c.connected ? (
                  <Button type="button" variant="secondary" disabled={busy || blocked !== null || stale} onClick={() => setConnecting({ resume: c })}>
                    Finish
                  </Button>
                ) : null}
                {c.kind !== 'cli' && c.entry !== 'pending' ? (
                  <Button type="button" variant="secondary" onClick={() => void showSetup(c.id, c.name)}>
                    Show setup
                  </Button>
                ) : null}
                <Button type="button" variant="danger" disabled={busy} onClick={() => void disconnect(c.id, c.name)}>
                  Disconnect
                </Button>
              </div>
            ))}
            <div>
              <Button type="button" variant="primary" disabled={busy || blocked !== null || stale} onClick={() => setConnecting({})}>
                Connect an agent
              </Button>
            </div>
            {openCount === 0 ? <p className="muted small">No list is open yet, so a connected agent would see nothing.</p> : null}

            <h4>Terminal command</h4>
            {status.command.installed ? (
              <p className="muted">
                <code>{status.command.name}</code> is installed. Try <code>{status.command.name} today</code>. If the terminal cannot
                find it, add <code>export PATH="$HOME/.local/bin:$PATH"</code> to <code>~/.zshrc</code> and open a new terminal.
              </p>
            ) : (
              <>
                <p className="muted">
                  Read your open lists from a terminal, for example with <code>{status.command.name} today</code>.
                </p>
                <div>
                  <Button type="button" variant="secondary" disabled={busy || blocked !== null || stale} onClick={installCommand}>
                    Install the {status.command.name} command
                  </Button>
                </div>
              </>
            )}
          </>
        ) : null}

        <h4>Activity</h4>
        {activity === null ? (
          <div>
            <Button type="button" variant="secondary" onClick={() => void access.activity().then(setActivity, () => setActivity({ rows: [] }))}>
              Show what agents read
            </Button>
          </div>
        ) : (
          <div className="agent-access__activity">
            {activity.rows.length === 0 ? <p className="muted">Nothing in the last 30 days.</p> : null}
            <ul>
              {activity.rows.map((r, i) => (
                <li key={`${r.at}-${i}`}>
                  <span className="muted small">{new Date(r.at).toLocaleString()}</span> {activityText(r)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {pinAsk ? (
        <PinDialog
          title={pinAsk.title}
          detail={pinAsk.detail}
          confirmLabel={pinAsk.confirmLabel}
          onCancel={() => setPinAsk(null)}
          onSubmit={async (pin) => {
            const result = await change(() => pinAsk.run(pin), pinAsk.confirms);
            if (!result.ok) return result.error;
            setPinAsk(null);
            pinAsk.done?.();
            return null;
          }}
        />
      ) : null}
      {setup ? (
        <AppModal title={setup.title} onClose={() => setSetup(null)} size="md" showCloseButton>
          <div className="stack">
            <p className="muted">{setup.note}</p>
            <SetupSteps steps={setup.steps} />
          </div>
        </AppModal>
      ) : null}
      {connecting ? (
        <ConnectAgentDialog
          api={access}
          status={status}
          change={change}
          resume={connecting.resume}
          asked={connecting.asked}
          onClose={(result) => {
            setConnecting(null);
            if (result) showLeftOver(result);
          }}
        />
      ) : null}
      {preview ? (
        <AgentPreviewDialog
          target={preview}
          grants={draft}
          onHide={(kindOf, id, hide) =>
            setDraft((d) =>
              kindOf === 'note' ? { ...d, hiddenNotes: toggleId(d.hiddenNotes, id, hide) } : { ...d, hiddenTasks: toggleId(d.hiddenTasks, id, hide) },
            )
          }
          onClose={() => setPreview(null)}
        />
      ) : null}
    </CollapsibleCard>
  );
}
