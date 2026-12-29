import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IcKey } from '../../components/icons';
import { AppModal } from '../../components/ui/AppModal';
import { t } from '../../lib/i18n';
import { KEYMAP_SCOPE_LABEL, entryDisplay } from '../../lib/keymap';
import { PATH_SETTINGS } from '../../lib/routes';
import { groupShortcuts, SHORTCUTS_SHEET_OPEN_EVENT, shortcutStatusText } from './shortcutsState';
import { useShortcuts } from './useShortcuts';

export type ShortcutsCheatSheetProps = { onClose: () => void };

/** ⌘/ card: every shortcut that works in this build, from the keymap and the saved bindings. */
export function ShortcutsCheatSheet({ onClose }: ShortcutsCheatSheetProps) {
  const navigate = useNavigate();
  const { env, rows } = useShortcuts();
  const groups = groupShortcuts(rows, env);

  return (
    <AppModal
      title={t('Keyboard shortcuts')}
      icon={<IcKey size={18} />}
      onClose={onClose}
      size="lg"
      layout="flex"
      showCloseButton
      panelClassName="shortcuts-sheet-dialog"
      bodyClassName="shortcuts-sheet"
      footer={
        <div className="app-modal__actions">
          {env.editable ? (
            <button
              type="button"
              className="app-modal__btn-cancel"
              onClick={() => {
                onClose();
                navigate({ pathname: PATH_SETTINGS, hash: 'shortcuts' });
              }}
            >
              {t('Change shortcuts…')}
            </button>
          ) : null}
          <button type="button" className="app-modal__btn-confirm" onClick={onClose}>
            {t('Done')}
          </button>
        </div>
      }
    >
      {groups.map((group) => (
        <section key={group.scope} className="shortcuts-sheet__group" aria-labelledby={`shortcuts-sheet-${group.scope}`}>
          <h3 id={`shortcuts-sheet-${group.scope}`} className="shortcuts-sheet__heading">
            {KEYMAP_SCOPE_LABEL[group.scope]}
          </h3>
          {group.scope === 'global' ? (
            <p className="muted small shortcuts-sheet__note">{t('Work while Cadence runs in the background, from any app.')}</p>
          ) : null}
          <dl className="shortcuts-sheet__list">
            {group.rows.map((row) => {
              const status = shortcutStatusText(row);
              const off = row.entry.scope === 'global' && !row.enabled;
              return (
                <div key={row.entry.id} className={`shortcuts-sheet__row${off ? ' shortcuts-sheet__row--off' : ''}`}>
                  <dt className="shortcuts-sheet__label">
                    {row.entry.label}
                    {status ? <span className="muted small shortcuts-sheet__status"> · {status}</span> : null}
                  </dt>
                  <dd className="shortcuts-sheet__keys">
                    <kbd>{entryDisplay(row.entry, row.accelerator, env.platform)}</kbd>
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </AppModal>
  );
}

/** Opens the cheat sheet on {@link SHORTCUTS_SHEET_OPEN_EVENT} (Help › Keyboard Shortcuts, ⌘/, ⌘K). */
export function ShortcutsCheatSheetHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(SHORTCUTS_SHEET_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(SHORTCUTS_SHEET_OPEN_EVENT, onOpen);
  }, []);
  return open ? <ShortcutsCheatSheet onClose={() => setOpen(false)} /> : null;
}
