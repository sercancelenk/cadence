/** Tells the page and the desktop app which language is on screen. Imported first by `main.tsx`. */
import { uiLanguage } from './language';

document.documentElement.lang = uiLanguage;

// Older desktop builds have no such call; menus and dialogs then stay English.
window.cadence?.setUiLanguage?.(uiLanguage)?.catch((err: unknown) => {
  console.warn('[cadence] could not pass the interface language to the app', err);
});
