import { useRef, useState } from 'react';
import { useAppDataSelector } from '../../AppDataContext';
import { IcTag } from '../../components/icons';
import type { LabelTargets } from '../../core/actions/labels';
import { labelsOf, type Label, type Note, type TodoItem } from '../../model';
import { t } from '../../lib/i18n';
import { EditableLabelChip } from './LabelChip';
import { LabelPicker, type LabelPickerProps } from './LabelPicker';
import { useFocusWhenLost } from './useFocusWhenLost';
import { useLabelActions, useLabels } from './useLabels';

const NONE: readonly string[] = [];

function pickRecords(d: { notes: Note[]; todoItems: TodoItem[] }, targets: LabelTargets): (Note | TodoItem)[] {
  const notes = targets.noteIds?.flatMap((id) => d.notes.find((n) => n.id === id) ?? []) ?? [];
  const todos = targets.todoIds?.flatMap((id) => d.todoItems.find((x) => x.id === id) ?? []) ?? [];
  return [...notes, ...todos];
}

/** The picker for one or more notes or tasks. It reads them itself, so a tick shows what is really stored. */
export function RecordLabelPicker({ targets, anchor, onClose }: { targets: LabelTargets; anchor: LabelPickerProps['anchor']; onClose: (restoreFocus: boolean) => void }) {
  const { labels } = useLabels();
  const actions = useLabelActions();
  const records = useAppDataSelector(
    (d) => pickRecords(d, targets),
    (a, b) => a.length === b.length && a.every((r, i) => r === b[i]),
  );
  const has = (id: string) => {
    const n = records.filter((r) => r.labelIds?.includes(id)).length;
    return n === 0 ? false : n === records.length ? true : 'mixed';
  };
  return (
    <LabelPicker
      anchor={anchor}
      labels={labels}
      stateOf={has}
      onToggle={(id, on) => actions.change(targets, on ? { add: [id] } : { remove: [id] })}
      onCreate={(name) => !!actions.create(name, targets)}
      onManage={() => {
        onClose(false);
        actions.manage();
      }}
      onClose={onClose}
      title={records.length > 1 ? t('Labels of {n} notes', { n: records.length }) : t('Labels')}
    />
  );
}

/** The labels of the open note, each with ×, and the button that adds one. */
export function NoteLabels({ noteId, labelIds = NONE, byId }: { noteId: string; labelIds?: readonly string[]; byId: ReadonlyMap<string, Label> }) {
  const actions = useLabelActions();
  const [picking, setPicking] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const targets = { noteIds: [noteId] };
  useFocusWhenLost(labelIds.length, add);
  return (
    <div className="note-labels" role="group" aria-label={t('Labels')}>
      {labelsOf({ labelIds }, byId).map((l) => (
        <EditableLabelChip
          key={l.id}
          label={l}
          onOpen={actions.open}
          onRemove={(id) => actions.change(targets, { remove: [id] })}
          removeLabel={t('Remove label {name}', { name: l.name })}
        />
      ))}
      <button ref={add} type="button" className="label-add" aria-haspopup="dialog" aria-expanded={picking} onClick={() => setPicking((o) => !o)}>
        <IcTag size={13} />
        {t('Add label')}
      </button>
      {picking ? (
        <RecordLabelPicker
          key={noteId}
          targets={targets}
          anchor={add}
          onClose={(restore) => {
            setPicking(false);
            if (restore) add.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
