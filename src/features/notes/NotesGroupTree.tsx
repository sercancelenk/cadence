import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  IcArchive,
  IcChevronDown,
  IcFolder,
  IcFolderGradient,
  IcGrip,
  IcPlus,
  IcTrash,
} from '../../components/icons';
import type { Note, NoteGroup } from '../../model';
import { dropPlacementFromPointer, type DropPlacement } from '../../lib/listReorder';
import { NotesGroupContextMenu } from './NotesGroupContextMenu';
import { moveTargets, type GroupNode } from './noteGroupForest';

export type NotesGroupTreeProps = {
  nodes: GroupNode[];
  /** Every list (for "Move to…" destinations). */
  allGroups: NoteGroup[];
  isExpanded: (groupId: string) => boolean;
  onToggle: (groupId: string) => void;
  onExpand: (groupId: string) => void;
  /** Row for one note; must render an `<li>`. */
  renderNote: (note: Note) => ReactNode;
  onCreateNote: (groupId: string) => void;
  onCreateSubGroup: (parentId: string, name: string) => void;
  onRename: (groupId: string, name: string) => void;
  onSetArchived: (groupId: string, archived: boolean) => void;
  onMove: (groupId: string, newParentId: string | undefined) => void;
  /** Place a list before/after another list that has the same parent. */
  onReorder: (groupId: string, targetId: string, placement: DropPlacement) => void;
  /** The caller owns the confirmation dialog. */
  onRequestDelete: (groupId: string) => void;
  dropTargetGroupId: string | null;
  onGroupDragOver: (e: React.DragEvent<HTMLLIElement>, groupId: string) => void;
  onGroupDrop: (e: React.DragEvent<HTMLLIElement>, groupId: string) => void;
};

/** Marks a list drag, so a dragged note or text is never taken for one. */
export const NOTE_LIST_DRAG_TYPE = 'application/x-cadence-note-list';

const ROW_HINT =
  'Double-click or press F2 to rename · drag the grip or press Alt+↑ / Alt+↓ to reorder · right-click for more';

type SiblingPosition = { siblings: GroupNode[]; index: number };

function indexPositions(
  siblings: GroupNode[],
  into = new Map<string, SiblingPosition>(),
): Map<string, SiblingPosition> {
  siblings.forEach((node, index) => {
    into.set(node.group.id, { siblings, index });
    indexPositions(node.children, into);
  });
  return into;
}

function indexNodes(nodes: GroupNode[], into = new Map<string, GroupNode>()): Map<string, GroupNode> {
  for (const node of nodes) {
    into.set(node.group.id, node);
    indexNodes(node.children, into);
  }
  return into;
}

/** Recursive list tree for the notes sidebar: inline create / rename, context menu, archive. */
export function NotesGroupTree(props: NotesGroupTreeProps) {
  const {
    nodes,
    allGroups,
    isExpanded,
    onToggle,
    onExpand,
    renderNote,
    onCreateNote,
    onCreateSubGroup,
    onRename,
    onSetArchived,
    onMove,
    onReorder,
    onRequestDelete,
    dropTargetGroupId,
    onGroupDragOver,
    onGroupDrop,
  } = props;

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [creatingUnder, setCreatingUnder] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);

  const byId = useMemo(() => indexNodes(nodes), [nodes]);

  const positions = useMemo(() => indexPositions(nodes), [nodes]);

  // The ref is readable by the first dragover, before React commits the state.
  const draggedListRef = useRef<string | null>(null);
  const [draggedListId, setDraggedListId] = useState<string | null>(null);
  const [listDrop, setListDrop] = useState<{ id: string; placement: DropPlacement } | null>(null);
  const clearListDrag = () => {
    draggedListRef.current = null;
    setDraggedListId(null);
    setListDrop(null);
  };

  const isListDrag = (e: React.DragEvent) =>
    draggedListRef.current !== null && Array.from(e.dataTransfer.types).includes(NOTE_LIST_DRAG_TYPE);

  /** Where a dragged list would land on this one; null = not a place for it. */
  const listDropPlacement = (e: React.DragEvent<HTMLLIElement>, overId: string): DropPlacement | null => {
    const dragged = draggedListRef.current;
    if (!dragged || dragged === overId) return null;
    const from = positions.get(dragged);
    const over = positions.get(overId);
    if (!from || !over || from.siblings !== over.siblings) return null;
    const head = e.currentTarget.firstElementChild;
    if (head?.contains(e.target as Node)) {
      // On an open list too: "after" means after everything in it, so its line is at the far end.
      return dropPlacementFromPointer(e.clientY, head.getBoundingClientRect());
    }
    // Over the open list's contents: past it in the direction of the drag, so a
    // long open list does not have to be crossed to its far edge.
    return from.index < over.index ? 'after' : 'before';
  };

  // Moving a row in the DOM drops focus; give it back after a keyboard move.
  const refocusRef = useRef<HTMLElement | null>(null);
  const [announcement, setAnnouncement] = useState('');
  useLayoutEffect(() => {
    const el = refocusRef.current;
    refocusRef.current = null;
    // Only when focus really was dropped: never pull it out of, say, the editor.
    if (el?.isConnected && document.activeElement === document.body) el.focus();
  }, [nodes]);

  const moveByOne = (id: string, step: -1 | 1): boolean => {
    const at = positions.get(id);
    const neighbour = at?.siblings[at.index + step];
    if (!at || !neighbour) return false;
    onReorder(id, neighbour.group.id, step < 0 ? 'before' : 'after');
    setAnnouncement(
      `${at.siblings[at.index]!.group.name} moved to position ${at.index + step + 1} of ${at.siblings.length}`,
    );
    return true;
  };

  const startRename = (g: NoteGroup) => {
    setRenamingId(g.id);
    setRenameValue(g.name);
  };
  const commitRename = () => {
    const name = renameValue.trim();
    if (!renamingId || !name) return;
    onRename(renamingId, name);
    setRenamingId(null);
    setRenameValue('');
  };
  const startCreate = (parentId: string) => {
    onExpand(parentId);
    setCreatingUnder(parentId);
    setNewName('');
  };
  const commitCreate = () => {
    const name = newName.trim();
    if (!creatingUnder || !name) return;
    onCreateSubGroup(creatingUnder, name);
    onExpand(creatingUnder);
    setCreatingUnder(null);
    setNewName('');
  };

  const renderBranch = (node: GroupNode): ReactNode => {
    const g = node.group;
    const expanded = isExpanded(g.id);
    const empty = node.notes.length === 0 && node.children.length === 0;
    return (
      <li
        key={g.id}
        className={[
          'notes-page__group-holder',
          expanded ? 'notes-page__group-holder--open' : '',
          dropTargetGroupId === g.id ? 'notes-page__group-holder--drop-target' : '',
          draggedListId === g.id ? 'notes-page__group-holder--dragging' : '',
          listDrop?.id === g.id ? `notes-page__group-holder--drop-${listDrop.placement}` : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onDragOver={(e) => {
          if (isListDrag(e)) {
            const placement = listDropPlacement(e, g.id);
            // Not a sibling: let it bubble to the enclosing list, which may be one.
            if (!placement) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            setListDrop((prev) =>
              prev?.id === g.id && prev.placement === placement ? prev : { id: g.id, placement },
            );
            return;
          }
          e.stopPropagation();
          onGroupDragOver(e, g.id);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setListDrop((prev) => (prev?.id === g.id ? null : prev));
        }}
        onDrop={(e) => {
          if (isListDrag(e)) {
            const placement = listDropPlacement(e, g.id);
            if (!placement) return;
            e.preventDefault();
            e.stopPropagation();
            onReorder(draggedListRef.current!, g.id, placement);
            clearListDrag();
            return;
          }
          e.stopPropagation();
          onGroupDrop(e, g.id);
        }}
      >
        {renamingId === g.id ? (
          <form
            className="notes-page__group-rename"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              commitRename();
            }}
          >
            <input
              className="input notes-page__group-input"
              value={renameValue}
              autoFocus
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                } else if (e.key === 'Escape') {
                  setRenamingId(null);
                  setRenameValue('');
                }
              }}
              aria-label="Rename list"
            />
            <button type="submit" className="btn btn--primary btn--small" disabled={!renameValue.trim()}>
              Save
            </button>
          </form>
        ) : (
          <div
            className="notes-page__group-head"
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, id: g.id });
            }}
          >
            {/* The grip is the only drag source, as on note rows (see NotesListRow). */}
            <span
              className="notes-page__group-grip"
              draggable
              aria-hidden
              title="Drag to reorder lists"
              // It covers the left edge of the row's button: a plain click there still opens the list.
              onClick={() => onToggle(g.id)}
              onDragStart={(e) => {
                e.stopPropagation();
                e.dataTransfer.effectAllowed = 'move';
                // No text/plain: dropping a list on an editor must not type its id.
                e.dataTransfer.setData(NOTE_LIST_DRAG_TYPE, g.id);
                const head = e.currentTarget.parentElement;
                if (head) e.dataTransfer.setDragImage(head, 12, 18);
                draggedListRef.current = g.id;
                setDraggedListId(g.id);
              }}
              onDragEnd={clearListDrag}
            >
              <IcGrip size={12} />
            </span>
            <button
              type="button"
              className="notes-page__group-toggle"
              onClick={() => onToggle(g.id)}
              onDoubleClick={() => startRename(g)}
              onKeyDown={(e) => {
                if (e.key === 'F2') {
                  e.preventDefault();
                  startRename(g);
                  return;
                }
                if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                const toggle = e.currentTarget;
                if (moveByOne(g.id, e.key === 'ArrowUp' ? -1 : 1)) {
                  refocusRef.current = toggle;
                }
              }}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              aria-expanded={expanded}
              title={ROW_HINT}
            >
              <span className={`notes-page__group-chev${expanded ? ' notes-page__group-chev--open' : ''}`}>
                <IcChevronDown size={14} />
              </span>
              <IcFolderGradient size={16} className="notes-page__group-folder" />
              <span
                className="notes-page__group-name"
                title={`${g.name} · ${ROW_HINT}`}
              >
                {g.name}
              </span>
              <span className="notes-page__group-count">{node.noteCount}</span>
            </button>
            <button
              type="button"
              className="notes-page__group-btn notes-page__group-add-note icon-btn"
              title={`Add note to ${g.name}`}
              aria-label={`Add note to ${g.name}`}
              onClick={() => onCreateNote(g.id)}
            >
              <IcPlus size={14} />
            </button>
            <div className="notes-page__group-tools">
              {node.canAddSubList ? (
                <button
                  type="button"
                  className="notes-page__group-btn notes-page__group-action icon-btn"
                  title={`Add sub-list to ${g.name}`}
                  aria-label={`Add sub-list to ${g.name}`}
                  onClick={() => startCreate(g.id)}
                >
                  <IcFolder size={14} />
                </button>
              ) : null}
              <button
                type="button"
                className="notes-page__group-btn notes-page__group-action icon-btn"
                title={`Archive ${g.name} with everything in it`}
                aria-label={`Archive ${g.name}`}
                onClick={() => onSetArchived(g.id, true)}
              >
                <IcArchive size={14} />
              </button>
              <button
                type="button"
                className="notes-page__group-btn notes-page__group-delete icon-btn"
                title={`Delete ${g.name}`}
                aria-label={`Delete ${g.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestDelete(g.id);
                }}
              >
                <IcTrash size={14} />
              </button>
            </div>
          </div>
        )}
        {expanded ? (
          <ul className="notes-page__group-children" aria-label={`Notes in ${g.name}`}>
            {creatingUnder === g.id ? (
              <li className="notes-page__group-create">
                <input
                  className="input notes-page__group-input"
                  placeholder="New sub-list name"
                  value={newName}
                  autoFocus
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitCreate();
                    } else if (e.key === 'Escape') {
                      setCreatingUnder(null);
                      setNewName('');
                    }
                  }}
                  aria-label="New sub-list name"
                />
              </li>
            ) : null}
            {node.children.map(renderBranch)}
            {node.notes.map(renderNote)}
            {empty && creatingUnder !== g.id ? (
              <li className="notes-page__group-empty muted small">Drop notes here or use + to add</li>
            ) : null}
          </ul>
        ) : null}
      </li>
    );
  };

  const menuNode = menu ? byId.get(menu.id) : undefined;
  const menuAt = menu ? positions.get(menu.id) : undefined;

  return (
    <>
      {nodes.map(renderBranch)}
      {/* The tree renders inside a <ul>, which may only hold list items. */}
      {createPortal(
        <p className="sr-only" role="status">
          {announcement}
        </p>,
        document.body,
      )}
      {menu && menuNode ? (
        <NotesGroupContextMenu
          x={menu.x}
          y={menu.y}
          node={menuNode}
          moveTargets={moveTargets(allGroups, menu.id)}
          onClose={() => setMenu(null)}
          onNewNote={() => onCreateNote(menu.id)}
          onNewSubList={() => startCreate(menu.id)}
          onRename={() => startRename(menuNode.group)}
          onSetArchived={(archived) => onSetArchived(menu.id, archived)}
          onMove={(parentId) => onMove(menu.id, parentId)}
          onMoveUp={menuAt && menuAt.index > 0 ? () => moveByOne(menu.id, -1) : undefined}
          onMoveDown={
            menuAt && menuAt.index < menuAt.siblings.length - 1 ? () => moveByOne(menu.id, 1) : undefined
          }
          onDelete={() => onRequestDelete(menu.id)}
        />
      ) : null}
    </>
  );
}
