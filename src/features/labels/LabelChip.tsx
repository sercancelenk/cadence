import { IcX } from '../../components/icons';
import { labelTone, type Label } from '../../model';
import { t } from '../../lib/i18n';

export function LabelDot({ color }: { color: string }) {
  return <span className="label-dot" data-label-tone={labelTone(color)} aria-hidden />;
}

/** A label as a row shows it. With `onOpen` it leads to everything that has it. */
export function LabelChip({ label, onOpen }: { label: Label; onOpen?: (id: string) => void }) {
  const body = (
    <>
      <LabelDot color={label.color} />
      <span className="label-chip__name">{label.name}</span>
    </>
  );
  const tone = labelTone(label.color);
  if (!onOpen) {
    return (
      <span className="label-chip" data-label-tone={tone} title={label.name}>
        {body}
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
      {body}
    </button>
  );
}

/** Labels on a note's row: words only (the row itself is the button), the first few and how many more. */
export function NoteRowLabels({ labels, most = 2 }: { labels: readonly Label[]; most?: number }) {
  if (labels.length === 0) return null;
  const rest = labels.slice(most);
  return (
    <span className="note-row-labels">
      {labels.slice(0, most).map((l) => (
        <LabelChip key={l.id} label={l} />
      ))}
      {rest.length ? (
        <span className="note-row-labels__more" title={rest.map((l) => l.name).join(', ')}>
          +{rest.length}
        </span>
      ) : null}
    </span>
  );
}

/** A label with its own ×: on the open note, and in a filter. */
export function EditableLabelChip({
  label,
  onOpen,
  onRemove,
  removeLabel,
}: {
  label: Label;
  onOpen?: (id: string) => void;
  onRemove: (id: string) => void;
  removeLabel: string;
}) {
  const body = (
    <>
      <LabelDot color={label.color} />
      <span className="label-chip__name">{label.name}</span>
    </>
  );
  return (
    <span className="label-chip label-chip--editable" data-label-tone={labelTone(label.color)}>
      {onOpen ? (
        <button
          type="button"
          className="label-chip__open"
          title={t('Everything labelled “{name}”', { name: label.name })}
          aria-label={t('Everything labelled “{name}”', { name: label.name })}
          onClick={() => onOpen(label.id)}
        >
          {body}
        </button>
      ) : (
        <span className="label-chip__open label-chip__open--still" title={label.name}>
          {body}
        </span>
      )}
      <button type="button" className="label-chip__remove" title={removeLabel} aria-label={removeLabel} onClick={() => onRemove(label.id)}>
        <IcX size={11} />
      </button>
    </span>
  );
}
