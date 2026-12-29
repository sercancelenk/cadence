import {
  DndContext,
  DragOverlay,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core';
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { IcListFolder } from '../../components/icons';
import type { DropPlacement } from '../../lib/listReorder';
import type { RichTextBodyFields } from '../../lib/richTextBody';
import type { NoteGroup } from '../../model';
import { PlanningPointerSensor } from '../planning/planningDragSensors';
import { noteDisplayTitle, noteSidebarPreview } from './noteDisplay';
import type { GroupForest } from './noteGroupForest';
import { listTones, toneOfList } from '../../lib/listTones';
import {
  indexSidebar,
  moveTargetListId,
  parseDragId,
  sidebarCollision,
  sidebarDrop,
  type SidebarDragItem,
} from './sidebarDragRules';
import type { NoteDrop } from './useNotesSidebarDnD';
import { PLACEHOLDER_TITLE } from './notePreferences';
import { t } from '../../lib/i18n';

export type NotesSidebarDragProps = {
  forest: GroupForest;
  groups: NoteGroup[];
  decrypted: ({ noteId: string } & RichTextBodyFields) | null;
  onReorderGroup: (id: string, targetId: string, placement: DropPlacement) => void;
  onNoteDrop: (drop: NoteDrop) => void;
  children: (drag: { panelRef: RefObject<HTMLUListElement>; dropTargetGroupId: string | null }) => ReactNode;
};

const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Dragging lists and notes in the sidebar, with the feel of the Planning board: same sensor, overlay and motion. */
export function NotesSidebarDrag({
  forest,
  groups,
  decrypted,
  onReorderGroup,
  onNoteDrop,
  children,
}: NotesSidebarDragProps) {
  const panelRef = useRef<HTMLUListElement>(null);
  const [dragged, setDragged] = useState<SidebarDragItem | null>(null);
  const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);

  const index = useMemo(() => indexSidebar(forest), [forest]);
  const collisionDetection = useMemo(
    () => sidebarCollision(index, () => panelRef.current?.getBoundingClientRect()),
    [index],
  );
  // Pointer listeners sit on the whole row, so the distance is what keeps a click a click.
  const sensors = useSensors(useSensor(PlanningPointerSensor, { activationConstraint: { distance: 5 } }));

  const listName = (id: string | undefined) =>
    groups.find((g) => g.id === id)?.name ?? t('the notes without a list');
  const nameOf = (item: SidebarDragItem | null) => {
    if (item?.kind === 'list') return listName(item.id);
    const note = item && index.notes.get(item.id);
    if (!note) return t('item');
    const title = noteDisplayTitle(note, decrypted);
    return title === PLACEHOLDER_TITLE ? t('New note') : title;
  };
  type Where = { place: 'in' | 'ungrouped' | DropPlacement; name: string };
  const describe = (active: Active, overId: unknown): Where | null => {
    const drop = sidebarDrop(index, active.id, overId);
    if (!drop) return null;
    if (drop.kind === 'move-note') {
      const list = groups.find((g) => g.id === drop.listId);
      return list ? { place: 'in', name: list.name } : { place: 'ungrouped', name: '' };
    }
    return { place: drop.placement, name: nameOf(parseDragId(overId)) };
  };
  // Whole sentences: Turkish puts the words in another order.
  const wouldGo = (item: string, where: Where): string => {
    if (where.place === 'in') return t('{item} would go in {list}.', { item, list: where.name });
    if (where.place === 'ungrouped') return t('{item} would go in the notes without a list.', { item });
    if (where.place === 'before') return t('{item} would go before {target}.', { item, target: where.name });
    return t('{item} would go after {target}.', { item, target: where.name });
  };
  const dropped = (item: string, where: Where): string => {
    if (where.place === 'in') return t('{item} dropped in {list}.', { item, list: where.name });
    if (where.place === 'ungrouped') return t('{item} dropped in the notes without a list.', { item });
    if (where.place === 'before') return t('{item} dropped before {target}.', { item, target: where.name });
    return t('{item} dropped after {target}.', { item, target: where.name });
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('Picked up {item}.', { item: nameOf(parseDragId(active.id)) }),
    onDragOver: ({ active, over }) => {
      const where = describe(active, over?.id);
      return where ? wouldGo(nameOf(parseDragId(active.id)), where) : undefined;
    },
    onDragEnd: ({ active, over }) => {
      const where = describe(active, over?.id);
      return where ? dropped(nameOf(parseDragId(active.id)), where) : t('Nothing moved.');
    },
    onDragCancel: () => t('Drag cancelled. Nothing moved.'),
  };

  const clear = () => {
    setDragged(null);
    setDropTargetGroupId(null);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    clear();
    const drop = sidebarDrop(index, active.id, over?.id);
    if (!drop) return;
    if (drop.kind === 'reorder-list') onReorderGroup(drop.id, drop.targetId, drop.placement);
    else onNoteDrop(drop);
  };

  const note = dragged?.kind === 'note' ? index.notes.get(dragged.id) : undefined;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={({ active }) => setDragged(parseDragId(active.id))}
      onDragOver={({ active, over }) => setDropTargetGroupId(moveTargetListId(index, active, over?.id))}
      onDragEnd={onDragEnd}
      onDragCancel={clear}
      accessibility={{ announcements }}
    >
      {children({ panelRef, dropTargetGroupId })}
      {/* In <body>: `position: fixed` is measured from the window there, whatever the page's zoom is. */}
      {createPortal(
        <DragOverlay dropAnimation={prefersReducedMotion() ? null : { duration: 160, easing: 'ease-out' }}>
          {dragged ? (
            <div className="notes-drag-overlay" aria-hidden>
              {note ? (
                <>
                  <span className="notes-page__list-title-text notes-drag-overlay__title">{nameOf(dragged)}</span>
                  <span className="notes-page__list-preview">{noteSidebarPreview(note, decrypted) || '—'}</span>
                </>
              ) : (
                <span
                  className="notes-drag-overlay__list"
                  data-tone={toneOfList(groups, listTones(groups), dragged.id)}
                >
                  <span className="notes-list-tile">
                    <IcListFolder size={15} />
                  </span>
                  <span className="notes-page__group-name">{nameOf(dragged)}</span>
                </span>
              )}
            </div>
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}
