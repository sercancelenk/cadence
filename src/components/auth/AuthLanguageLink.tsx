import { useState } from 'react';
import { storeUiLanguage, uiLanguage, UI_LANGUAGE_OPTIONS } from '../../lib/i18n/language';

import { RELOAD_HELD_MS, reloadHeldText } from '../settings/LanguageSetting';

/**
 * Sign-in and sign-up: someone who is not signed in yet cannot reach Settings, so the other interface language is
 * offered here, named in itself ("Türkçe" on the English screen, "English" on the Turkish one). Nobody is signed in,
 * so there is nothing to save first: the choice is stored on this device and the page reloads in that language.
 * If the browser refuses storage, nothing changes.
 */
export function AuthLanguageLink({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const other = UI_LANGUAGE_OPTIONS.find((opt) => opt.value !== uiLanguage) ?? UI_LANGUAGE_OPTIONS[0]!;
  const [held, setHeld] = useState(false);
  return (
    <p className="muted small" style={{ margin: 0 }}>
      <button
        type="button"
        className="auth-link auth-link--muted"
        style={{ marginLeft: 0 }}
        lang={other.value}
        onClick={() => {
          if (!storeUiLanguage(other.value)) return;
          // A file left open with unsaved text keeps the page: say so instead of doing nothing.
          window.setTimeout(() => setHeld(true), RELOAD_HELD_MS);
          reload();
        }}
      >
        {other.label}
      </button>
      {held ? <span role="status"> {reloadHeldText()}</span> : null}
    </p>
  );
}
