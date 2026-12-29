import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { IcMoreHorizontal } from '../../components/icons';
import { CollapsibleCard } from '../../components/ui/CollapsibleCard';
import { NotesHeaderMenu } from '../notes/NotesHeaderMenu';
import { AppModal, AppModalActions } from '../../components/ui/AppModal';
import { Button } from '../../components/ui/Button';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import { useToast } from '../../components/ui/Toast';
import { useAppDataActions, useAppDataSelector } from '../../providers/AppDataContext';
import { NO_GRANTS, NO_WRITE, type AgentGrants } from '../../lib/agentAccess/scope';
import { agentSteps, parseAgentUndo, undoForAgent, undoNeedsWords, type AgentUndoOutcome, type AgentWords } from '../../lib/agentAccess/write';
import type { AppData } from '../../model';
import type { AgentAccessClient, AgentAccessResult, AgentAccessStatus, AgentActivityRow } from '../../vite-env';
import { agentName } from './agents';
import { openListNames, sameGrants, toggleId, withCreateTaskLists, withoutGoneLists, withoutTaskList } from './agentLists';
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
  'path-too-long': 'Assistants cannot connect, because Cadence’s data folder lies too deep on this Mac.',
};

/** Names shown of the open lists; the rest is a number. */
const SHOWN_LISTS = 4;

const ACTIONS: Record<string, string> = {
  lists: 'Listed the open lists',
  search: 'Searched',
  read: 'Read',
  tasks: 'Listed tasks',
  today: 'Looked at today',
  planning: 'Looked at Planning',
  session: 'Started a terminal session',
  add_note: 'Added a note',
  add_task: 'Added a task',
  set_status: 'Changed a task’s status',
  plan: 'Moved a task in Planning',
  edit_task: 'Changed a task',
  move_task: 'Moved a task',
  link_note: 'Linked a note to a task',
  add_task_list: 'Made a task list',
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
const selectNoteGroups = (d: AppData) => d.noteGroups;
const selectTodoGroups = (d: AppData) => d.todoGroups;

const isStale = (status: AgentAccessStatus, stamp: string | undefined) => status.enabled && status.stamp !== stamp;
const canConnect = (status: AgentAccessStatus, stamp: string | undefined) =>
  !status.noKey && !status.helperMissing && !status.misplaced && !isStale(status, stamp);

export function AgentAccessSettings() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const { setAgentAccessStamp, flushPendingSave, isPersistBlocked, getLatestSnapshot, update } = useAppDataActions();
  const stamp = useAppDataSelector(selectStamp);
  const noteGroups = useAppDataSelector(selectNoteGroups);
  const todoGroups = useAppDataSelector(selectTodoGroups);
  const [status, setStatus] = useState<AgentAccessStatus | null>(null);
  const [draft, setDraft] = useState<AgentGrants>(NO_GRANTS);
  const [pinAsk, setPinAsk] = useState<PinAsk | null>(null);
  const [setup, setSetup] = useState<{ title: string; note: string; steps: SetupStep[] } | null>(null);
  /** The list picker is open. It makes way for the preview and the PIN: one dialog at a time. */
  const [picking, setPicking] = useState<null | 'open' | 'unsaved'>(null);
  const changeButton = useRef<HTMLSpanElement>(null);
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

  /** With access off, only a history that exists is worth a line. */
  const off = status !== null && !status.enabled;
  const [hasHistory, setHasHistory] = useState(false);
  useEffect(() => {
    if (!off) return;
    let current = true;
    void api()?.activity().then(
      (r) => current && setHasHistory(r.rows.length > 0),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [off]);

  const access = api();
  if (!access || !status) return null;

  const stale = isStale(status, stamp);
  const dirty = !sameGrants(draft, status.grants);
  const nameOf = (c: AgentAccessClient) => agentName(c.kind) ?? c.name;
  const assistants = status.clients.filter((c) => c.kind !== 'cli');
  const commands = status.clients.filter((c) => c.kind === 'cli');
  const openLists = openListNames(status.grants ?? NO_GRANTS, noteGroups, todoGroups);
  const writeLists = openListNames(status.grants?.write ?? NO_WRITE, noteGroups, todoGroups);
  const badge = !status.enabled ? 'Off' : stale ? 'Needs you' : status.paused ? 'Paused' : 'On';

  const blocked = status.noKey
    ? 'This needs an account whose data is encrypted.'
    : status.helperMissing
      ? 'A part of this copy of Cadence is missing, so assistants cannot connect. Install Cadence again.'
      : status.misplaced
        ? 'Move Cadence to your Applications folder and open it from there first.'
        : null;
  const connectable = !busy && blocked === null && !stale;

  const askToConfirm = () =>
    setPinAsk({
      title: 'Confirm agent access',
      detail: `Only confirm if these are the assistants and lists you want: ${assistants.map((c) => nameOf(c)).join(', ') || 'no assistant'}; ${openLists.join(', ') || 'no list'}${writeLists.length ? `; they can also change ${writeLists.join(', ')}` : ''}.`,
      confirmLabel: 'Confirm',
      confirms: true,
      run: (pin) => access.setEnabled({ enabled: true, pin }),
    });

  const turnOff = async () => {
    const yes = await confirm({
      title: 'Turn off agent access?',
      description: 'Every assistant is disconnected. To use one again you connect it again. What it already read stays with it.',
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
      closePicker();
      toast.showSuccess('Lists saved');
    } else if (result.needsPin) {
      const adds = openListNames(grants.write ?? NO_WRITE, noteGroups, todoGroups);
      setPinAsk({
        title: adds.length ? 'Give assistants these lists?' : 'Open these lists to assistants?',
        detail:
          'The assistants you connect can read every note and task in them. What they read goes to their provider.' +
          (adds.length
            ? ` In ${adds.join(', ')} they can also add and change things without asking you${assistants.length ? ` (${assistants.map(nameOf).join(', ')})` : ''}. You can undo each change here.`
            : ''),
        confirmLabel: adds.length ? 'Allow' : 'Open lists',
        run: (pin) => access.setGrants({ grants, pin }),
        done: () => {
          setDraft(grants);
          closePicker();
        },
      });
    } else {
      toast.showError('Lists were not saved', result.error);
    }
  };

  /** Turning it on asks for the PIN once; turning it off does not. Only the saved settings change, not a draft. */
  const setCreateLists = async (on: boolean) => {
    const grants = withCreateTaskLists(status.grants ?? NO_GRANTS, on);
    const result = await change(() => access.setGrants({ grants }));
    if (result.ok) return;
    if (!result.needsPin) return void toast.showError('Agent access was not changed', result.error);
    setPinAsk({
      title: 'Let assistants create task lists?',
      detail: 'They can add and change tasks in the lists they make, without asking you each time. Your other lists stay as they are.',
      confirmLabel: 'Allow',
      run: (pin) => access.setGrants({ grants, pin }),
    });
  };

  const openPicker = () => {
    setDraft(status.grants ?? NO_GRANTS);
    setPicking('open');
  };
  const closePicker = () => {
    setPicking(null);
    // After the PIN or the preview the dialog no longer knows where it was opened from.
    requestAnimationFrame(() => changeButton.current?.querySelector('button')?.focus());
  };

  const showSetup = async (clientId: string, name: string) => {
    const result = await access.setup({ clientId });
    if (result.ok) setSetup({ title: `Set up ${name}`, note: 'Cadence is already set up for it; this is what its own settings need.', steps: result.steps });
    else toast.showError('Could not show the setup', result.error);
  };

  /** Entries Cadence could not take out of an agent's settings. Their keys are gone, so they reach nothing. */
  const showLeftOver = (result: AgentAccessResult) => {
    if (!result.ok || !result.byHand?.length) return;
    setSetup({
      title: 'Delete what is left',
      note: 'It is disconnected and can read nothing. Cadence could not take its own entry out of these settings, so you can delete it there.',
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
      description: 'It can read nothing from now on. Cadence also takes itself out of its settings, or tells you how. What it already read stays with it.',
      confirmLabel: 'Disconnect',
      danger: true,
    });
    if (yes) showLeftOver(await changeOrToast(() => access.revoke({ clientId: id })));
  };

  const titleOf = (id: string) => {
    const data = getLatestSnapshot();
    const named = data.notes.find((n) => n.id === id) ?? data.todoItems.find((t) => t.id === id);
    return (named ? named.title : data.todoGroups.find((g) => g.id === id)?.name) || 'Deleted or untitled';
  };

  const activityText = (r: AgentActivityRow) => {
    if (r.action === 'restarted') return 'The record starts here. What was in it before was removed or could not be opened.';
    if (r.action === 'shortened') return `${r.records} older ${r.records === 1 ? 'line was' : 'lines were'} removed because there were too many.`;
    const who = agentName(r.kind) ?? status.command.name;
    const done = ACTIONS[r.action] ?? r.action;
    const undo = parseAgentUndo(r.undo);
    const what =
      r.outcome === 'denied'
        ? 'You said no'
        : r.outcome === 'refused'
          ? `${done}: not done`
          : r.outcome === 'started' || r.outcome === 'unconfirmed'
            ? `${done}: Cadence closed or locked before this was confirmed`
            : r.action === 'link_note' && !undo
              ? `${done}: they were linked already`
              : done;
    const links = undo?.kind === 'added_task' ? (undo.links ?? 0) : 0;
    const named = undo?.kind === 'link' ? ` · ${titleOf(undo.noteId)}` : links ? ` · linked to ${links === 1 ? 'a note' : `${links} notes`}` : r.action === 'read' && r.records > 1 ? ` · ${r.records - 1} linked` : '';
    const records = r.records === 0 ? '' : ` · ${r.records === 1 || named ? titleOf(r.ids[0]!) : `${r.records} records`}${named}`;
    const hidden = r.hidden === 0 ? '' : ` · ${r.hidden} hidden ${r.hidden === 1 ? 'value' : 'values'}`;
    const times = (r.times ?? 1) > 1 ? ` · ${r.times} times` : '';
    return `${who}: ${what}${records}${hidden}${times}${r.undone ? ' · undone' : ''}`;
  };

  /** Runs in this window, which holds the workspace; the record in main only learns that it was done. */
  const undoChange = async (row: AgentActivityRow) => {
    const undo = parseAgentUndo(row.undo);
    const key = row.key;
    if (!undo || !key) return;
    const rows = activity?.rows ?? [];
    const steps = agentSteps(rows, undo.id);
    let words: AgentWords | null = null;
    if (undoNeedsWords(undo)) {
      const kept = await access.undoWords({ key }).catch(() => null);
      words = kept?.ok ? kept.words : null;
    }
    const attempt = (anyway: boolean): AgentUndoOutcome | null => {
      let outcome: AgentUndoOutcome | null = null;
      const written = update((data) => {
        outcome = undoForAgent(data, undo, { anyway, steps, rows, words });
        return outcome.ok ? outcome.data : data;
      });
      return written ? outcome : null;
    };
    let outcome = attempt(false);
    if (outcome && !outcome.ok && outcome.error === 'changed' && (undo.kind === 'added_note' || undo.kind === 'added_task')) {
      const yes = await confirm({
        title: 'Archive it anyway?',
        description: 'It was changed after the assistant added it. It moves to the archive as it is now, with those changes.',
        confirmLabel: 'Archive',
      });
      if (!yes) return;
      outcome = attempt(true);
    }
    if (!outcome) return void toast.showError('Not undone', 'Your workspace is not being saved right now, so nothing was changed.');
    if (!outcome.ok) {
      const why = {
        gone: 'It is no longer there, or already in the archive.',
        changed: undo.kind === 'added_list' ? 'Somebody else added to the list or changed it, so it stays as it is.' : 'It was changed again since, so it stays as it is.',
        missing: 'What the change replaced is no longer kept, so it cannot be put back.',
      }[outcome.error];
      toast.showError('Not undone', why);
      return;
    }
    const saved = await flushPendingSave().then(() => !isPersistBlocked(), () => false);
    if (saved) toast.showSuccess(undo.kind === 'added_note' || undo.kind === 'added_task' || undo.kind === 'added_list' ? 'Moved to the archive' : 'Undone');
    else toast.showError('Not saved yet', 'The change is undone here but could not be written to disk yet.');
    // Main then drops the words the change replaced. Until the undo is on disk they are the only copy there.
    if (saved) await access.undone({ key, ...(outcome.step ? { step: outcome.step } : {}) }).catch(() => undefined);
    // An archived list stays closed to assistants, also if it comes back.
    if (undo.kind === 'added_list' && status.grants?.taskLists.includes(undo.id)) {
      await changeOrToast(() => access.setGrants({ grants: withoutTaskList(status.grants ?? NO_GRANTS, undo.id) }));
    }
    showActivity();
  };

  const showActivity = () => void access.activity().then(setActivity, () => setActivity({ rows: [] }));
  const activityList = activity ? (
    <div className="agent-access__activity">
      {activity.rows.length === 0 ? <p className="muted">Nothing in the last 30 days.</p> : null}
      <ul>
        {activity.rows.map((r, i) => (
          <li key={`${r.at}-${i}`}>
            <span className="muted small">{new Date(r.at).toLocaleString()}</span> {activityText(r)}{' '}
            {r.undo && !r.undone ? (
              <Button type="button" variant="ghost" aria-label={`Undo: ${activityText(r)}`} onClick={() => void undoChange(r)}>
                Undo
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  ) : (
    <div>
      <Button type="button" variant="secondary" onClick={showActivity}>
        Show what assistants did
      </Button>
    </div>
  );

  const clientRow = (c: AgentAccessClient) => {
    const name = nameOf(c);
    const unfinished = c.entry === 'pending' && !c.connected;
    const twice = status.clients.filter((other) => other.kind === c.kind).length > 1;
    return (
      <div key={c.id} className="agent-access__client">
        <div className="agent-access__who">
          <strong>{name}</strong>
          <span className="muted small">
            {c.paused ? 'Paused after you said no twice' : c.connected ? 'Connected' : unfinished ? 'Not finished' : 'Ready, not open now'}
            {twice ? ` · added ${new Date(c.createdAt).toLocaleDateString()}` : ''}
          </span>
        </div>
        {c.paused ? (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void changeOrToast(() => access.resumeClient({ clientId: c.id }))}>
            Resume
          </Button>
        ) : null}
        {unfinished ? (
          <Button type="button" variant="secondary" disabled={!connectable} onClick={() => setConnecting({ resume: c })}>
            Finish setup
          </Button>
        ) : null}
        <NotesHeaderMenu
          label={`More for ${name}`}
          icon={<IcMoreHorizontal size={16} />}
          items={[
            ...(c.kind !== 'cli' && c.entry !== 'pending' ? [{ id: 'setup', label: 'Show setup', onSelect: () => void showSetup(c.id, name) }] : []),
            { id: 'disconnect', label: 'Disconnect', danger: true, onSelect: () => void disconnect(c.id, name) },
          ]}
        />
      </div>
    );
  };

  /** What needs the user, one at a time. The first one decides whether the rest matters. */
  let notice: ReactNode = null;
  if (!status.enabled) {
    if (blocked) notice = <p role="note">{blocked}</p>;
    else if (status.unreadable) notice = <p role="note">The saved settings could not be opened. Connecting an assistant starts over.</p>;
  } else if (!status.pinSet) {
    notice = <p role="alert">Assistants can read nothing, because your PIN was removed. Set one in Account & security.</p>;
  } else if (stale) {
    notice = (
      <div className="stack" role="alert">
        <p>These settings changed outside your workspace, for example after restoring a backup. Assistants can read nothing until you check them and confirm.</p>
        <div>
          <Button type="button" variant="primary" disabled={busy} onClick={askToConfirm}>
            Confirm
          </Button>
        </div>
      </div>
    );
  } else if (blocked) {
    notice = <p role="alert">{blocked}</p>;
  } else if (status.problem) {
    notice = <p role="alert">{PROBLEMS[status.problem] ?? 'Assistants cannot connect right now. Turn agent access off and on again.'}</p>;
  } else if (status.paused) {
    notice = <p role="status">Paused. Assistants can read nothing until you resume.</p>;
  }

  return (
    <CollapsibleCard id="agent-access" title="Agent access" defaultOpen={false} badge={badge}>
      <div className="stack agent-access">
        <p>Let an AI assistant on this Mac read the lists you choose, and add to the ones you allow.</p>
        {notice}

        {status.enabled ? (
          <>
            <h4>Assistants</h4>
            {assistants.length === 0 ? <p className="muted">None connected.</p> : assistants.map(clientRow)}
            <div>
              <Button type="button" variant={assistants.length === 0 ? 'primary' : 'secondary'} disabled={!connectable} onClick={() => setConnecting({})}>
                {assistants.length === 0 ? 'Connect an assistant' : 'Connect another'}
              </Button>
            </div>

            <h4>What they can see</h4>
            <div className="agent-access__client">
              <div className="agent-access__who">
                <span>
                  {openLists.length === 0 ? 'Nothing yet. Open a list so they can help.' : openLists.length === 1 ? '1 list open' : `${openLists.length} lists open`}
                </span>
                {openLists.length > 0 ? (
                  <span className="muted small">
                    {openLists.slice(0, SHOWN_LISTS).join(', ')}
                    {openLists.length > SHOWN_LISTS ? ` and ${openLists.length - SHOWN_LISTS} more` : ''}
                  </span>
                ) : null}
                {openLists.length > 0 ? (
                  <span className="muted small">
                    {writeLists.length === 0
                      ? 'They can’t change anything.'
                      : `They can add and change: ${writeLists.slice(0, SHOWN_LISTS).join(', ')}${writeLists.length > SHOWN_LISTS ? ` and ${writeLists.length - SHOWN_LISTS} more` : ''}. Undo is under More.`}
                  </span>
                ) : null}
              </div>
              <span ref={changeButton}>
                <Button type="button" variant="secondary" aria-label="Change what assistants can see" disabled={busy} onClick={openPicker}>
                  Change
                </Button>
              </span>
            </div>

            <div className="agent-access__client">
              <div className="agent-access__who">
                <span id="agent-create-lists">May create task lists</span>
                <span className="muted small">
                  {status.grants?.write?.createTaskLists
                    ? 'On. They can write only to lists they made. Each one is marked in To-dos.'
                    : 'Off. Turning it on asks for your PIN once.'}
                </span>
              </div>
              <label className="break-setting__switch">
                <input
                  type="checkbox"
                  role="switch"
                  aria-labelledby="agent-create-lists"
                  checked={status.grants?.write?.createTaskLists === true}
                  disabled={busy || stale}
                  onChange={(e) => void setCreateLists(e.target.checked)}
                />
                <span aria-hidden>{status.grants?.write?.createTaskLists ? 'On' : 'Off'}</span>
              </label>
            </div>

            <details className="agent-access__more">
              <summary>More</summary>
              <div className="stack">
                <div className="row">
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => void access.setPaused({ paused: !status.paused })}>
                    {status.paused ? 'Resume all' : 'Pause all'}
                  </Button>
                  <Button type="button" variant="danger" disabled={busy} onClick={() => void turnOff()}>
                    Turn off agent access
                  </Button>
                </div>

                <h4>What assistants did</h4>
                {activityList}

                <h4>Terminal command</h4>
                {commands.map(clientRow)}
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
                      <Button type="button" variant="secondary" disabled={!connectable} onClick={installCommand}>
                        Install the {status.command.name} command
                      </Button>
                    </div>
                  </>
                )}

                <h4>Good to know</h4>
                <ul className="muted">
                  <li>What an assistant reads goes to its provider, for example OpenAI or Anthropic.</li>
                  <li>Locked and archived notes, people, teams and images are never shared.</li>
                  <li>Values that look like passwords or keys are hidden, but Cadence cannot recognize every one.</li>
                  <li>Connecting an assistant with your PIN is the permission. It lasts until you disconnect it. Nothing is shared while Cadence is locked.</li>
                  <li>
                    Assistants can’t delete anything. In lists you let them change, they can add tasks and sub-tasks, change a title, date or priority,
                    add to the details or change a phrase in them, move tasks, and link notes you opened to them. What they add or change is listed above, with Undo, for 30 days.
                  </li>
                </ul>
              </div>
            </details>
          </>
        ) : (
          <>
            <p className="muted small">What it reads goes to that assistant’s provider, for example OpenAI.</p>
            <div>
              <Button type="button" variant="primary" disabled={busy || blocked !== null} onClick={() => setConnecting({})}>
                Connect an assistant
              </Button>
            </div>
            {hasHistory ? (
              <details className="agent-access__more">
                <summary>What assistants did before</summary>
                {activityList}
              </details>
            ) : null}
          </>
        )}
      </div>

      {picking && !preview && !pinAsk ? (
        <AppModal
          title="What assistants can see"
          onClose={closePicker}
          onEscape={() => (dirty ? setPicking('unsaved') : closePicker())}
          closeOnBackdrop={!dirty}
          size="md"
          footer={
            <AppModalActions onCancel={closePicker} onConfirm={() => void saveLists()} confirmLabel="Save lists" confirmDisabled={!dirty} busy={busy} />
          }
        >
          <div className="stack agent-access">
            <p className="muted">
              Every connected assistant can read the lists you tick, and change those where you allow it. Values that look like passwords or keys are hidden, but
              Cadence cannot recognize every one, so look at the preview.
            </p>
            <AgentListPicker grants={draft} onChange={setDraft} onPreview={setPreview} disabled={busy} />
            {picking === 'unsaved' && dirty ? <p role="alert">Save your changes, or press Cancel to drop them.</p> : null}
          </div>
        </AppModal>
      ) : null}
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
