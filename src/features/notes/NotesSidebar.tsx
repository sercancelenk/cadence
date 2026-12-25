import { FormEvent, memo, useCallback, useMemo, useState } from 'react';
import {
  IcArrowUpDown,
  IcChevronLeft,
  IcPlus,
  IcMoreHorizontal,
} from '../../components/icons';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import type { Note, NoteGroup } from '../../model';
import type { DropPlacement } from '../../lib/listReorder';
import type { RichTextBodyFields } from '../../lib/richTextBody';
import { NotesHeaderMenu, type NotesHeaderMenuItem } from './NotesHeaderMenu';
import { NotesIconButton } from './NotesIconButton';
import { NotesGroupTree } from './NotesGroupTree';
import { NotesListRow } from './NotesListRow';
import { describeGroupDeletion, type GroupForest } from './noteGroupForest';
import { SORT_OPTIONS, type NoteSortMode } from './notePreferences';

export type NotesSidebarProps = {
  groups: NoteGroup[];
  /** Active lists and notes, built once by the page. */
  forest: GroupForest;
  /** Every note, for the delete-list confirmation counts. */
  allNotes: Note[];
  sortMode: NoteSortMode;
  onSortModeChange: (mode: NoteSortMode) => void;
  selectedId: string | null;
  bulkSelectedIds: ReadonlySet<string>;
  onNoteClick: (id: string, event: React.MouseEvent) => void;
  onNoteContextMenu: (id: string, event: React.MouseEvent) => void;
  onCreateNote: (groupId?: string) => void;
  /** Omit to hide "Open file" (no desktop bridge). */
  onOpenFile?: () => void;
  /** Opens the Archive page on its Notes category. */
  onOpenArchive: () => void;
  onCreateGroup: (name: string, parentId?: string) => void;
  onRenameGroup: (id: string, name: string) => void;
  onRemoveGroup: (id: string) => void;
  onSetGroupArchived: (id: string, archived: boolean) => void;
  onMoveGroup: (id: string, newParentId: string | undefined) => void;
  onReorderGroup: (id: string, targetId: string, placement: DropPlacement) => void;
  isGroupExpanded: (groupId: string) => boolean;
  onToggleGroup: (groupId: string) => void;
  onExpandGroup: (groupId: string) => void;
  hasLock: boolean;
  hasRecovery: boolean;
  onOpenAddRecovery: () => void;
  onOpenDisableLocking: () => void;
  decrypted: ({ noteId: string } & RichTextBodyFields) | null;
  draggingId: string | null;
  dropTargetId: string | null;
  dropPlacement?: 'before' | 'after';
  dropTargetGroupId: string | null;
  onNoteDragStart: (e: React.DragEvent<HTMLElement>, noteId: string) => void;
  onNoteDragOver: (e: React.DragEvent<HTMLElement>, noteId: string) => void;
  onNoteDragEnter?: (e: React.DragEvent<HTMLElement>, noteId: string) => void;
  onNoteDrop: (e: React.DragEvent<HTMLElement>, noteId: string) => void;
  onGroupDragOver: (e: React.DragEvent<HTMLLIElement>, groupId: string) => void;
  onGroupDrop: (e: React.DragEvent<HTMLLIElement>, groupId: string) => void;
  onDragEnd: () => void;
  onCollapseSidebar?: () => void;
};

/**
 * `memo` so page state that the list does not read — editor buffers, version
 * history, dialogs — stops re-grouping and re-rendering every row.
 */
export const NotesSidebar = memo(function NotesSidebar({
  groups,
  forest,
  allNotes,
  sortMode,
  onSortModeChange,
  selectedId,
  bulkSelectedIds,
  onNoteClick,
  onNoteContextMenu,
  onCreateNote,
  onOpenFile,
  onOpenArchive,
  onCreateGroup,
  onRenameGroup,
  onRemoveGroup,
  onSetGroupArchived,
  onMoveGroup,
  onReorderGroup,
  isGroupExpanded,
  onToggleGroup,
  onExpandGroup,
  hasLock,
  hasRecovery,
  onOpenAddRecovery,
  onOpenDisableLocking,
  decrypted,
  draggingId,
  dropTargetId,
  dropPlacement = 'before',
  dropTargetGroupId,
  onNoteDragStart,
  onNoteDragOver,
  onNoteDragEnter,
  onNoteDrop,
  onGroupDragOver,
  onGroupDrop,
  onDragEnd,
  onCollapseSidebar,
}: NotesSidebarProps) {
  const { confirm } = useConfirm();
  const isManual = sortMode === 'manual';

  const [newListOpen, setNewListOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [menuOpenCount, setMenuOpenCount] = useState(0);
  const onMenuOpenChange = useCallback((open: boolean) => {
    setMenuOpenCount((c) => Math.max(0, c + (open ? 1 : -1)));
  }, []);

  const submitNewList = (e: FormEvent) => {
    e.preventDefault();
    const name = newListName.trim();
    if (!name) return;
    onCreateGroup(name);
    setNewListName('');
    setNewListOpen(false);
  };

  const moreItems: NotesHeaderMenuItem[] = [];
  if (onOpenFile) {
    moreItems.push({
      id: 'open-file',
      label: 'Open file',
      title: 'Open a .md, .txt or .html file as a new note',
      onSelect: onOpenFile,
    });
  }
  moreItems.push({
    id: 'archived-notes',
    label: 'Archived notes',
    title: 'Browse and restore archived notes and lists in the Archive',
    onSelect: onOpenArchive,
  });
  if (hasLock) {
    moreItems.push({
      id: 'recovery',
      label: hasRecovery ? 'Renew recovery' : 'Add recovery',
      title: hasRecovery
        ? 'Tie recovery to your current account password (for example after a backup from another account)'
        : 'Allow recovery using your account password',
      separatorBefore: true,
      onSelect: onOpenAddRecovery,
    });
    moreItems.push({
      id: 'remove-passphrase',
      label: 'Remove notes passphrase',
      title: 'Remove the Notes passphrase from this workspace',
      danger: true,
      onSelect: onOpenDisableLocking,
    });
  }

  const hasContent = forest.roots.length > 0 || forest.ungrouped.length > 0;

  const requestDeleteGroup = useCallback(
    async (groupId: string) => {
      const group = groups.find((x) => x.id === groupId);
      if (!group) return;
      const accepted = await confirm({
        title: `Delete “${group.name}”?`,
        description: describeGroupDeletion(groups, allNotes, groupId).message,
        confirmLabel: 'Delete list',
        danger: true,
      });
      if (accepted) onRemoveGroup(groupId);
    },
    [confirm, groups, allNotes, onRemoveGroup],
  );

  const rowProps = useMemo(
    () => ({
      selectedId,
      onNoteClick,
      onNoteContextMenu,
      decrypted,
      isManual,
      dropPlacement,
      onDragStart: onNoteDragStart,
      onDragOver: onNoteDragOver,
      onDragEnter: onNoteDragEnter,
      onDrop: onNoteDrop,
      onDragEnd,
    }),
    [
      selectedId,
      onNoteClick,
      onNoteContextMenu,
      decrypted,
      isManual,
      dropPlacement,
      onNoteDragStart,
      onNoteDragOver,
      onNoteDragEnter,
      onNoteDrop,
      onDragEnd,
    ],
  );

  return (
    <aside className="notes-page__sidebar">
      <header
        className={`notes-page__sidebar-header${menuOpenCount > 0 ? ' notes-page__sidebar-header--menu-open' : ''}`}
      >
        <div className="notes-page__sidebar-header-start">
          {onCollapseSidebar ? (
            <NotesIconButton
              onClick={onCollapseSidebar}
              label="Hide notes list"
              tooltip="Hide notes list"
              ariaExpanded={true}
            >
              <IcChevronLeft size={18} />
            </NotesIconButton>
          ) : null}
          <h2>Notes</h2>
        </div>
        <div className="notes-page__sidebar-secondary">
          <NotesHeaderMenu
            label="Sort notes by"
            tooltip="Sort notes by"
            icon={<IcArrowUpDown size={16} />}
            radio
            items={SORT_OPTIONS.map((o) => ({
              id: o.value,
              label: o.label,
              checked: o.value === sortMode,
              onSelect: () => onSortModeChange(o.value),
            }))}
            onOpenChange={onMenuOpenChange}
          />
          <NotesHeaderMenu
            label="More actions"
            tooltip="More actions"
            icon={<IcMoreHorizontal size={16} />}
            items={moreItems}
            onOpenChange={onMenuOpenChange}
          />
        </div>
        <div className="notes-page__sidebar-actions">
          <NotesHeaderMenu
            label="New note or list"
            tooltip="New note or list"
            icon={<IcPlus size={16} />}
            variant="primary"
            circle
            items={[
              { id: 'note', label: 'New note', onSelect: () => onCreateNote() },
              { id: 'list', label: 'New list', onSelect: () => setNewListOpen(true) },
            ]}
            onOpenChange={onMenuOpenChange}
          />
        </div>
      </header>

      {newListOpen ? (
        <form className="notes-page__group-form notes-page__group-form--header" onSubmit={submitNewList}>
          <input
            className="input notes-page__group-input"
            placeholder="New list name"
            value={newListName}
            autoFocus
            onChange={(e) => setNewListName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setNewListOpen(false);
                setNewListName('');
              }
            }}
            aria-label="New list name"
          />
          <button type="submit" className="btn btn--primary btn--small" disabled={!newListName.trim()}>
            Create
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => {
              setNewListOpen(false);
              setNewListName('');
            }}
          >
            Cancel
          </button>
        </form>
      ) : null}

      {!hasContent ? (
        <div className="notes-page__empty">
          <p>No notes yet.</p>
          <button type="button" className="btn btn--primary" onClick={() => onCreateNote()}>
            Create your first note
          </button>
        </div>
      ) : (
        <ul className="notes-page__list">
          <NotesGroupTree
            nodes={forest.roots}
            allGroups={groups}
            isExpanded={isGroupExpanded}
            onToggle={onToggleGroup}
            onExpand={onExpandGroup}
            renderNote={(n) => (
              <NotesListRow
                key={n.id}
                note={n}
                nested
                bulkSelected={bulkSelectedIds.has(n.id)}
                bulkSelectionSize={bulkSelectedIds.size}
                isDragging={draggingId === n.id}
                isDropTarget={dropTargetId === n.id}
                {...rowProps}
              />
            )}
            onCreateNote={onCreateNote}
            onCreateSubGroup={(parentId, name) => onCreateGroup(name, parentId)}
            onRename={onRenameGroup}
            onSetArchived={onSetGroupArchived}
            onMove={onMoveGroup}
            onReorder={onReorderGroup}
            onRequestDelete={(id) => void requestDeleteGroup(id)}
            dropTargetGroupId={dropTargetGroupId}
            onGroupDragOver={onGroupDragOver}
            onGroupDrop={onGroupDrop}
          />

          {forest.ungrouped.map((n) => (
            <NotesListRow
              key={n.id}
              note={n}
              bulkSelected={bulkSelectedIds.has(n.id)}
              bulkSelectionSize={bulkSelectedIds.size}
              isDragging={draggingId === n.id}
              isDropTarget={dropTargetId === n.id}
              {...rowProps}
            />
          ))}
        </ul>
      )}
    </aside>
  );
});
