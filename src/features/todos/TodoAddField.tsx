import { useEffect, useRef, type ReactNode } from 'react';
import { isComposingKey } from '../../lib/imeKey';
import { t, tc, tx } from '../../lib/i18n';

/**
 * The field a task is typed into where it will stand: a dashed circle in the circles' place, the text in the titles'.
 * Enter adds and the field stays open and empty for the next one; Escape closes it and the words stay in `value`.
 */
const key = (c: ReactNode) => <kbd>{c}</kbd>;

export function TodoAddField({
  value,
  onChange,
  onAdd,
  onClose,
  label,
  placeholder,
  level,
}: {
  value: string;
  onChange: (value: string) => void;
  /** `details`: ⇧ Enter, open the new task on its description. */
  onAdd: (details: boolean) => void;
  onClose: () => void;
  label: string;
  placeholder: string;
  level: 'top' | 'sub';
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const add = (details: boolean) => {
    if (!value.trim()) return;
    onAdd(details);
    if (!details) input.current?.focus();
  };
  return (
    <div className={`todos-add todos-add--${level}`}>
      <span className="todos-add__ring" aria-hidden />
      <input
        ref={input}
        className="todos-add__input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        onKeyDown={(e) => {
          if (isComposingKey(e)) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            add(e.shiftKey && level === 'top');
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <span className="todos-add__hint">
        {level === 'top'
          ? tx('<k>Enter</k> add · <k>⇧ Enter</k> add with details · <k>Esc</k> close', { k: key })
          : tx('<k>Enter</k> add · <k>Esc</k> close', { k: key })}
      </span>
      <button type="button" className="btn btn--small btn--primary" onClick={() => add(false)} disabled={!value.trim()}>
        {t('Add')}
      </button>
      <button type="button" className="btn btn--small" onClick={onClose}>
        {tc('close', 'Done')}
      </button>
    </div>
  );
}
