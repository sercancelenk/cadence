/**
 * Accessible name / description bookkeeping for the tooltip controller. While an anchor's `title` is stashed the
 * browser no longer exposes it, so we add a temporary `aria-label` (when the element would have had no other name,
 * i.e. the title WAS its name) or `aria-description` (when the title was only a description).
 */

export type AddedAria = { name: 'aria-label' | 'aria-description'; value: string };

const NAME_DESCENDANT_SELECTOR = 'img[alt]:not([alt=""]), [aria-label], svg > title';
/** Elements whose own text/value never forms their name: it comes from labels / aria (or `title` as last fallback). */
const LABEL_ONLY_SELECTOR = 'select, textarea, input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"])';
const SKIPPED_TEXT_SELECTOR = 'script, style, select, textarea';

/** True when `node` sits under an `aria-hidden="true"` element between itself and `root` (root excluded). */
function isAriaHiddenWithin(node: Element, root: Element): boolean {
  for (let n: Element | null = node; n && n !== root; n = n.parentElement) {
    if (n.getAttribute('aria-hidden') === 'true') return true;
  }
  return false;
}

function hasVisibleText(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').trim() !== '';
  if (!(node instanceof Element)) return false;
  if (node.getAttribute('aria-hidden') === 'true' || node.matches(SKIPPED_TEXT_SELECTOR)) return false;
  for (const child of Array.from(node.childNodes)) if (hasVisibleText(child)) return true;
  return false;
}

/**
 * Small heuristic, deliberately NOT a full accname computation. It looks at: aria-label / aria-labelledby, `<label>`s
 * for form controls (which never get a name from their content or value; `<input type=button|submit|reset|image>`
 * are treated as content-named), then text and named descendants (`img[alt]`, `[aria-label]`, `svg > title`),
 * ignoring `aria-hidden="true"` subtrees and `<select>`/`<textarea>`/script/style text.
 * Known limits: `hidden` / CSS-hidden content still counts, `<label>`s are only counted not read, aria-labelledby
 * targets are not resolved, and `<fieldset>/<legend>`, `<table>/<caption>` and `<figure>/<figcaption>` naming is not modelled.
 */
export function hasAccessibleName(el: Element): boolean {
  if ((el.getAttribute('aria-label') ?? '').trim() !== '' || el.hasAttribute('aria-labelledby')) return true;
  if (el instanceof HTMLInputElement && el.matches(':is([type="button"], [type="submit"], [type="reset"], [type="image"])')) {
    if ((el.type === 'image' ? el.alt : el.value).trim() !== '') return true;
  }
  if (el.matches(LABEL_ONLY_SELECTOR)) {
    const labels = (el as HTMLInputElement).labels;
    return !!labels && labels.length > 0;
  }
  if (hasVisibleText(el)) return true;
  for (const n of Array.from(el.querySelectorAll(NAME_DESCENDANT_SELECTOR))) {
    if (!isAriaHiddenWithin(n, el)) return true;
  }
  const labels = (el as HTMLInputElement).labels;
  return !!labels && labels.length > 0;
}

export function applyAria(el: Element, title: string): AddedAria | null {
  if (!hasAccessibleName(el)) {
    el.setAttribute('aria-label', title);
    return { name: 'aria-label', value: title };
  }
  if (!el.hasAttribute('aria-describedby') && !el.hasAttribute('aria-description')) {
    el.setAttribute('aria-description', title);
    return { name: 'aria-description', value: title };
  }
  return null;
}

/** Removes only what we added, and only if nobody (React) has changed it since. */
export function undoAria(el: Element, added: AddedAria | null): void {
  if (added && el.getAttribute(added.name) === added.value) el.removeAttribute(added.name);
}
