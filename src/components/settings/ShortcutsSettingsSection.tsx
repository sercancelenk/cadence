import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '../ui/Button';
import { CollapsibleCard } from '../ui/CollapsibleCard';
import { useConfirm } from '../ui/ConfirmProvider';
import {
  KEYMAP_SCOPE_LABEL,
  acceleratorFromKeyEvent,
  checkCustomAccelerator,
  entryDisplay,
  heldModifiersDisplay,
  type KeymapId,
} from '../../lib/keymap';
import {
  effectiveBindings,
  groupShortcuts,
  setShortcutRecording,
  shortcutStatusText,
  type ResolvedShortcut,
} from '../../features/shortcuts/shortcutsState';
import { useShortcuts, type UseShortcuts } from '../../features/shortcuts/useShortcuts';
import { t, tc } from '../../lib/i18n';

type RowProps = {
  row: ResolvedShortcut;
  shortcuts: UseShortcuts;
  recordingId: KeymapId | null;
  setRecordingId: (id: KeymapId | null) => void;
};

function ShortcutRow({ row, shortcuts, recordingId, setRecordingId }: RowProps) {
  const { env, rows, busy, apply } = shortcuts;
  const id = row.entry.id;
  const recording = recordingId === id;
  const [held, setHeld] = useState('');
  const [error, setError] = useState<string | null>(null);
  const editable = env.editable && row.entry.customizable;
  const isGlobal = row.entry.scope === 'global';
  const status = shortcutStatusText(row);
  const keys = entryDisplay(row.entry, row.accelerator, env.platform);

  const stop = () => {
    setHeld('');
    setRecordingId(null);
  };

  const save = (accelerator: string | null) => {
    stop();
    void apply({ id, accelerator }).then((r) => {
      setError(r.ok ? null : r.error);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    // Every key goes to the recorder while it listens, Tab included, so nothing else acts on it.
    e.preventDefault();
    e.stopPropagation();
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (e.key === 'Escape' && plain) {
      stop();
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && plain) {
      // Clearing a shortcut puts its default back.
      save(null);
      return;
    }
    const accelerator = acceleratorFromKeyEvent(e, env.platform);
    if (!accelerator) {
      setHeld(heldModifiersDisplay(e, env.platform));
      return;
    }
    const check = checkCustomAccelerator(id, accelerator, effectiveBindings(rows), env.platform);
    if (!check.ok) {
      setError(check.message);
      stop();
      return;
    }
    save(accelerator);
  };

  return (
    <div className="shortcuts-settings__row">
      <div className="shortcuts-settings__label">
        <span>{row.entry.label}</span>
        {status ? (
          <span
            className={`small shortcuts-settings__status${row.status === 'unavailable' || row.status === 'invalid' ? ' shortcuts-settings__status--warn' : ' muted'}`}
          >
            {status}
          </span>
        ) : null}
        {error ? (
          <span className="small shortcuts-settings__error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
      <div className="shortcuts-settings__controls">
        {editable ? (
          <button
            type="button"
            className={`shortcuts-settings__recorder${recording ? ' shortcuts-settings__recorder--on' : ''}`}
            aria-label={
              recording
                ? t('Recording a new shortcut for {name}', { name: row.entry.label })
                : t('Change the shortcut for {name}, now {keys}', { name: row.entry.label, keys })
            }
            disabled={busy || (recordingId !== null && !recording)}
            onClick={() => {
              setError(null);
              if (recording) stop();
              else setRecordingId(id);
            }}
            onKeyDown={onKeyDown}
            onBlur={() => {
              if (recording) stop();
            }}
          >
            {recording ? (held ? `${held}…` : t('Press keys…')) : <kbd>{keys}</kbd>}
          </button>
        ) : (
          <kbd className="shortcuts-settings__fixed">{keys}</kbd>
        )}
        {editable && isGlobal ? (
          <label className="row shortcuts-settings__toggle" style={{ gap: 6, alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={row.enabled}
              disabled={busy || recording}
              onChange={(e) => {
                const enabled = e.target.checked;
                void apply({ id, enabled }).then((r) => setError(r.ok ? null : r.error));
              }}
            />
            <span className="small">{tc('switch', 'On')}</span>
          </label>
        ) : null}
      </div>
    </div>
  );
}

/** Settings → Keyboard shortcuts. Without the desktop bridge it lists the shortcuts read-only. */
export function ShortcutsSettingsSection() {
  const shortcuts = useShortcuts();
  const { env, rows, loaded, loadFailed, busy, resetAll } = shortcuts;
  const { confirm } = useConfirm();
  const [recordingId, setRecordingIdState] = useState<KeymapId | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const recordingRef = useRef(recordingId);
  recordingRef.current = recordingId;

  const setRecordingId = (id: KeymapId | null) => {
    setRecordingIdState(id);
    setShortcutRecording(id !== null);
  };

  useEffect(
    () => () => {
      if (recordingRef.current !== null) setShortcutRecording(false);
    },
    [],
  );

  const groups = groupShortcuts(rows, env);
  const anyCustomized = rows.some((r) => r.customized);

  return (
    <CollapsibleCard id="shortcuts" title={t('Keyboard shortcuts')}>
      <p className="muted">
        {env.editable
          ? t('Click a shortcut and press the keys you want. Esc cancels; Backspace puts the default back.')
          : t('The shortcuts in this version of Cadence. You can change them in the desktop app.')}
      </p>
      {!loaded ? <p className="muted">{t('Loading…')}</p> : null}
      {loadFailed ? <p className="muted">{t('Could not read your saved shortcuts; showing the defaults.')}</p> : null}
      <div className="stack shortcuts-settings" style={{ marginTop: 12, gap: 16 }}>
        {groups.map((group) => (
          <section key={group.scope} className="shortcuts-settings__group" aria-labelledby={`shortcuts-settings-${group.scope}`}>
            <h3 id={`shortcuts-settings-${group.scope}`} className="appearance-settings__label shortcuts-settings__heading">
              {KEYMAP_SCOPE_LABEL[group.scope]}
            </h3>
            {group.scope === 'global' ? (
              <p className="muted small" style={{ margin: '2px 0 6px' }}>
                {t(
                  'Work from any app while Cadence runs. If another app already uses the keys, the row says so; pick different keys.',
                )}
              </p>
            ) : null}
            {group.rows.map((row) => (
              <ShortcutRow
                key={row.entry.id}
                row={row}
                shortcuts={shortcuts}
                recordingId={recordingId}
                setRecordingId={setRecordingId}
              />
            ))}
          </section>
        ))}
      </div>
      {env.editable ? (
        <div className="row" style={{ marginTop: 16, gap: 8, alignItems: 'center' }}>
          <Button
            type="button"
            variant="secondary"
            disabled={busy || !anyCustomized || recordingId !== null}
            onClick={() => {
              void confirm({
                title: t('Reset all shortcuts?'),
                description: t(
                  'Every shortcut goes back to its default keys, and each background shortcut goes back to its default on or off.',
                ),
                confirmLabel: t('Reset all'),
              }).then((yes) => {
                if (!yes) return;
                void resetAll().then((r) => setResetError(r.ok ? null : r.error));
              });
            }}
          >
            {t('Reset all')}
          </Button>
          {resetError ? (
            <span className="small shortcuts-settings__error" role="alert">
              {resetError}
            </span>
          ) : null}
        </div>
      ) : null}
    </CollapsibleCard>
  );
}
