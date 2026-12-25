import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ui/ConfirmProvider';
import { buildGroupForest } from './noteGroupForest';
import { NotesHeaderMenu } from './NotesHeaderMenu';
import { NotesSidebar, type NotesSidebarProps } from './NotesSidebar';

afterEach(cleanup);

function setup(over: Partial<NotesSidebarProps> = {}) {
  const handlers = {
    onCreateNote: vi.fn(),
    onSortModeChange: vi.fn(),
    onOpenFile: vi.fn(),
    onOpenArchive: vi.fn(),
    onOpenAddRecovery: vi.fn(),
    onOpenDisableLocking: vi.fn(),
  };
  const props: NotesSidebarProps = {
    groups: [],
    forest: buildGroupForest({ groups: [], notes: [] }),
    allNotes: [],
    sortMode: 'title',
    selectedId: null,
    bulkSelectedIds: new Set(),
    onNoteClick: () => {},
    onNoteContextMenu: () => {},
    onCreateGroup: () => {},
    onRenameGroup: () => {},
    onRemoveGroup: () => {},
    onSetGroupArchived: () => {},
    onMoveGroup: () => {},
    onReorderGroup: () => {},
    isGroupExpanded: () => true,
    onToggleGroup: () => {},
    onExpandGroup: () => {},
    hasLock: false,
    hasRecovery: false,
    decrypted: null,
    draggingId: null,
    dropTargetId: null,
    dropTargetGroupId: null,
    onNoteDragStart: () => {},
    onNoteDragOver: () => {},
    onNoteDrop: () => {},
    onGroupDragOver: () => {},
    onGroupDrop: () => {},
    onDragEnd: () => {},
    ...handlers,
    ...over,
  };
  const { rerender } = render(
    <ConfirmProvider>
      <NotesSidebar {...props} />
    </ConfirmProvider>,
  );
  const rerenderSidebar = (next: NotesSidebarProps) =>
    rerender(
      <ConfirmProvider>
        <NotesSidebar {...next} />
      </ConfirmProvider>,
    );
  return { ...handlers, props, rerenderSidebar };
}

describe('NotesSidebar header', () => {
  it('+ menu: "New note" calls onCreateNote with no arguments', () => {
    const h = setup();
    const plus = screen.getByRole('button', { name: 'New note or list' });
    expect(plus.getAttribute('aria-haspopup')).toBe('menu');
    expect(plus.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(plus);
    expect(plus.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('menuitem', { name: 'New note' }));
    expect(h.onCreateNote).toHaveBeenCalledTimes(1);
    expect(h.onCreateNote).toHaveBeenCalledWith();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('+ menu: "New list" opens the inline new-list form', () => {
    setup();
    expect(screen.queryByLabelText('New list name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New note or list' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'New list' }));
    expect(screen.getByLabelText('New list name')).not.toBeNull();
  });

  it('sort menu lists every option, marks the current one and selects', () => {
    const h = setup({ sortMode: 'title' });
    fireEvent.click(screen.getByRole('button', { name: 'Sort notes by' }));
    const items = screen.getAllByRole('menuitemradio');
    expect(items).toHaveLength(5);
    const checked = items.filter((i) => i.getAttribute('aria-checked') === 'true');
    expect(checked.map((i) => i.textContent)).toEqual(['Title (A→Z)✓']);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Created/ }));
    expect(h.onSortModeChange).toHaveBeenCalledWith('created');
  });

  it('keyboard: arrows move, Escape closes and returns focus to the trigger', () => {
    setup({ sortMode: 'updated' });
    const trigger = screen.getByRole('button', { name: 'Sort notes by' });
    fireEvent.click(trigger);
    const items = screen.getAllByRole('menuitemradio');
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0]!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('moves focus into the menu only once the panel is visible (a browser will not focus a hidden element)', () => {
    const visibilityAtFocus: string[] = [];
    const realFocus = HTMLElement.prototype.focus;
    const spy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      const panel = this.closest<HTMLElement>('[role="menu"]');
      if (panel) visibilityAtFocus.push(panel.style.visibility);
      realFocus.call(this, options);
    });
    try {
      setup({ sortMode: 'created' });
      fireEvent.click(screen.getByRole('button', { name: 'Sort notes by' }));
      expect(visibilityAtFocus).toEqual(['visible']);
      expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Created/ }));
    } finally {
      spy.mockRestore();
    }
  });

  it('Escape on the trigger closes an open menu; Tab closes it and hands focus back to the trigger', () => {
    setup();
    const trigger = screen.getByRole('button', { name: 'New note or list' });
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'New note' }), { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('releases the header when an open menu unmounts', () => {
    const onOpenChange = vi.fn();
    const { unmount } = render(
      <NotesHeaderMenu
        label="Menu"
        icon={null}
        items={[{ id: 'a', label: 'A', onSelect: () => {} }]}
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('closes on outside pointer down', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Sort notes by' }));
    expect(screen.getByRole('menu')).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('marks the header menu-open while a menu is open', () => {
    setup();
    const header = document.querySelector('.notes-page__sidebar-header')!;
    expect(header.classList.contains('notes-page__sidebar-header--menu-open')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Sort notes by' }));
    expect(header.classList.contains('notes-page__sidebar-header--menu-open')).toBe(true);
    fireEvent.keyDown(screen.getAllByRole('menuitemradio')[0]!, { key: 'Escape' });
    expect(header.classList.contains('notes-page__sidebar-header--menu-open')).toBe(false);
  });

  const openMore = () => fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
  const moreLabels = () => screen.getAllByRole('menuitem').map((i) => i.textContent);

  it('More actions: recovery and remove passphrase exist only with hasLock and call their handlers', () => {
    setup({ hasLock: false, onOpenFile: undefined });
    openMore();
    expect(moreLabels()).toEqual(['Archived notes']);
    cleanup();
    const on = setup({ hasLock: true, hasRecovery: true, onOpenFile: undefined });
    expect(screen.queryByRole('button', { name: 'Remove notes passphrase' })).toBeNull();
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Renew recovery' }));
    expect(on.onOpenAddRecovery).toHaveBeenCalledTimes(1);
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove notes passphrase' }));
    expect(on.onOpenDisableLocking).toHaveBeenCalledTimes(1);
  });

  it('More actions: label follows hasRecovery', () => {
    setup({ hasLock: true, hasRecovery: false });
    openMore();
    expect(screen.getByRole('menuitem', { name: 'Add recovery' })).not.toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Renew recovery' })).toBeNull();
  });

  it('More actions: order is Open file, Archived notes, separator, recovery, danger passphrase last', () => {
    setup({ hasLock: true });
    openMore();
    expect(moreLabels()).toEqual(['Open file', 'Archived notes', 'Add recovery', 'Remove notes passphrase']);
    const menu = screen.getByRole('menu', { name: 'More actions' });
    expect(menu.children[2]?.getAttribute('role')).toBe('separator');
    const last = screen.getByRole('menuitem', { name: 'Remove notes passphrase' });
    expect(last.classList.contains('notes-context-menu__item--danger')).toBe(true);
    expect(menu.lastElementChild).toBe(last);
  });

  it('More actions: Open file only with onOpenFile', () => {
    setup({ onOpenFile: undefined });
    openMore();
    expect(screen.queryByRole('menuitem', { name: 'Open file' })).toBeNull();
    cleanup();
    const h = setup();
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open file' }));
    expect(h.onOpenFile).toHaveBeenCalledTimes(1);
  });

  it('More actions: "Archived notes" opens the Archive', () => {
    const h = setup();
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archived notes' }));
    expect(h.onOpenArchive).toHaveBeenCalledTimes(1);
  });

  it('no longer renders the Active / Archived switch, and always renders +', () => {
    setup();
    expect(screen.queryByRole('group', { name: 'Notes view' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archived' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New note or list' })).not.toBeNull();
  });
});
