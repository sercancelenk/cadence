import { useState } from 'react';
import { t, uiLanguage } from '../../lib/i18n';
import { storeUiLanguage, UI_LANGUAGE_OPTIONS, type UiLanguage } from '../../lib/i18n/language';
import {
  flushPendingSaveGlobal,
  hasUnsavedEdits,
  runBeforeFlushHooksReporting,
  whenUserOperationsIdle,
} from '../../lib/pendingSaveFlush';

type SwitchState = 'idle' | 'saving' | 'saving-stopped' | 'save-failed' | 'not-stored' | 'waiting';

/** A page that is still here this long after a reload was asked for is holding unsaved text of its own. */
export const RELOAD_HELD_MS = 1500;

const SAVE_PASSES = 3;

/** The reload did not happen: some page kept its unsaved text. */
export const reloadHeldText = () =>
  t('Something you are editing is not saved yet. Save it, then reload or reopen Cadence to see the new language.');

const messageFor = (state: SwitchState): string | null => {
  switch (state) {
    case 'saving-stopped':
      return t('Saving has stopped, and changing the language now would lose your changes since then. Export a backup first, then fix the save problem.');
    case 'save-failed':
      return t('Your latest changes could not be saved, so the language was not changed. Try again after the save problem is gone.');
    case 'not-stored':
      return t('This device did not keep the choice, so the language was not changed.');
    case 'waiting':
      return reloadHeldText();
    default:
      return null;
  }
};

/**
 * Interface language of this device. Everything typed is saved first; only then the page reloads in the new
 * language. If saving fails, nothing changes.
 */
export function LanguageSetting({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const [state, setState] = useState<SwitchState>('idle');
  const [chosen, setChosen] = useState<UiLanguage>(uiLanguage);

  const choose = async (language: UiLanguage) => {
    if (language === chosen || state === 'saving') return;
    setState('saving');
    try {
      // An image being stored or a note being encrypted lands first; a draft that cannot be saved stops the switch.
      await whenUserOperationsIdle();
      if ((await runBeforeFlushHooksReporting()).unsaved > 0) throw new Error('a draft could not be saved');
      // Again when something else (quick note, an assistant) changed the workspace while it was being written.
      for (let pass = 0; pass < SAVE_PASSES; pass += 1) {
        await flushPendingSaveGlobal();
        if (!hasUnsavedEdits()) break;
      }
    } catch {
      // The save banner already names the problem.
      setState('save-failed');
      return;
    }
    // While saving is stopped the flush above resolves quietly, and the page may hold edits the disk does not have.
    // From this check to the reload: no await.
    if (hasUnsavedEdits()) {
      setState('saving-stopped');
      return;
    }
    if (!storeUiLanguage(language)) {
      setState('not-stored');
      return;
    }
    setChosen(language);
    if (language === uiLanguage) {
      setState('idle');
      return;
    }
    window.setTimeout(() => setState('waiting'), RELOAD_HELD_MS);
    reload();
  };

  const message = messageFor(state);
  return (
    <div className="appearance-settings__block">
      <div className="appearance-settings__block-head">
        <span className="appearance-settings__label" id="ui-language-label">
          {/* Named in both languages, so it can be found from either. */}
          {uiLanguage === 'tr' ? 'Dil / Language' : 'Language / Dil'}
        </span>
        <span className="appearance-settings__hint muted small">
          {t('Menus, buttons and messages. Your notes and tasks stay as you wrote them.')}
        </span>
      </div>
      <div className="seg" role="group" aria-labelledby="ui-language-label">
        {UI_LANGUAGE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            lang={opt.value}
            className={`seg__btn${chosen === opt.value ? ' seg__btn--on' : ''}`}
            aria-pressed={chosen === opt.value}
            disabled={state === 'saving'}
            onClick={() => void choose(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {message ? (
        <p className="muted small" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}
