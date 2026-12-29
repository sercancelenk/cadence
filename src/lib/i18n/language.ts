/**
 * Interface language of this device. Stored in localStorage, never in AppData / workspace JSON: older builds
 * ignore the key, and a backup, import or sync never changes somebody's language.
 *
 * The language is read once, when the page loads. Changing it stores the choice and reloads the page, so texts in
 * module-level tables are always in the right language and no screen shows a mix.
 */
import { STORAGE_PREFIX } from '../appBranding';

export type UiLanguage = 'en' | 'tr';

export const UI_LANGUAGE_STORAGE_KEY = `${STORAGE_PREFIX}.uiLanguage.v1`;

/** Each language is named in itself, so people find theirs whatever is on screen. */
export const UI_LANGUAGE_OPTIONS: readonly { value: UiLanguage; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'tr', label: 'Türkçe' },
];

/** English unless Turkish was chosen: an update never changes the language of an existing install. */
export function readStoredUiLanguage(): UiLanguage {
  try {
    return localStorage.getItem(UI_LANGUAGE_STORAGE_KEY) === 'tr' ? 'tr' : 'en';
  } catch {
    return 'en';
  }
}

/** False when the browser refuses storage: the choice would not survive the reload. */
export function storeUiLanguage(language: UiLanguage): boolean {
  try {
    localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, language);
    return localStorage.getItem(UI_LANGUAGE_STORAGE_KEY) === language;
  } catch {
    return false;
  }
}

/** The language this page was loaded in. */
export const uiLanguage: UiLanguage = readStoredUiLanguage();

/**
 * Locale for dates, times and numbers on screen. `undefined` in English keeps the system's own format, as before.
 * Never use it for ids, keys, search or stored values.
 */
export function displayLocale(): string | undefined {
  return uiLanguage === 'tr' ? 'tr-TR' : undefined;
}
