import type { StructuredTextLanguage } from '../../lib/structuredText';

type StructuredTextLanguageToggleProps = {
  language: StructuredTextLanguage;
  /** Called for the other language only; the pane converts its text and then changes `language`. */
  onSwitch?: (language: StructuredTextLanguage) => void;
};

/** Shows what the text is, and converts it to the other language on click. */
export function StructuredTextLanguageToggle({ language, onSwitch }: StructuredTextLanguageToggleProps) {
  return (
    <div className="structured-text-editor__lang" role="group" aria-label="Language">
      {(['json', 'yaml'] as const).map((lang) => {
        const active = language === lang;
        const name = lang.toUpperCase();
        return (
          <button
            key={lang}
            type="button"
            className={`structured-text-editor__lang-btn${active ? ' structured-text-editor__lang-btn--active' : ''}`}
            aria-current={active}
            aria-label={active ? `${name}, current language` : `Convert to ${name}`}
            title={active ? `The text is ${name}` : `Convert to ${name}`}
            disabled={!onSwitch}
            onClick={() => {
              if (!active) onSwitch?.(lang);
            }}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}
