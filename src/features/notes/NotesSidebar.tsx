import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { FormEvent, memo, useCallback, useMemo, useState } from 'react';
import {
  IcArrowUpDown,
  IcChevronLeft,
  IcPlus,
  IcMoreHorizontal,
  IcTag,
} from '../../components/icons';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import type { Label, Note, NoteGroup } from '../../model';
import { LabelFilterButton, LabelFilterRow } from '../labels/LabelFilter';
import { labelFilterOn, NO_LABEL_FILTER, type LabelFilterValue } from '../labels/labelFilterModel';
import type { DropPlacement } from '../../lib/listReorder';
import type { RichTextBodyFields } from '../../lib/richTextBody';
import { NotesHeaderMenu, type NotesHeaderMenuItem } from './NotesHeaderMenu';
import { NotesIconButton } from './NotesIconButton';
import { NotesGroupTree } from './NotesGroupTree';
import { NotesListRow } from './NotesListRow';
import { NotesSidebarDrag } from './NotesSidebarDrag';
import { noteDragId } from './sidebarDragRules';
import { useLocalDay } from './useLocalDay';
import type { NoteDrop } from './useNotesSidebarDnD';
import { describeGroupDeletion, type GroupForest } from './noteGroupForest';
import { SORT_OPTIONS, type NoteSortMode } from './notePreferences';
import { t, tc } from '../../lib/i18n';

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
  /** A dragged note was let go in its own list (reorder) or on another one (move). */
  onNoteDrop: (drop: NoteDrop) => void;
  onCollapseSidebar?: () => void;
  /** Every label in the order they are shown, and by id. The filter shows once there is a label. */
  labels?: readonly Label[];
  labelsById?: ReadonlyMap<string, Label>;
  /** What the list is narrowed to by label; `forest` then holds only the notes that pass it. */
  labelFilter?: LabelFilterValue;
  onLabelFilterChange?: (value: LabelFilterValue) => void;
};

const NO_LABELS: readonly Label[] = [];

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
  onNoteDrop,
  onCollapseSidebar,
  labels = NO_LABELS,
  labelsById,
  labelFilter = NO_LABEL_FILTER,
  onLabelFilterChange,
}: NotesSidebarProps) {
  const { confirm } = useConfirm();
  const isManual = sortMode === 'manual';
  const today = useLocalDay();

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
      label: t('Open file'),
      title: t('Open a .md, .txt or .html file as a new note'),
      onSelect: onOpenFile,
    });
  }
  moreItems.push({
    id: 'archived-notes',
    label: t('Archived notes'),
    title: t('Browse and restore archived notes and lists in the Archive'),
    onSelect: onOpenArchive,
  });
  if (hasLock) {
    moreItems.push({
      id: 'recovery',
      label: hasRecovery ? t('Renew recovery') : t('Add recovery'),
      title: hasRecovery
        ? t('Tie recovery to your current account password (for example after a backup from another account)')
        : t('Allow recovery using your account password'),
      separatorBefore: true,
      onSelect: onOpenAddRecovery,
    });
    moreItems.push({
      id: 'remove-passphrase',
      label: t('Remove notes passphrase'),
      title: t('Remove the Notes passphrase from this workspace'),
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
        title: tc('notes list', 'Delete “{name}”?', { name: group.name }),
        description: describeGroupDeletion(groups, allNotes, groupId).message,
        confirmLabel: t('Delete list'),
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
      today,
      labelsById,
    }),
    [selectedId, onNoteClick, onNoteContextMenu, decrypted, isManual, today, labelsById],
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
              label={t('Hide notes list')}
              tooltip={t('Hide notes list')}
              ariaExpanded={true}
            >
              <IcChevronLeft size={18} />
            </NotesIconButton>
          ) : null}
          <h2>{t('Notes')}</h2>
        </div>
        <div className="notes-page__sidebar-secondary">
          {onLabelFilterChange && labels.length > 0 ? (
            <LabelFilterButton labels={labels} value={labelFilter} onChange={onLabelFilterChange} onOpenChange={onMenuOpenChange}>
              {({ ref, open, toggle }) => (
                <NotesIconButton
                  buttonRef={ref}
                  label={t('Filter by label')}
                  pressed={labelFilterOn(labelFilter)}
                  ariaExpanded={open}
                  ariaHasPopup="dialog"
                  onClick={toggle}
                >
                  <IcTag size={16} />
                </NotesIconButton>
              )}
            </LabelFilterButton>
          ) : null}
          <NotesHeaderMenu
            label={t('Sort notes by')}
            tooltip={t('Sort notes by')}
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
            label={t('More actions')}
            tooltip={t('More actions')}
            icon={<IcMoreHorizontal size={16} />}
            items={moreItems}
            onOpenChange={onMenuOpenChange}
          />
        </div>
        <div className="notes-page__sidebar-actions">
          <NotesHeaderMenu
            label={t('New note or list')}
            tooltip={t('New note or list')}
            icon={<IcPlus size={16} />}
            variant="primary"
            circle
            items={[
              { id: 'note', label: t('New note'), onSelect: () => onCreateNote() },
              { id: 'list', label: t('New list'), onSelect: () => setNewListOpen(true) },
            ]}
            onOpenChange={onMenuOpenChange}
          />
        </div>
      </header>

      {newListOpen ? (
        <form className="notes-page__group-form notes-page__group-form--header" onSubmit={submitNewList}>
          <input
            className="input notes-page__group-input"
            placeholder={t('New list name')}
            value={newListName}
            autoFocus
            onChange={(e) => setNewListName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setNewListOpen(false);
                setNewListName('');
              }
            }}
            aria-label={t('New list name')}
          />
          <button type="submit" className="btn btn--primary btn--small" disabled={!newListName.trim()}>
            {t('Create')}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => {
              setNewListOpen(false);
              setNewListName('');
            }}
          >
            {t('Cancel')}
          </button>
        </form>
      ) : null}

      {onLabelFilterChange && labelsById ? (
        <LabelFilterRow byId={labelsById} value={labelFilter} onChange={onLabelFilterChange} className="label-filter-row--notes" />
      ) : null}

      {!hasContent && labelFilterOn(labelFilter) ? (
        <div className="notes-page__empty">
          <p>{noNoteMatches(labelFilter)}</p>
        </div>
      ) : !hasContent ? (
        <div className="notes-page__empty">
          <p>{t('No notes yet.')}</p>
          <button type="button" className="btn btn--primary" onClick={() => onCreateNote()}>
            {t('Create your first note')}
          </button>
        </div>
      ) : (
        <NotesSidebarDrag
          forest={forest}
          groups={groups}
          decrypted={decrypted}
          onReorderGroup={onReorderGroup}
          onNoteDrop={onNoteDrop}
        >
          {({ panelRef, dropTargetGroupId }) => (
            <ul className="notes-page__list" ref={panelRef}>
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
              />

              <SortableContext
                items={forest.ungrouped.map((n) => noteDragId(n.id))}
                strategy={verticalListSortingStrategy}
              >
                {forest.ungrouped.map((n) => (
                  <NotesListRow
                    key={n.id}
                    note={n}
                    bulkSelected={bulkSelectedIds.has(n.id)}
                    bulkSelectionSize={bulkSelectedIds.size}
                    {...rowProps}
                  />
                ))}
              </SortableContext>
            </ul>
          )}
        </NotesSidebarDrag>
      )}
    </aside>
  );
});

/** Why the list is empty under a label filter, right for every way it can be set. */
export function noNoteMatches(f: LabelFilterValue): string {
  if (f.exclude.length > 0) return t('No note matches this label filter.');
  if (f.include.length === 1) return t('No note has this label.');
  return f.match === 'any' ? t('No note has any of these labels.') : t('No note has all these labels.');
}
