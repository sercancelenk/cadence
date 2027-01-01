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
import { labelsById, type AppData } from '../../model';
import type { AgentAccessCheck, AgentAccessClient, AgentAccessResult, AgentAccessStatus, AgentActivityRow } from '../../vite-env';
import { agentName } from './agents';
import { editedNoteListNames, openListNames, sameGrants, toggleId, withCreateTaskLists, withoutGoneLists, withoutTaskList } from './agentLists';
import { AgentListPicker } from './AgentListPicker';
import { ConnectAgentDialog } from './ConnectAgentDialog';
import { onConnectRequest, takeConnectRequest } from './connectRequest';
import { SetupSteps, type SetupStep } from './SetupSteps';
import { AgentPreviewDialog, type PreviewTarget } from './AgentPreviewDialog';
import { displayLocale, t, tc, tn, tx } from '../../lib/i18n';

const api = () => window.cadence?.agentAccess;

/** Only the macOS app has the helper program agents connect through. */
export function agentAccessAvailable(): boolean {
  return typeof window !== 'undefined' && window.cadence?.windowChrome?.platform === 'darwin' && !!api();
}

const PROBLEMS: Record<string, string> = {
  'path-too-long': t('Assistants cannot connect, because Cadence’s data folder lies too deep on this Mac.'),
};

/** Names shown of the open lists; the rest is a number. */
const SHOWN_LISTS = 4;

const ACTIONS: Record<string, string> = {
  lists: t('Listed the open lists'),
  search: tc('agent activity', 'Searched'),
  read: tc('agent activity', 'Read'),
  tasks: t('Listed tasks'),
  today: t('Looked at today'),
  planning: t('Looked at Planning'),
  session: t('Started a terminal session'),
  add_note: t('Added a note'),
  add_task: t('Added a task'),
  set_status: t('Changed a task’s status'),
  plan: t('Moved a task in Planning'),
  edit_task: t('Changed a task'),
  move_task: t('Moved a task'),
  link_note: t('Linked a note to a task'),
  add_task_list: t('Made a task list'),
  edit_note: t('Changed a note'),
  archive_task: t('Archived a task'),
  finished: t('Looked at finished tasks'),
  labels: t('Looked at the labels'),
  set_labels: t('Changed labels'),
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
  /** "Refresh connection": under way, and what it found last. */
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<{ ok: boolean; line: string } | null>(null);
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
    if (isPersistBlocked()) return { ok: false, error: t('Your workspace is not being saved right now, so nothing was changed.') };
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
          toast.showError(t('Not saved yet'), t('If Cadence closes now, you will have to confirm agent access again.'));
        });
      }
      return result;
    } catch {
      return { ok: false, error: t('Something went wrong. Try again.') };
    } finally {
      changing.current -= 1;
      if (alive.current) setBusy(false);
    }
  };

  const changeOrToast = async (run: () => Promise<AgentAccessResult>) => {
    const result = await change(run);
    if (!result.ok) toast.showError(t('Agent access was not changed'), result.error);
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
  const editLists = editedNoteListNames(status.grants ?? NO_GRANTS, noteGroups);
  const badge = !status.enabled ? t('Off') : stale ? t('Needs you') : status.paused ? t('Paused') : t('On');

  const blocked = status.noKey
    ? t('This needs an account whose data is encrypted.')
    : status.helperMissing
      ? t('A part of this copy of Cadence is missing, so assistants cannot connect. Install Cadence again.')
      : status.misplaced
        ? t('Move Cadence to your Applications folder and open it from there first.')
        : null;
  const connectable = !busy && blocked === null && !stale;

  /** Said wherever a PIN is about to allow it. */
  const editNote = (lists: string[]) =>
    lists.length
      ? ` ${t('In {lists} they can also change notes that are already there. The earlier version of a note stays in its version history.', { lists: lists.join(', ') })}`
      : '';

  const askToConfirm = () =>
    setPinAsk({
      title: t('Confirm agent access'),
      detail: (writeLists.length
        ? t('Only confirm if these are the assistants and lists you want: {assistants}; {lists}; they can also change {writeLists}.', {
            assistants: assistants.map((c) => nameOf(c)).join(', ') || t('no assistant'),
            lists: openLists.join(', ') || t('no list'),
            writeLists: writeLists.join(', '),
          })
        : t('Only confirm if these are the assistants and lists you want: {assistants}; {lists}.', {
            assistants: assistants.map((c) => nameOf(c)).join(', ') || t('no assistant'),
            lists: openLists.join(', ') || t('no list'),
          })) + editNote(editLists),
      confirmLabel: t('Confirm'),
      confirms: true,
      run: (pin) => access.setEnabled({ enabled: true, pin }),
    });

  const turnOff = async () => {
    const yes = await confirm({
      title: t('Turn off agent access?'),
      description: t('Every assistant is disconnected. To use one again you connect it again. What it already read stays with it.'),
      confirmLabel: t('Turn off'),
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
      toast.showSuccess(t('Lists saved'));
    } else if (result.needsPin) {
      const adds = openListNames(grants.write ?? NO_WRITE, noteGroups, todoGroups);
      const edits = editedNoteListNames(grants, noteGroups);
      setPinAsk({
        title: adds.length || edits.length ? t('Give assistants these lists?') : t('Open these lists to assistants?'),
        detail:
          t('The assistants you connect can read every note and task in them. What they read goes to their provider.') +
          (adds.length
            ? ' ' +
              (assistants.length
                ? t('In {lists} they can also add and change things without asking you ({assistants}). You can undo each change here.', {
                    lists: adds.join(', '),
                    assistants: assistants.map(nameOf).join(', '),
                  })
                : t('In {lists} they can also add and change things without asking you. You can undo each change here.', { lists: adds.join(', ') }))
            : '') +
          editNote(edits),
        confirmLabel: adds.length || edits.length ? t('Allow') : t('Open lists'),
        run: (pin) => access.setGrants({ grants, pin }),
        done: () => {
          setDraft(grants);
          closePicker();
        },
      });
    } else {
      toast.showError(t('Lists were not saved'), result.error);
    }
  };

  /** Turning it on asks for the PIN once; turning it off does not. Only the saved settings change, not a draft. */
  const setCreateLists = async (on: boolean) => {
    const grants = withCreateTaskLists(status.grants ?? NO_GRANTS, on);
    const result = await change(() => access.setGrants({ grants }));
    if (result.ok) return;
    if (!result.needsPin) return void toast.showError(t('Agent access was not changed'), result.error);
    setPinAsk({
      title: t('Let assistants create task lists?'),
      detail: t('They can add and change tasks in the lists they make, without asking you each time. Your other lists stay as they are.'),
      confirmLabel: t('Allow'),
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
    if (result.ok) setSetup({ title: t('Set up {name}', { name }), note: t('Cadence is already set up for it; this is what its own settings need.'), steps: result.steps });
    else toast.showError(t('Could not show the setup'), result.error);
  };

  /** Entries Cadence could not take out of an agent's settings. Their keys are gone, so they reach nothing. */
  const showLeftOver = (result: AgentAccessResult) => {
    if (!result.ok || !result.byHand?.length) return;
    setSetup({
      title: t('Delete what is left'),
      note: t('It is disconnected and can read nothing. Cadence could not take its own entry out of these settings, so you can delete it there.'),
      steps: result.byHand.map((b) => ({ label: `${b.agent}: ${b.where}`, text: b.text })),
    });
  };

  const installCommand = () =>
    setPinAsk({
      title: t('Install the {name} command', { name: status.command.name }),
      detail: t('Writes {path}. It reads the same open lists, and Cadence asks you before each command.', { path: status.command.path }),
      confirmLabel: t('Install'),
      run: (pin) => access.installCommand({ pin }),
    });

  const disconnect = async (id: string, name: string) => {
    const yes = await confirm({
      title: t('Disconnect {name}?', { name }),
      description: t('It can read nothing from now on. Cadence also takes itself out of its settings, or tells you how. What it already read stays with it.'),
      confirmLabel: t('Disconnect'),
      danger: true,
    });
    if (yes) showLeftOver(await changeOrToast(() => access.revoke({ clientId: id })));
  };

  const titleOf = (id: string) => {
    const data = getLatestSnapshot();
    const named = data.notes.find((n) => n.id === id) ?? data.todoItems.find((item) => item.id === id);
    return (named ? named.title : data.todoGroups.find((g) => g.id === id)?.name) || t('Deleted or untitled');
  };

  /** The record holds label ids only, so a label deleted since has no name here. */
  const labelChanges = (undo: { added: string[]; removed: { id: string }[] }) => {
    const byId = labelsById(getLatestSnapshot().labels);
    const name = (id: string) => byId.get(id)?.name ?? t('a deleted label');
    return [...undo.added.map((id) => `+ ${name(id)}`), ...undo.removed.map(({ id }) => `− ${name(id)}`)].join(', ');
  };

  const activityText = (r: AgentActivityRow) => {
    if (r.action === 'restarted') return t('The record starts here. What was in it before was removed or could not be opened.');
    if (r.action === 'shortened') {
      return tn(r.records, '{n} older line was removed because there were too many.', '{n} older lines were removed because there were too many.');
    }
    const who = agentName(r.kind) ?? status.command.name;
    const done = ACTIONS[r.action] ?? r.action;
    const undo = parseAgentUndo(r.undo);
    const what =
      r.outcome === 'denied'
        ? t('You said no')
        : r.outcome === 'refused'
          ? t('{action}: not done', { action: done })
          : r.outcome === 'started' || r.outcome === 'unconfirmed'
            ? t('{action}: Cadence closed or locked before this was confirmed', { action: done })
            : r.action === 'link_note' && !undo
              ? t('{action}: they were linked already', { action: done })
              : r.action === 'set_labels' && !undo
                ? t('{action}: nothing to change', { action: done })
                : done;
    const links = undo?.kind === 'added_task' ? (undo.links ?? 0) : 0;
    const named =
      undo?.kind === 'link'
        ? ` · ${titleOf(undo.noteId)}`
        : undo?.kind === 'labels'
        ? ` · ${labelChanges(undo)}`
        : links
          ? ` · ${tn(links, 'linked to a note', 'linked to {n} notes')}`
          : r.action === 'read' && r.records > 1
            ? ` · ${t('{n} linked', { n: r.records - 1 })}`
            : '';
    const records = r.records === 0 ? '' : ` · ${r.records === 1 || named ? titleOf(r.ids[0]!) : t('{n} records', { n: r.records })}${named}`;
    const hidden = r.hidden === 0 ? '' : ` · ${tn(r.hidden, '{n} hidden value', '{n} hidden values')}`;
    const times = (r.times ?? 1) > 1 ? ` · ${t('{n} times', { n: r.times ?? 1 })}` : '';
    return `${who}: ${what}${records}${hidden}${times}${r.undone ? ` · ${t('undone')}` : ''}`;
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
        title: t('Archive it anyway?'),
        description: t('It was changed after the assistant added it. It moves to the archive as it is now, with those changes.'),
        confirmLabel: tc('action', 'Archive'),
      });
      if (!yes) return;
      outcome = attempt(true);
    }
    if (!outcome) return void toast.showError(t('Not undone'), t('Your workspace is not being saved right now, so nothing was changed.'));
    if (!outcome.ok) {
      const why = {
        gone: t('It is no longer there, or already in the archive.'),
        changed:
          undo.kind === 'added_list'
            ? t('Somebody else added to the list or changed it, so it stays as it is.')
            : t('It was changed again since, so it stays as it is.'),
        missing: t('What the change replaced is no longer kept, so it cannot be put back.'),
        in_use: t('This note is open in the editor. Open another page first, then try again.'),
      }[outcome.error];
      toast.showError(t('Not undone'), why);
      return;
    }
    const saved = await flushPendingSave().then(() => !isPersistBlocked(), () => false);
    if (saved) toast.showSuccess(undo.kind === 'added_note' || undo.kind === 'added_task' || undo.kind === 'added_list' ? t('Moved to the archive') : t('Undone'));
    else toast.showError(t('Not saved yet'), t('The change is undone here but could not be written to disk yet.'));
    // Main then drops the words the change replaced. Until the undo is on disk they are the only copy there.
    if (saved) await access.undone({ key, ...(outcome.step ? { step: outcome.step } : {}) }).catch(() => undefined);
    // An archived list stays closed to assistants, also if it comes back.
    if (undo.kind === 'added_list' && status.grants?.taskLists.includes(undo.id)) {
      await changeOrToast(() => access.setGrants({ grants: withoutTaskList(status.grants ?? NO_GRANTS, undo.id) }));
    }
    showActivity();
  };

  /** One plain line: what works, or what the user has to do. */
  const checkLine = (r: AgentAccessCheck): string => {
    switch (r.result) {
      case 'works': {
        const paused = r.status.clients.find((c) => c.paused);
        const unfinished = r.status.clients.find((c) => c.entry === 'pending');
        if (paused) return t('The connection works, but {name} is paused. Resume it above.', { name: nameOf(paused) });
        if (unfinished) return t('The connection works. Finish setting up {name} above.', { name: nameOf(unfinished) });
        return t('Assistants can reach Cadence. If a chat still cannot, start a new chat there.');
      }
      case 'paused':
        return t('The connection works. Assistants are paused, so they read nothing until you resume them.');
      case 'locked':
        return t('Unlock Cadence first.');
      case 'off':
        return t('Agent access is off.');
      case 'helper_missing':
        return t('A part of this copy of Cadence is missing, so assistants cannot connect. Install Cadence again.');
      case 'misplaced':
        return t('Move Cadence to your Applications folder and open it from there first.');
      case 'not_listening':
        return (r.status.problem && PROBLEMS[r.status.problem]) || t('Assistants cannot connect right now. Quit Cadence and open it again.');
      default:
        return t('The helper program did not answer. Quit Cadence and open it again, then refresh once more.');
    }
  };
  const refreshConnection = async () => {
    if (checking) return;
    setChecking(true);
    setChecked(null);
    try {
      const r = await access.refreshConnection();
      if (alive.current) setChecked({ ok: r.ok, line: checkLine(r) });
    } catch {
      if (alive.current) setChecked({ ok: false, line: t('Something went wrong. Try again.') });
    } finally {
      if (alive.current) setChecking(false);
      void load();
    }
  };

  const showActivity = () => void access.activity().then(setActivity, () => setActivity({ rows: [] }));
  const activityList = activity ? (
    <div className="agent-access__activity">
      {activity.rows.length === 0 ? <p className="muted">{t('Nothing in the last 30 days.')}</p> : null}
      <ul>
        {activity.rows.map((r, i) => (
          <li key={`${r.at}-${i}`}>
            <span className="muted small">{new Date(r.at).toLocaleString(displayLocale())}</span> {activityText(r)}{' '}
            {r.undo && !r.undone ? (
              <Button type="button" variant="ghost" aria-label={t('Undo: {change}', { change: activityText(r) })} onClick={() => void undoChange(r)}>
                {t('Undo')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  ) : (
    <div>
      <Button type="button" variant="secondary" onClick={showActivity}>
        {t('Show what assistants did')}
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
            {c.paused ? t('Paused after you said no twice') : c.connected ? t('Connected') : unfinished ? t('Not finished') : t('Ready')}
            {twice ? ` · ${t('added {date}', { date: new Date(c.createdAt).toLocaleDateString(displayLocale()) })}` : ''}
          </span>
        </div>
        {c.paused ? (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void changeOrToast(() => access.resumeClient({ clientId: c.id }))}>
            {t('Resume')}
          </Button>
        ) : null}
        {unfinished ? (
          <Button type="button" variant="secondary" disabled={!connectable} onClick={() => setConnecting({ resume: c })}>
            {t('Finish setup')}
          </Button>
        ) : null}
        <NotesHeaderMenu
          label={t('More for {name}', { name })}
          icon={<IcMoreHorizontal size={16} />}
          items={[
            ...(c.kind !== 'cli' && c.entry !== 'pending' ? [{ id: 'setup', label: t('Show setup'), onSelect: () => void showSetup(c.id, name) }] : []),
            { id: 'disconnect', label: t('Disconnect'), danger: true, onSelect: () => void disconnect(c.id, name) },
          ]}
        />
      </div>
    );
  };

  /** What needs the user, one at a time. The first one decides whether the rest matters. */
  let notice: ReactNode = null;
  if (!status.enabled) {
    if (blocked) notice = <p role="note">{blocked}</p>;
    else if (status.unreadable) notice = <p role="note">{t('The saved settings could not be opened. Connecting an assistant starts over.')}</p>;
  } else if (!status.pinSet) {
    notice = <p role="alert">{t('Assistants can read nothing, because your PIN was removed. Set one in Account & security.')}</p>;
  } else if (stale) {
    notice = (
      <div className="stack" role="alert">
        <p>{t('These settings changed outside your workspace, for example after restoring a backup. Assistants can read nothing until you check them and confirm.')}</p>
        <div>
          <Button type="button" variant="primary" disabled={busy} onClick={askToConfirm}>
            {t('Confirm')}
          </Button>
        </div>
      </div>
    );
  } else if (blocked) {
    notice = <p role="alert">{blocked}</p>;
  } else if (status.problem) {
    notice = <p role="alert">{PROBLEMS[status.problem] ?? t('Assistants cannot connect right now. Turn agent access off and on again.')}</p>;
  } else if (status.paused) {
    notice = <p role="status">{t('Paused. Assistants can read nothing until you resume.')}</p>;
  }

  /** The notice says what to do first; renewing the connection would change nothing about it. */
  const needsUser = status.enabled && (!status.pinSet || stale || blocked !== null);

  return (
    <CollapsibleCard id="agent-access" title={t('Agent access')} defaultOpen={false} badge={badge}>
      <div className="stack agent-access">
        <p>{t('Let an AI assistant on this Mac read the lists you choose, and add to the ones you allow.')}</p>
        {notice}

        {status.enabled ? (
          <>
            <h4>{t('Assistants')}</h4>
            {assistants.length === 0 ? <p className="muted">{t('None connected.')}</p> : assistants.map(clientRow)}
            <div className="row">
              <Button type="button" variant={assistants.length === 0 ? 'primary' : 'secondary'} disabled={!connectable} onClick={() => setConnecting({})}>
                {assistants.length === 0 ? t('Connect an assistant') : t('Connect another')}
              </Button>
              {status.clients.length > 0 ? (
                <Button type="button" variant="secondary" disabled={checking || needsUser} aria-busy={checking} onClick={() => void refreshConnection()}>
                  {t('Refresh connection')}
                </Button>
              ) : null}
            </div>
            {status.clients.length > 0 ? (
              <p className={checked?.ok === false ? 'small' : 'muted small'} role="status">
                {checking ? t('Checking the connection…') : needsUser ? '' : (checked?.line ?? '')}
              </p>
            ) : null}

            <h4>{t('What they can see')}</h4>
            <div className="agent-access__client">
              <div className="agent-access__who">
                <span>
                  {openLists.length === 0 ? t('Nothing yet. Open a list so they can help.') : tn(openLists.length, '1 list open', '{n} lists open')}
                </span>
                {openLists.length > 0 ? (
                  <span className="muted small">
                    {openLists.slice(0, SHOWN_LISTS).join(', ')}
                    {openLists.length > SHOWN_LISTS ? ` ${t('and {n} more', { n: openLists.length - SHOWN_LISTS })}` : ''}
                  </span>
                ) : null}
                {openLists.length > 0 ? (
                  <span className="muted small">
                    {writeLists.length === 0
                      ? editLists.length === 0 && t('They can’t change anything.')
                      : writeLists.length > SHOWN_LISTS
                        ? t('They can add and change: {lists} and {n} more. Undo is under More.', {
                            lists: writeLists.slice(0, SHOWN_LISTS).join(', '),
                            n: writeLists.length - SHOWN_LISTS,
                          })
                        : t('They can add and change: {lists}. Undo is under More.', { lists: writeLists.join(', ') })}
                  </span>
                ) : null}
                {editLists.length > 0 ? (
                  <span className="muted small">
                    {editLists.length > SHOWN_LISTS
                      ? t('They can edit the notes in: {lists} and {n} more. Undo is under More.', {
                          lists: editLists.slice(0, SHOWN_LISTS).join(', '),
                          n: editLists.length - SHOWN_LISTS,
                        })
                      : t('They can edit the notes in: {lists}. Undo is under More.', { lists: editLists.join(', ') })}
                  </span>
                ) : null}
              </div>
              <span ref={changeButton}>
                <Button type="button" variant="secondary" aria-label={t('Change what assistants can see')} disabled={busy} onClick={openPicker}>
                  {t('Change')}
                </Button>
              </span>
            </div>

            <div className="agent-access__client">
              <div className="agent-access__who">
                <span id="agent-create-lists">{t('May create task lists')}</span>
                <span className="muted small">
                  {status.grants?.write?.createTaskLists
                    ? t('On. They can write only to lists they made. Each one is marked in To-dos.')
                    : t('Off. Turning it on asks for your PIN once.')}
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
                <span aria-hidden>{status.grants?.write?.createTaskLists ? t('On') : t('Off')}</span>
              </label>
            </div>

            <details className="agent-access__more">
              <summary>{t('More')}</summary>
              <div className="stack">
                <div className="row">
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => void access.setPaused({ paused: !status.paused })}>
                    {status.paused ? t('Resume all') : t('Pause all')}
                  </Button>
                  <Button type="button" variant="danger" disabled={busy} onClick={() => void turnOff()}>
                    {t('Turn off agent access')}
                  </Button>
                </div>

                <h4>{t('What assistants did')}</h4>
                {activityList}

                <h4>{t('Terminal command')}</h4>
                {commands.map(clientRow)}
                {status.command.installed ? (
                  <p className="muted">
                    {tx('{name} is installed. Try {example}. If the terminal cannot find it, add {line} to {file} and open a new terminal.', {
                      name: <code>{status.command.name}</code>,
                      example: <code>{status.command.name} today</code>,
                      line: <code>export PATH="$HOME/.local/bin:$PATH"</code>,
                      file: <code>~/.zshrc</code>,
                    })}
                  </p>
                ) : (
                  <>
                    <p className="muted">
                      {tx('Read your open lists from a terminal, for example with {example}.', { example: <code>{status.command.name} today</code> })}
                    </p>
                    <div>
                      <Button type="button" variant="secondary" disabled={!connectable} onClick={installCommand}>
                        {t('Install the {name} command', { name: status.command.name })}
                      </Button>
                    </div>
                  </>
                )}

                <h4>{t('Good to know')}</h4>
                <ul className="muted">
                  <li>{t('What an assistant reads goes to its provider, for example OpenAI or Anthropic.')}</li>
                  <li>{t('Locked and archived notes, people, teams and images are never shared.')}</li>
                  <li>{t('Values that look like passwords or keys are hidden, but Cadence cannot recognize every one.')}</li>
                  <li>{t('Connecting an assistant with your PIN is the permission. It lasts until you disconnect it. Nothing is shared while Cadence is locked.')}</li>
                  <li>
                    {t(
                      'Assistants can’t delete anything. In lists you let them change, they can add tasks and sub-tasks, change a title, date or priority, add to the details or change a phrase in them, move tasks, archive finished ones, link notes you opened to them, and put labels on notes and tasks or take them off. Where you let them edit notes, they can change a title, add text or change a phrase. What they add or change is listed above, with Undo, for 30 days.',
                    )}
                  </li>
                </ul>
              </div>
            </details>
          </>
        ) : (
          <>
            <p className="muted small">{t('What it reads goes to that assistant’s provider, for example OpenAI.')}</p>
            <div>
              <Button type="button" variant="primary" disabled={busy || blocked !== null} onClick={() => setConnecting({})}>
                {t('Connect an assistant')}
              </Button>
            </div>
            {hasHistory ? (
              <details className="agent-access__more">
                <summary>{t('What assistants did before')}</summary>
                {activityList}
              </details>
            ) : null}
          </>
        )}
      </div>

      {picking && !preview && !pinAsk ? (
        <AppModal
          title={t('What assistants can see')}
          onClose={closePicker}
          onEscape={() => (dirty ? setPicking('unsaved') : closePicker())}
          closeOnBackdrop={!dirty}
          size="md"
          footer={
            <AppModalActions onCancel={closePicker} onConfirm={() => void saveLists()} confirmLabel={t('Save lists')} confirmDisabled={!dirty} busy={busy} />
          }
        >
          <div className="stack agent-access">
            <p className="muted">
              {t(
                'Every connected assistant can read the lists you tick, and change those where you allow it. Values that look like passwords or keys are hidden, but Cadence cannot recognize every one, so look at the preview.',
              )}
            </p>
            <AgentListPicker grants={draft} onChange={setDraft} onPreview={setPreview} disabled={busy} />
            {picking === 'unsaved' && dirty ? <p role="alert">{t('Save your changes, or press Cancel to drop them.')}</p> : null}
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
