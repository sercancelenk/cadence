/**
 * When the window may open "What's new" by itself: never over something the person is doing or has to answer.
 * The workspace being signed in, unlocked and loaded is given by where the host is mounted (inside the PIN gate and
 * after the data is ready); this covers the rest.
 */

/** Quiet this long after the last key or click. */
export const QUIET_MS = 3_000;
/** Longer while a text field has the focus: a pause in typing is not the end of it. */
export const EDITING_QUIET_MS = 20_000;

export type CalmInput = {
  /** The window is shown (not hidden in the menu bar, not minimized). */
  visible: boolean;
  /** The window has the focus (the app may have been opened in the background, by an assistant). */
  focused: boolean;
  /** Another dialog is up: the welcome tour, a question, the command palette, a notes passphrase prompt. */
  dialogOpen: boolean;
  /** A banner reports a data problem (a failed save, a workspace that could not be read, data that may be missing). */
  dataProblem: boolean;
  /** Time since the last key, click or touch. */
  msSinceInput: number;
  /** A text field or editor has the focus. */
  editing: boolean;
};

export function isCalmMoment(i: CalmInput): boolean {
  if (!i.visible || !i.focused || i.dialogOpen || i.dataProblem) return false;
  return i.msSinceInput >= (i.editing ? EDITING_QUIET_MS : QUIET_MS);
}

/** Dialogs of this app all say so (AppModal, the tour, the command palette, pickers). */
const DIALOG = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';

export function isEditable(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const kind = el.type.toLowerCase();
    return !el.readOnly && !el.disabled && !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(kind);
  }
  return el.getAttribute('role') === 'textbox';
}

/** Reads the page as it is now. */
export function readCalmInput(doc: Document, lastInputAt: number, now: number, dataProblem: boolean): CalmInput {
  return {
    visible: doc.visibilityState === 'visible',
    focused: doc.hasFocus(),
    dialogOpen: !!doc.querySelector(DIALOG),
    dataProblem,
    msSinceInput: now - lastInputAt,
    editing: isEditable(doc.activeElement),
  };
}
