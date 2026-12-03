import { useRef } from 'react';
import { IcTrash } from '../../components/icons';
import { Button } from '../../components/ui/Button';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import type { Item } from '../../core/model';
import { countPersonRecords, describeRecordCounts } from '../../lib/archive/personRecordCounts';

/**
 * Removing a person deletes every record of theirs, archived ones included (the
 * People screens hide those), so a person with any record is confirmed first.
 */
export function RemovePersonButton({
  person,
  items,
  onRemove,
}: {
  person: { id: string; name: string };
  items: readonly Item[];
  onRemove: (personId: string) => void;
}) {
  const { confirm } = useConfirm();
  // A double-click must not queue a second dialog for the same person.
  const asking = useRef(false);
  const onClick = async () => {
    const counts = countPersonRecords(items, new Set([person.id]));
    if (counts.total > 0) {
      if (asking.current) return;
      asking.current = true;
      const accepted = await confirm({
        title: `Remove ${person.name}?`,
        description: `This permanently deletes ${describeRecordCounts(counts)}.`,
        confirmLabel: 'Remove',
        danger: true,
      });
      asking.current = false;
      if (!accepted) return;
    }
    onRemove(person.id);
  };
  return (
    <Button type="button" variant="danger" size="sm" icon={<IcTrash size={16} />} onClick={() => void onClick()}>
      Remove
    </Button>
  );
}
