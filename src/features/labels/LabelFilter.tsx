import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Label } from '../../model';
import { useFocusWhenLost } from './useFocusWhenLost';
import { t } from '../../lib/i18n';
import { EditableLabelChip } from './LabelChip';
import { LabelPicker } from './LabelPicker';
import { useLabelActions } from './useLabels';

/** The button that opens the filter, drawn by the page, and the picker under it. */
export function LabelFilterButton({
  labels,
  value,
  onChange,
  onOpenChange,
  children,
}: {
  labels: readonly Label[];
  value: readonly string[];
  onChange: (ids: readonly string[]) => void;
  /** For a header that shows its buttons only on hover. Pass a stable function. */
  onOpenChange?: (open: boolean) => void;
  children: (button: { ref: RefObject<HTMLButtonElement>; open: boolean; toggle: () => void }) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { manage } = useLabelActions();
  // The last × or "Clear filter" takes its own row away.
  useFocusWhenLost(value.length === 0, ref);
  useEffect(() => {
    if (!open || !onOpenChange) return;
    onOpenChange(true);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);
  return (
    <>
      {children({ ref, open, toggle: () => setOpen((o) => !o) })}
      {open ? (
        <LabelPicker
          anchor={ref}
          labels={labels}
          stateOf={(id) => value.includes(id)}
          onToggle={(id, on) => onChange(on ? [...value, id] : value.filter((x) => x !== id))}
          onManage={manage}
          onClose={(restore) => {
            setOpen(false);
            if (restore) ref.current?.focus();
          }}
          title={t('Filter by label')}
        />
      ) : null}
    </>
  );
}

/** What the filter is set to, always in sight while it hides something. */
export function LabelFilterRow({
  byId,
  value,
  onChange,
  className = '',
}: {
  byId: ReadonlyMap<string, Label>;
  value: readonly string[];
  onChange: (ids: readonly string[]) => void;
  className?: string;
}) {
  const shown = value.flatMap((id) => byId.get(id) ?? []);
  const clear = useRef<HTMLButtonElement>(null);
  useFocusWhenLost(shown.length, clear);
  if (shown.length === 0) return null;
  return (
    <div className={`label-filter-row${className ? ` ${className}` : ''}`} role="group" aria-label={t('Label filter')}>
      <span className="label-filter-row__lead">{t('Only:')}</span>
      {shown.map((l) => (
        <EditableLabelChip
          key={l.id}
          label={l}
          onRemove={(id) => onChange(value.filter((x) => x !== id))}
          removeLabel={t('Remove {name} from the filter', { name: l.name })}
        />
      ))}
      <button ref={clear} type="button" className="label-filter-row__clear" onClick={() => onChange([])}>
        {t('Clear filter')}
      </button>
    </div>
  );
}
