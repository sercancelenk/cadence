import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  IcArchive,
  IcChevronRight,
  IcFolder,
  IcGrip,
  IcListFolder,
  IcPlus,
  IcTrash,
} from '../../components/icons';
import type { Note, NoteGroup } from '../../model';
import type { DropPlacement } from '../../lib/listReorder';
import { NotesGroupContextMenu } from './NotesGroupContextMenu';
import { moveTargets, type GroupNode } from './noteGroupForest';
import { listTones, type ListTone } from '../../lib/listTones';
import { listDragId, noteDragId } from './sidebarDragRules';
import { useSidebarSortable } from './useSidebarSortable';
import { t } from '../../lib/i18n';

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
  /** The list a dragged note would move to. */
  dropTargetGroupId: string | null;
};

const ROW_HINT = t(
  'Double-click or press F2 to rename · drag or press Alt+↑ / Alt+↓ to reorder · right-click for more',
);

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

type HeadDrag = Pick<ReturnType<typeof useSidebarSortable>, 'handleRef' | 'handleProps'>;

/** One list with everything in it. Only its head starts a drag; the whole of it makes room for others. */
function ListHolder({
  groupId,
  className,
  tone,
  children,
}: {
  groupId: string;
  className: string;
  /** Top-level lists only; everything inside inherits the colour. */
  tone: ListTone | undefined;
  children: (head: HeadDrag) => ReactNode;
}) {
  const { rowRef, handleRef, handleProps, style, isDragging } = useSidebarSortable(listDragId(groupId));
  return (
    <li
      ref={rowRef}
      style={style}
      data-tone={tone}
      className={`${className}${isDragging ? ' notes-page__group-holder--dragging' : ''}`}
    >
      {children({ handleRef, handleProps })}
    </li>
  );
}

function SortableRows({ ids, children }: { ids: string[]; children: ReactNode }) {
  return (
    <SortableContext items={ids} strategy={verticalListSortingStrategy}>
      {children}
    </SortableContext>
  );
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
  } = props;

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [creatingUnder, setCreatingUnder] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);

  const byId = useMemo(() => indexNodes(nodes), [nodes]);

  const tones = useMemo(() => listTones(allGroups), [allGroups]);

  const positions = useMemo(() => indexPositions(nodes), [nodes]);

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
      t('{name} moved to position {position} of {total}', {
        name: at.siblings[at.index]!.group.name,
        position: at.index + step + 1,
        total: at.siblings.length,
      }),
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
      <ListHolder
        key={g.id}
        groupId={g.id}
        tone={tones.get(g.id)}
        className={[
          'notes-page__group-holder',
          expanded ? 'notes-page__group-holder--open' : '',
          dropTargetGroupId === g.id ? 'notes-page__group-holder--drop-target' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {(head) => (
          <>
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
                  aria-label={t('Rename list')}
                />
                <button type="submit" className="btn btn--primary btn--small" disabled={!renameValue.trim()}>
                  {t('Save')}
                </button>
              </form>
            ) : (
              <div
                ref={head.handleRef}
                className="notes-page__group-head"
                {...head.handleProps}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, id: g.id });
                }}
              >
                {/* The whole head can be dragged; the grip shows it and is the part a finger can drag. */}
                <span
                  className="notes-page__group-grip"
                  data-drag-handle
                  aria-hidden
                  title={t('Drag to reorder lists')}
                  // It covers the left edge of the row's button: a plain click there still opens the list.
                  onClick={() => onToggle(g.id)}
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
                    <IcChevronRight size={14} />
                  </span>
                  <span className="notes-list-tile">
                    <IcListFolder size={15} open={expanded} />
                  </span>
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
                  title={t('Add note to {name}', { name: g.name })}
                  aria-label={t('Add note to {name}', { name: g.name })}
                  onClick={() => onCreateNote(g.id)}
                >
                  <IcPlus size={14} />
                </button>
                <div className="notes-page__group-tools">
                  {node.canAddSubList ? (
                    <button
                      type="button"
                      className="notes-page__group-btn notes-page__group-action icon-btn"
                      title={t('Add sub-list to {name}', { name: g.name })}
                      aria-label={t('Add sub-list to {name}', { name: g.name })}
                      onClick={() => startCreate(g.id)}
                    >
                      <IcFolder size={14} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="notes-page__group-btn notes-page__group-action icon-btn"
                    title={t('Archive {name} with everything in it', { name: g.name })}
                    aria-label={t('Archive {name}', { name: g.name })}
                    onClick={() => onSetArchived(g.id, true)}
                  >
                    <IcArchive size={14} />
                  </button>
                  <button
                    type="button"
                    className="notes-page__group-btn notes-page__group-delete icon-btn"
                    title={t('Delete {name}', { name: g.name })}
                    aria-label={t('Delete {name}', { name: g.name })}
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
              <ul className="notes-page__group-children" aria-label={t('Notes in {name}', { name: g.name })}>
                {creatingUnder === g.id ? (
                  <li className="notes-page__group-create">
                    <input
                      className="input notes-page__group-input"
                      placeholder={t('New sub-list name')}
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
                      aria-label={t('New sub-list name')}
                    />
                  </li>
                ) : null}
                <SortableRows ids={node.children.map((c) => listDragId(c.group.id))}>
                  {node.children.map(renderBranch)}
                </SortableRows>
                <SortableRows ids={node.notes.map((n) => noteDragId(n.id))}>{node.notes.map(renderNote)}</SortableRows>
                {empty && creatingUnder !== g.id ? (
                  <li className="notes-page__group-empty muted small">{t('Drop notes here or use + to add')}</li>
                ) : null}
              </ul>
            ) : null}
          </>
        )}
      </ListHolder>
    );
  };

  const menuNode = menu ? byId.get(menu.id) : undefined;
  const menuAt = menu ? positions.get(menu.id) : undefined;

  return (
    <>
      <SortableRows ids={nodes.map((n) => listDragId(n.group.id))}>{nodes.map(renderBranch)}</SortableRows>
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
