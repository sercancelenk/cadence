/** What the JSON / YAML buttons do to a document. Pure: decides, never edits. */
import {
  convertStructuredText,
  emptyTextForLanguageSwitch,
  isEmptyStructuredText,
  prepareStructuredTextInput,
  rewriteLooseJsonAsYaml,
  validateStructuredText,
  type StructuredTextLanguage,
} from './structuredText';
import type { StructuredTextLoss } from './structuredTextLossless';
import { t } from './i18n';

export type StructuredTextLanguageSwitch =
  | {
      ok: true;
      /** `label`: the text already is, or only looks like, the other language and stays byte for byte. */
      kind: 'empty' | 'converted' | 'label';
      text: string;
      losses?: StructuredTextLoss[];
      /** Paste clean-up that ran on the way (code fence, assignment wrapper, …). */
      notice?: string;
    }
  | { ok: false; error: string };

function isStrictJson(text: string): boolean {
  try {
    JSON.parse(prepareStructuredTextInput(text));
    return true;
  } catch {
    return false;
  }
}

const looksLikeJson = (text: string) => /^[[{"]/.test(prepareStructuredTextInput(text));

/**
 * Plan a click on the other language. The label always ends up describing the text:
 * readable text is converted, text that already is the other language only gets its label corrected,
 * and broken text in the current language is refused, because switching would only mislabel it.
 */
export function planLanguageSwitch(text: string, target: StructuredTextLanguage): StructuredTextLanguageSwitch {
  if (isEmptyStructuredText(text)) {
    return { ok: true, kind: 'empty', text: emptyTextForLanguageSwitch(text, target) ?? text };
  }
  const source: StructuredTextLanguage = target === 'json' ? 'yaml' : 'json';
  if (target === 'json' && isStrictJson(text)) return { ok: true, kind: 'label', text };

  const converted = convertStructuredText(text, target);
  if (converted.ok) return { ...converted, kind: 'converted' };

  if (target === 'yaml' && looksLikeJson(text)) {
    // Trailing commas, bare keys and comments are not JSON, but YAML can read many of them.
    const loose = rewriteLooseJsonAsYaml(text);
    if (loose.ok) return { ...loose, kind: 'converted' };
  }
  if (looksLikeJson(text) !== (source === 'json')) return { ok: true, kind: 'label', text };

  const reason = validateStructuredText(text, source).message ?? converted.error;
  return { ok: false, error: reason.split('\n')[0]!.replace(/:$/, '') };
}

/** One line telling the user what a switch did. */
export function describeLanguageSwitch(
  plan: StructuredTextLanguageSwitch & { ok: true },
  target: StructuredTextLanguage,
): string {
  const name = target.toUpperCase();
  if (plan.kind === 'converted') {
    return plan.notice
      ? t('Converted to {name}. {notice}', { name, notice: plan.notice })
      : t('Converted to {name}', { name });
  }
  return validateStructuredText(plan.text, target).valid
    ? t('The text already was {name}, so only the label changed', { name })
    : t('The text does not look like {other}, so only the label changed to {name}', {
        other: target === 'json' ? 'YAML' : 'JSON',
        name,
      });
}
