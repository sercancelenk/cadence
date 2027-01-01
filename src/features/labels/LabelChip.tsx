import { IcEyeOff, IcX } from '../../components/icons';
import { labelTone, type Label } from '../../model';
import { t } from '../../lib/i18n';

export function LabelDot({ color }: { color: string }) {
  return <span className="label-dot" data-label-tone={labelTone(color)} aria-hidden />;
}

function DotAndName({ label }: { label: Label }) {
  return (
    <>
      <LabelDot color={label.color} />
      <span className="label-chip__name">{label.name}</span>
    </>
  );
}

/** So short that cutting it would leave a letter: beside a long name, the long one gives way. */
const SHORT_NAME = 9;

/** A label as a row shows it. With `onOpen` it leads to everything that has it. */
export function LabelChip({ label, onOpen }: { label: Label; onOpen?: (id: string) => void }) {
  const tone = labelTone(label.color);
  if (!onOpen) {
    return (
      <span className={`label-chip${label.name.length <= SHORT_NAME ? ' label-chip--short' : ''}`} data-label-tone={tone} title={label.name}>
        <DotAndName label={label} />
      </span>
    );
  }
  return (
    <button
      type="button"
      className="label-chip"
      data-label-tone={tone}
      title={t('Everything labelled “{name}”', { name: label.name })}
      aria-label={t('Everything labelled “{name}”', { name: label.name })}
      onClick={() => onOpen(label.id)}
    >
      <DotAndName label={label} />
    </button>
  );
}

/** Labels on a row that is itself a button or link: words only, the first two and how many more. */
export function RowLabels({ labels, className }: { labels: readonly Label[]; className: string }) {
  const most = 2;
  if (labels.length === 0) return null;
  const rest = labels.slice(most);
  return (
    <span className={className}>
      {labels.slice(0, most).map((l) => (
        <LabelChip key={l.id} label={l} />
      ))}
      {rest.length ? (
        <span className="row-labels__more" title={rest.map((l) => l.name).join(', ')}>
          +{rest.length}
        </span>
      ) : null}
    </span>
  );
}

/** A label with its own ×: on the open note, and in a filter. `excluded`: a filter hides what has it (eye mark, struck through). */
export function EditableLabelChip({
  label,
  onOpen,
  onRemove,
  removeLabel,
  excluded = false,
}: {
  label: Label;
  onOpen?: (id: string) => void;
  onRemove: (id: string) => void;
  removeLabel: string;
  excluded?: boolean;
}) {
  return (
    <span className={`label-chip label-chip--editable${excluded ? ' label-chip--excluded' : ''}`} data-label-tone={labelTone(label.color)}>
      {excluded ? <IcEyeOff size={11} className="label-chip__off" /> : null}
      {onOpen ? (
        <button
          type="button"
          className="label-chip__open"
          title={t('Everything labelled “{name}”', { name: label.name })}
          aria-label={t('Everything labelled “{name}”', { name: label.name })}
          onClick={() => onOpen(label.id)}
        >
          <DotAndName label={label} />
        </button>
      ) : (
        <span className="label-chip__open label-chip__open--still" title={label.name}>
          <DotAndName label={label} />
        </span>
      )}
      <button type="button" className="label-chip__remove" title={removeLabel} aria-label={removeLabel} onClick={() => onRemove(label.id)}>
        <IcX size={11} />
      </button>
    </span>
  );
}
