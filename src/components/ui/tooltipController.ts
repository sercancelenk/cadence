/**
 * Framework-free controller behind `TooltipLayer`: delegated listeners on `document` that track the single
 * element whose `title` should be shown as a styled tooltip.
 *
 * Contract (see TooltipLayer.test.tsx):
 *  - No per-element listeners; the pointerover handler walks up the ancestors (O(depth)) and only does more work
 *    when the anchor actually changes. No layout reads on the pointer path except when a tooltip opens.
 *  - While an anchor is active its `title` is moved to `data-tooltip-title` and the attribute is set to `""`
 *    (so the native tip never shows, and per the HTML advisory-information rules an empty title also stops the
 *    element inheriting a titled ancestor's tip). It is restored on hide. A temporary `aria-label` /
 *    `aria-description` keeps the accessible name / description (see `tooltipA11y.ts`).
 *  - Because the placeholder is `""`, a later change by React is observable: a new value re-stashes, removal or
 *    an empty value means "the title is gone" (hide, restore nothing). Our own writes are dropped with
 *    `takeRecords()` so they are never mistaken for React's.
 *  - It never touches anything inside an editable surface (contenteditable / ProseMirror) or inside a
 *    `data-native-title` subtree: editors observe DOM attribute changes and could read them back into a note.
 */
import { applyAria, undoAria, type AddedAria } from './tooltipA11y';
import {
  isAnchorStale,
  snapshotAnchor,
  TOOLTIP_ANCHOR_CHECK_MS,
  type AnchorSnapshot,
  type TooltipPlacement,
} from './tooltipGeometry';

export { computeTooltipPosition } from './tooltipGeometry';
export type { TooltipPlacement };

export const TOOLTIP_SHOW_DELAY_MS = 300;
/** A tooltip hidden this recently makes the next one open without the delay (moving along a toolbar). */
export const TOOLTIP_GRACE_MS = 400;

export const TOOLTIP_STASH_ATTR = 'data-tooltip-title';
export const TOOLTIP_OPT_OUT_ATTR = 'data-native-title';
export const TOOLTIP_PLACEMENT_ATTR = 'data-tooltip-placement';
/**
 * Opt-in for popup triggers that expose `aria-expanded` but are not ARIA menus (so no `aria-haspopup`), e.g. a
 * disclosure panel that opens beside the trigger: no tooltip while the trigger is expanded. Do not use it on
 * inline toggles whose panel does not overlap the trigger.
 */
export const TOOLTIP_HIDE_EXPANDED_ATTR = 'data-tooltip-hide-expanded';

const EXCLUDED_SELECTOR = `[${TOOLTIP_OPT_OUT_ATTR}], [contenteditable]:not([contenteditable="false"]), .ProseMirror`;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta']);

export type TooltipState = {
  text: string;
  anchor: Element;
  placement: TooltipPlacement;
};

type Active = {
  el: Element;
  stashed: string;
  added: AddedAria | null;
  attrObserver: MutationObserver;
  treeObserver: MutationObserver;
  pollTimer: ReturnType<typeof setInterval>;
};

function findAnchor(target: EventTarget | null): Element | null {
  let el: Element | null =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  while (el) {
    // A stashed anchor has `title=""` plus the stash attribute; an authored `title=""` is not an anchor.
    if (el.hasAttribute(TOOLTIP_STASH_ATTR) || (el.getAttribute('title') ?? '').trim() !== '') {
      return el.closest(EXCLUDED_SELECTOR) ? null : el;
    }
    el = el.parentElement;
  }
  return null;
}

/** A popup trigger whose popup is open must not show a tooltip over its own popup. */
function isOpenMenuTrigger(el: Element): boolean {
  if (el.getAttribute('aria-expanded') !== 'true') return false;
  return (el.getAttribute('aria-haspopup') ?? 'false') !== 'false' || el.hasAttribute(TOOLTIP_HIDE_EXPANDED_ATTR);
}

export function createTooltipController(
  doc: Document,
  onChange: (state: TooltipState | null) => void,
): { destroy: () => void } {
  const win = doc.defaultView;
  let active: Active | null = null;
  let pending: { el: Element; timer: ReturnType<typeof setTimeout> } | null = null;
  let lastHiddenAt = Number.NEGATIVE_INFINITY;
  let modality: 'keyboard' | 'pointer' | null = null;

  const placementOf = (el: Element): TooltipPlacement =>
    el.getAttribute(TOOLTIP_PLACEMENT_ATTR) === 'top' ? 'top' : 'bottom';

  const stash = (el: Element, title: string): AddedAria | null => {
    el.setAttribute(TOOLTIP_STASH_ATTR, title);
    el.setAttribute('title', ''); // empty, not removed: see the header comment
    return applyAria(el, title);
  };

  const cancelPending = () => {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending = null;
  };

  /** `restoreTitle` is false when React already decided the title is gone (removed or emptied). */
  const release = (restoreTitle: boolean) => {
    cancelPending();
    const a = active;
    if (!a) return;
    active = null;
    // Anything still queued for the title is React's (ours are dropped at write time): it wins.
    const reactWrote = a.attrObserver.takeRecords().some((r) => r.attributeName === 'title');
    a.attrObserver.disconnect();
    a.treeObserver.disconnect();
    clearInterval(a.pollTimer);
    lastHiddenAt = Date.now();
    // Also when detached: a node re-inserted later must not come back with `title=""` and our attributes.
    if (restoreTitle && !reactWrote && a.el.getAttribute('title') === '') a.el.setAttribute('title', a.stashed);
    a.el.removeAttribute(TOOLTIP_STASH_ATTR);
    undoAria(a.el, a.added);
    onChange(null);
  };
  const hide = () => release(true);

  const show = (el: Element) => {
    pending = null;
    const own = el.getAttribute('title') ?? '';
    const raw = own.trim() !== '' ? own : (el.getAttribute(TOOLTIP_STASH_ATTR) ?? '');
    if (!el.isConnected || raw.trim() === '' || el.closest(EXCLUDED_SELECTOR) || isOpenMenuTrigger(el)) {
      return;
    }
    hide();
    const added = stash(el, raw);
    const attrObserver = new MutationObserver((records) => {
      if (!active || active.el !== el) return;
      // Opened by keyboard (Enter/Space) while the tooltip is up: get out of the popup's way.
      if (isOpenMenuTrigger(el)) {
        hide();
        return;
      }
      if (!records.some((r) => r.attributeName === 'title')) return;
      const next = el.getAttribute('title');
      if (next === null || next.trim() === '') {
        release(false); // React removed or emptied the title: nothing to restore
        return;
      }
      // React wrote a new title while stashed: the new value wins.
      undoAria(el, active.added);
      active.added = stash(el, next);
      attrObserver.takeRecords(); // our own re-stash write
      active.stashed = next;
      onChange({ text: next, anchor: el, placement: placementOf(el) });
    });
    attrObserver.observe(el, { attributes: true, attributeFilter: ['title', 'aria-expanded'] });
    const treeObserver = new MutationObserver(() => {
      if (active && !active.el.isConnected) hide();
    });
    treeObserver.observe(doc.documentElement, { childList: true, subtree: true });
    // Only while visible: close if the anchor moved, vanished or got disabled under the bubble.
    const base: AnchorSnapshot = snapshotAnchor(el);
    const pollTimer = setInterval(() => {
      if (active?.el === el && isAnchorStale(el, base)) hide();
    }, TOOLTIP_ANCHOR_CHECK_MS);
    active = { el, stashed: raw, added, attrObserver, treeObserver, pollTimer };
    onChange({ text: raw, anchor: el, placement: placementOf(el) });
  };

  const schedule = (el: Element, immediate: boolean) => {
    cancelPending();
    if (isOpenMenuTrigger(el)) return;
    const warm = active !== null || Date.now() - lastHiddenAt < TOOLTIP_GRACE_MS;
    if (immediate || warm) {
      show(el);
      return;
    }
    pending = { el, timer: setTimeout(() => show(el), TOOLTIP_SHOW_DELAY_MS) };
  };

  const onPointerOver = (e: Event) => {
    if ((e as PointerEvent).pointerType === 'touch') return;
    // Drag / text selection: no tooltips while a button is held. Read from the event itself, never remembered, so
    // a lost pointerup (native menu, release outside the window, HTML5 drag) cannot leave tooltips switched off.
    // Pointer shows only start here and a press always cancels them (pointerdown), so `show()` needs no extra guard.
    if ((e as PointerEvent).buttons > 0) {
      hide(); // also drops a pending show
      return;
    }
    const anchor = findAnchor(e.target);
    if (!anchor) {
      hide();
      return;
    }
    if (anchor === active?.el || anchor === pending?.el) return;
    schedule(anchor, false);
  };
  const onPointerOut = (e: Event) => {
    if ((e as PointerEvent).relatedTarget === null) hide();
  };
  const onPointerDown = () => {
    modality = 'pointer';
    hide();
  };
  const onFocusIn = (e: Event) => {
    if (modality !== 'keyboard') return; // mouse focus (and programmatic focus after a click) never pops a tooltip
    const t = e.target;
    if (!(t instanceof Element)) return;
    let visible = false;
    try {
      visible = t.matches(':focus-visible');
    } catch {
      visible = false;
    }
    if (!visible) return;
    const anchor = findAnchor(t);
    if (anchor && anchor !== active?.el) schedule(anchor, true);
  };
  const onKeyDown = (e: Event) => {
    // Never prevent or stop: menus, dialogs and shortcuts rely on every key reaching them.
    if (MODIFIER_KEYS.has((e as KeyboardEvent).key)) return;
    modality = 'keyboard';
    hide(); // also cancels a pending show
  };
  const hideIfBusy = () => {
    if (active || pending) hide();
  };

  doc.addEventListener('pointerover', onPointerOver, true);
  doc.addEventListener('pointerout', onPointerOut, true);
  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('focusin', onFocusIn, true);
  doc.addEventListener('focusout', hide, true);
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('scroll', hideIfBusy, { capture: true, passive: true });
  win?.addEventListener('blur', hide);
  win?.addEventListener('resize', hide);

  return {
    destroy() {
      hide();
      doc.removeEventListener('pointerover', onPointerOver, true);
      doc.removeEventListener('pointerout', onPointerOut, true);
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('focusin', onFocusIn, true);
      doc.removeEventListener('focusout', hide, true);
      doc.removeEventListener('keydown', onKeyDown, true);
      doc.removeEventListener('scroll', hideIfBusy, true);
      win?.removeEventListener('blur', hide);
      win?.removeEventListener('resize', hide);
    },
  };
}
