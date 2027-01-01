import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Label } from '../../model';
import { useFocusWhenLost } from './useFocusWhenLost';
import { t, tc } from '../../lib/i18n';
import { EditableLabelChip } from './LabelChip';
import {
  dropLabel,
  excludeLabel,
  includeLabel,
  labelFilterOn,
  NO_LABEL_FILTER,
  withMatch,
  type LabelFilterValue,
} from './labelFilterModel';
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
  value: LabelFilterValue;
  onChange: (value: LabelFilterValue) => void;
  /** For a header that shows its buttons only on hover. Pass a stable function. */
  onOpenChange?: (open: boolean) => void;
  children: (button: { ref: RefObject<HTMLButtonElement>; open: boolean; toggle: () => void }) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { manage } = useLabelActions();
  // The last × or "Clear filter" takes its own row away.
  useFocusWhenLost(!labelFilterOn(value), ref);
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
          stateOf={(id) => value.include.includes(id)}
          onToggle={(id, on) => onChange(includeLabel(value, id, on))}
          filter={{
            excluded: (id) => value.exclude.includes(id),
            onExclude: (id, on) => onChange(excludeLabel(value, id, on)),
            match: value.include.length > 1 ? { value: value.match, onChange: (m) => onChange(withMatch(value, m)) } : undefined,
          }}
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

/**
 * What the filter is set to, always in sight while it hides something. It reads as a sentence: "Only: Ada or Baskı ·
 * Without: Fikir". An excluded label carries an eye mark and a line through it, not only a colour.
 */
export function LabelFilterRow({
  byId,
  value,
  onChange,
  className = '',
}: {
  byId: ReadonlyMap<string, Label>;
  value: LabelFilterValue;
  onChange: (value: LabelFilterValue) => void;
  className?: string;
}) {
  const included = value.include.flatMap((id) => byId.get(id) ?? []);
  const excluded = value.exclude.flatMap((id) => byId.get(id) ?? []);
  const clear = useRef<HTMLButtonElement>(null);
  useFocusWhenLost(included.length + excluded.length, clear);
  if (included.length + excluded.length === 0) return null;
  const join = value.match === 'any' ? tc('label filter', 'or') : tc('label filter', 'and');
  const chip = (l: Label, off: boolean) => (
    <EditableLabelChip
      key={l.id}
      label={l}
      excluded={off}
      onRemove={(id) => onChange(dropLabel(value, id))}
      removeLabel={t('Remove {name} from the filter', { name: l.name })}
    />
  );
  return (
    <div className={`label-filter-row${className ? ` ${className}` : ''}`} role="group" aria-label={t('Label filter')}>
      {/* Each part keeps its lead word with its chips when the row wraps. */}
      {included.length > 0 ? (
        <span className="label-filter-row__part">
          <span className="label-filter-row__lead">{t('Only:')}</span>
          {included.map((l, i) => (
            <Fragment key={l.id}>
              {i > 0 ? <span className="label-filter-row__join">{join}</span> : null}
              {chip(l, false)}
            </Fragment>
          ))}
        </span>
      ) : null}
      {excluded.length > 0 ? (
        <span className="label-filter-row__part">
          <span className={`label-filter-row__lead${included.length > 0 ? ' label-filter-row__lead--then' : ''}`}>{t('Without:')}</span>
          {excluded.map((l) => chip(l, true))}
        </span>
      ) : null}
      <button ref={clear} type="button" className="label-filter-row__clear" onClick={() => onChange(NO_LABEL_FILTER)}>
        {t('Clear filter')}
      </button>
    </div>
  );
}
