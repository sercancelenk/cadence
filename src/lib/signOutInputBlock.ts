import { t } from './i18n';
/**
 * Input block for a running sign-out. From the moment the sign-out guards said yes until the sign-out
 * ends or fails, no user input may reach the app: an edit typed after the workspace was sealed would be
 * refused (see `sealWorkspaceForSignOut`), so it must not be possible to type it.
 *
 * Set synchronously on the DOM, not through React state, so it holds before the next render. Every
 * element directly under <body> becomes `inert`: the app root, and the portals the shell renders there
 * (modals, menus, the editor toolbar). Dialogs mounted after the block (a quit question) stay usable.
 * A small "Signing out…" status is shown outside the inert elements.
 */

const STATUS_CLASS = 'signout-status';

let inertByBlock: Element[] | null = null;
let statusEl: HTMLElement | null = null;

export function blockInputForSignOut(): void {
  if (typeof document === 'undefined' || inertByBlock) return;
  // Blur first: a blur handler may still hand a draft to the workspace, and the seal writes it.
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) active.blur();
  const marked: Element[] = [];
  for (const el of Array.from(document.body.children)) {
    // Already inert for another reason: not ours to lift later.
    if (el.hasAttribute('inert')) continue;
    el.setAttribute('inert', '');
    marked.push(el);
  }
  inertByBlock = marked;
  const status = document.createElement('div');
  status.className = STATUS_CLASS;
  status.setAttribute('role', 'status');
  status.textContent = t('Signing out…');
  document.body.appendChild(status);
  statusEl = status;
}

/** The sign-out ended or failed: lift exactly what `blockInputForSignOut` set. */
export function releaseInputBlockForSignOut(): void {
  for (const el of inertByBlock ?? []) el.removeAttribute('inert');
  inertByBlock = null;
  statusEl?.remove();
  statusEl = null;
}

export function inputBlockedForSignOut(): boolean {
  return inertByBlock !== null;
}
