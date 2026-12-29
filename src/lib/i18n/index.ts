/**
 * Interface texts. The English text in the code is both the source and the key:
 *
 *   t('New note')                                    plain text
 *   t('Delete “{name}”?', { name })                  with values
 *   tn(count, '{n} task', '{n} tasks')               singular / plural
 *   tc('archive', 'Restore')                         same English, another meaning on this screen
 *   tx('Press <b>Undo</b>.', { b: (c) => <strong>{c}</strong> })   text with elements inside
 *
 * A text missing from the Turkish catalog shows in English, never as an empty string or a key name. Always pass
 * literals: `scripts/i18n/scan.mjs` reads the calls from the source and `catalog.test.ts` checks them against the
 * catalog. User content, stored values, ids, logs, export formats and text for an AI model never go through here.
 */
import { createElement, Fragment, type ReactNode } from 'react';
import { uiLanguage } from './language';
import { TURKISH } from './tr';

export { displayLocale, uiLanguage } from './language';

type VarNames<S extends string> = S extends `${string}{${infer K}}${infer Rest}` ? K | VarNames<Rest> : never;
type Vars<S extends string> = { [K in VarNames<S>]: string | number };
type VarArgs<S extends string> = [VarNames<S>] extends [never] ? [] : [vars: Vars<S>];

const catalog: Readonly<Record<string, string>> | null = uiLanguage === 'tr' ? TURKISH : null;

/** Key of a text that needs its own translation in one place. */
export function contextKey(context: string, source: string): string {
  return `${context}::${source}`;
}

function lookup(key: string): string | undefined {
  return catalog && Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] || undefined : undefined;
}

function fill(text: string, vars: Readonly<Record<string, unknown>> | undefined): string {
  if (!vars) return text;
  // One pass with a function: a value holding "{x}" or "$&" is shown as written.
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole,
  );
}

export function t<S extends string>(source: S, ...args: VarArgs<S>): string {
  return fill(lookup(source) ?? source, args[0]);
}

export function tc<S extends string>(context: string, source: S, ...args: VarArgs<S>): string {
  return fill(lookup(contextKey(context, source)) ?? lookup(source) ?? source, args[0]);
}

type OtherVars<S extends string> = Omit<Vars<S>, 'n'>;
type PluralArgs<S extends string> = [Exclude<VarNames<S>, 'n'>] extends [never] ? [] : [vars: OtherVars<S>];

/** `{n}` is the count; pass `n` in the extra values to show it formatted. */
export function tn<One extends string, Other extends string>(
  count: number,
  one: One,
  other: Other,
  ...args: PluralArgs<One | Other>
): string {
  const source: string = count === 1 ? one : other;
  return fill(lookup(source) ?? source, { n: count, ...args[0] });
}

type RichPart = string | number | ReactNode | ((children: ReactNode) => ReactNode);

/**
 * Text with elements inside. `<b>…</b>` calls the function `b` with the text between the tags, `{name}` puts a value
 * or an element there. Tags do not nest. A tag without a function shows its text alone.
 */
export function tx(source: string, parts: Readonly<Record<string, RichPart>>): ReactNode {
  return renderRich(lookup(source) ?? source, parts);
}

/** `tx` for a text that depends on a count. */
export function txn(count: number, one: string, other: string, parts: Readonly<Record<string, RichPart>>): ReactNode {
  return tx(count === 1 ? one : other, { n: count, ...parts });
}

function renderRich(text: string, parts: Readonly<Record<string, RichPart>>): ReactNode {
  const has = (name: string) => Object.prototype.hasOwnProperty.call(parts, name);
  const out: ReactNode[] = [];
  const pattern = /<(\w+)>([\s\S]*?)<\/\1>|\{(\w+)\}/g;
  let last = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) {
      const wrap = has(m[1]) ? parts[m[1]] : undefined;
      const inner = renderRich(m[2], parts);
      out.push(typeof wrap === 'function' ? wrap(inner) : inner);
    } else {
      const value = has(m[3]) ? parts[m[3]] : undefined;
      out.push(value === undefined || typeof value === 'function' ? m[0] : value);
    }
  }
  if (last === 0) return text;
  if (last < text.length) out.push(text.slice(last));
  return createElement(Fragment, null, ...out);
}
