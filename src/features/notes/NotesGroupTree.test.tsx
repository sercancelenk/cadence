import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Note, NoteGroup } from '../../model';
import { emptyData } from '../../model';
import { reorderNoteGroup } from '../../core/actions';
import { buildGroupForest } from './noteGroupForest';
import { NOTE_LIST_DRAG_TYPE, NotesGroupTree, type NotesGroupTreeProps } from './NotesGroupTree';

const TS = '2026-01-01T00:00:00.000Z';
const g = (id: string, over: Partial<NoteGroup> = {}): NoteGroup => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  sortOrder: 0,
  createdAt: TS,
  ...over,
});
const n = (id: string, over: Partial<Note> = {}): Note => ({
  id,
  title: id,
  body: '',
  locked: false,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});

function setup(opts: {
  groups: NoteGroup[];
  notes?: Note[];
  expanded?: string[];
}) {
  const notes = opts.notes ?? [];
  const forest = buildGroupForest({ groups: opts.groups, notes });
  const expanded = new Set(opts.expanded ?? opts.groups.map((x) => x.id));
  const handlers = {
    onToggle: vi.fn(),
    onExpand: vi.fn(),
    onCreateNote: vi.fn(),
    onCreateSubGroup: vi.fn(),
    onRename: vi.fn(),
    onSetArchived: vi.fn(),
    onMove: vi.fn(),
    onReorder: vi.fn(),
    onRequestDelete: vi.fn(),
    onGroupDragOver: vi.fn(),
    onGroupDrop: vi.fn(),
  };
  const props: NotesGroupTreeProps = {
    nodes: forest.roots,
    allGroups: opts.groups,
    isExpanded: (id) => expanded.has(id),
    renderNote: (note) => (
      <li key={note.id} data-testid={`note-${note.id}`}>
        {note.title}
      </li>
    ),
    dropTargetGroupId: null,
    ...handlers,
  };
  render(<NotesGroupTree {...props} />);
  return handlers;
}

afterEach(cleanup);

describe('NotesGroupTree structure', () => {
  it('nests a sub-list inside its parent and shows notes under the list they belong to', () => {
    setup({
      groups: [g('work'), g('proj', { parentId: 'work' })],
      notes: [n('a', { groupId: 'work' }), n('b', { groupId: 'proj' })],
    });
    const work = screen.getByRole('list', { name: 'Notes in Work' });
    expect(within(work).getByText('Proj')).toBeTruthy();
    expect(within(work).getByTestId('note-a')).toBeTruthy();
    const proj = screen.getByRole('list', { name: 'Notes in Proj' });
    expect(within(proj).getByTestId('note-b')).toBeTruthy();
  });

  it('hides the contents of a collapsed list', () => {
    setup({ groups: [g('work'), g('proj', { parentId: 'work' })], expanded: [] });
    expect(screen.queryByText('Proj')).toBeNull();
  });

  it('shows the subtree note count on the list head', () => {
    setup({
      groups: [g('work'), g('proj', { parentId: 'work' })],
      notes: [n('a', { groupId: 'work' }), n('b', { groupId: 'proj' })],
      expanded: [],
    });
    expect(screen.getByRole('button', { name: /^Work/ }).textContent).toContain('2');
  });
});

describe('NotesGroupTree creating and renaming', () => {
  it('creates a sub-list inline: Enter submits, the parent is expanded', () => {
    const h = setup({ groups: [g('work')] });
    fireEvent.click(screen.getByRole('button', { name: 'Add sub-list to Work' }));
    const input = screen.getByLabelText('New sub-list name');
    fireEvent.change(input, { target: { value: '  Proj  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(h.onCreateSubGroup).toHaveBeenCalledWith('work', 'Proj');
    expect(h.onExpand).toHaveBeenCalledWith('work');
    expect(screen.queryByLabelText('New sub-list name')).toBeNull();
  });

  it('cancels inline creation with Escape and ignores a blank name', () => {
    const h = setup({ groups: [g('work')] });
    fireEvent.click(screen.getByRole('button', { name: 'Add sub-list to Work' }));
    const input = screen.getByLabelText('New sub-list name');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(h.onCreateSubGroup).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByLabelText('New sub-list name')).toBeNull();
    expect(h.onCreateSubGroup).not.toHaveBeenCalled();
  });

  it('renames with F2 and Enter, and cancels with Escape', () => {
    const h = setup({ groups: [g('work')] });
    fireEvent.keyDown(screen.getByRole('button', { name: /^Work/ }), { key: 'F2' });
    const input = screen.getByLabelText('Rename list');
    fireEvent.change(input, { target: { value: 'Office' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(h.onRename).toHaveBeenCalledWith('work', 'Office');

    fireEvent.keyDown(screen.getByRole('button', { name: /^Work/ }), { key: 'F2' });
    fireEvent.keyDown(screen.getByLabelText('Rename list'), { key: 'Escape' });
    expect(screen.queryByLabelText('Rename list')).toBeNull();
    expect(h.onRename).toHaveBeenCalledTimes(1);
  });

  it('renames on double click', () => {
    setup({ groups: [g('work')] });
    fireEvent.doubleClick(screen.getByRole('button', { name: /^Work/ }));
    expect(screen.getByLabelText('Rename list')).toBeTruthy();
  });

  it('adds a note straight into a list', () => {
    const h = setup({ groups: [g('work')] });
    fireEvent.click(screen.getByRole('button', { name: 'Add note to Work' }));
    expect(h.onCreateNote).toHaveBeenCalledWith('work');
  });

  it('does not offer sub-lists past the maximum depth', () => {
    setup({
      groups: [
        g('l1'),
        g('l2', { parentId: 'l1' }),
        g('l3', { parentId: 'l2' }),
        g('l4', { parentId: 'l3' }),
        g('l5', { parentId: 'l4' }),
      ],
    });
    expect(screen.getByRole('button', { name: 'Add sub-list to L4' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add sub-list to L5' })).toBeNull();
  });
});

describe('NotesGroupTree actions', () => {
  it('archives from the head button', () => {
    const h = setup({ groups: [g('work')] });
    fireEvent.click(screen.getByRole('button', { name: 'Archive Work' }));
    expect(h.onSetArchived).toHaveBeenCalledWith('work', true);
  });

  it('asks for deletion confirmation through the callback instead of deleting itself', () => {
    const h = setup({ groups: [g('work')] });
    fireEvent.click(screen.getByRole('button', { name: 'Delete Work' }));
    expect(h.onRequestDelete).toHaveBeenCalledWith('work');
  });

  it('opens a context menu with every list action', () => {
    const h = setup({ groups: [g('work'), g('home')] });
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Work/ }));
    const menu = screen.getByRole('menu', { name: 'List actions' });
    for (const label of ['New note', 'New sub-list', 'Rename', 'Archive', 'Delete']) {
      expect(within(menu).getByRole('menuitem', { name: label })).toBeTruthy();
    }
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Archive' }));
    expect(h.onSetArchived).toHaveBeenCalledWith('work', true);
    expect(screen.queryByRole('menu', { name: 'List actions' })).toBeNull();
  });

  it('moves a list from the context menu, including back to the top level', () => {
    const h = setup({ groups: [g('work'), g('proj', { parentId: 'work' }), g('home')] });
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Proj/ }));
    const menu = screen.getByRole('menu', { name: 'List actions' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Home' }));
    expect(h.onMove).toHaveBeenCalledWith('proj', 'home');
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Proj/ }));
    fireEvent.click(
      within(screen.getByRole('menu', { name: 'List actions' })).getByRole('menuitem', { name: 'Top level' }),
    );
    expect(h.onMove).toHaveBeenLastCalledWith('proj', undefined);
  });
});

describe('NotesGroupTree list icon', () => {
  it('marks every list row with the yellow gradient folder, but not the action buttons', () => {
    setup({ groups: [g('work'), g('sub', { parentId: 'work' }), g('home')] });
    expect(document.querySelectorAll('[data-list-icon]')).toHaveLength(3);
    const ids = [...document.querySelectorAll('linearGradient')].map((x) => x.id);
    expect(new Set(ids).size).toBe(3);
  });
});

describe('NotesGroupTree row layout contract (structure the sidebar CSS depends on)', () => {
  const LONG = 'An extremely long list name that would otherwise be truncated by the sidebar';
  const head = (name: string) => {
    const el = screen.getByRole('button', { name }).closest('.notes-page__group-head');
    expect(el).not.toBeNull();
    return el as HTMLElement;
  };
  const toolsOf = (row: HTMLElement) => {
    const tools = row.querySelector<HTMLElement>('.notes-page__group-tools');
    expect(tools).not.toBeNull();
    return tools as HTMLElement;
  };

  it('active view: sub-list, archive and delete live inside the tools wrapper; add-note stays outside it in the same row', () => {
    setup({ groups: [g('work')] });
    const row = head('Add note to Work');
    const tools = toolsOf(row);
    for (const name of ['Add sub-list to Work', 'Archive Work', 'Delete Work']) {
      expect(tools.contains(screen.getByRole('button', { name }))).toBe(true);
    }
    const add = screen.getByRole('button', { name: 'Add note to Work' });
    expect(row.contains(add)).toBe(true);
    expect(tools.contains(add)).toBe(false);
    expect(row.querySelectorAll('.notes-page__group-tools')).toHaveLength(1);
  });

  it('every action button in a row carries the compact-size hook class', () => {
    setup({ groups: [g('work')] });
    const row = head('Add note to Work');
    const actions = [...row.querySelectorAll('button')].filter(
      (b) => !b.classList.contains('notes-page__group-toggle'),
    );
    expect(actions.map((b) => b.getAttribute('aria-label')).sort()).toEqual([
      'Add note to Work',
      'Add sub-list to Work',
      'Archive Work',
      'Delete Work',
    ]);
    for (const b of actions) expect(b.classList.contains('notes-page__group-btn')).toBe(true);
  });

  it('active view: the name span holds the full name and its title starts with it', () => {
    setup({ groups: [g('long', { name: LONG })] });
    const span = document.querySelector<HTMLElement>('.notes-page__group-name');
    expect(span?.textContent).toBe(LONG);
    expect(span?.getAttribute('title')?.startsWith(LONG)).toBe(true);
    expect(span?.getAttribute('title')).toContain('F2');
  });

  it('hover-only tools stay keyboard reachable: enabled, tabbable, not aria-hidden', () => {
    setup({ groups: [g('work')] });
    const tools = toolsOf(head('Add note to Work'));
    expect(tools.hasAttribute('aria-hidden')).toBe(false);
    expect(tools.closest('[aria-hidden]')).toBeNull();
    const buttons = [...tools.querySelectorAll('button')];
    expect(buttons).toHaveLength(3);
    for (const b of buttons) {
      expect((b as HTMLButtonElement).disabled).toBe(false);
      expect(b.hasAttribute('tabindex')).toBe(false);
      expect(b.hasAttribute('aria-hidden')).toBe(false);
    }
    // Focus order is real: each tool can take focus.
    for (const b of buttons) {
      b.focus();
      expect(document.activeElement).toBe(b);
    }
  });
});

describe('NotesGroupTree reordering lists', () => {
  const groups = [
    g('one', { sortOrder: 0 }),
    g('two', { sortOrder: 1 }),
    g('three', { sortOrder: 2 }),
    g('kidA', { sortOrder: 0, parentId: 'two' }),
    g('kidB', { sortOrder: 1, parentId: 'two' }),
  ];
  const toggle = (name: RegExp) => screen.getByRole('button', { name });
  const head = (name: RegExp) => toggle(name).parentElement!;
  const holder = (name: RegExp) => head(name).parentElement!;
  const grip = (name: RegExp) => head(name).querySelector('[draggable="true"]')!;

  function transfer() {
    const data = new Map<string, string>();
    return {
      effectAllowed: '',
      dropEffect: '',
      setDragImage: vi.fn(),
      setData: (type: string, value: string) => void data.set(type, value),
      getData: (type: string) => data.get(type) ?? '',
      get types() {
        return [...data.keys()];
      },
    };
  }
  /** jsdom has no layout: every head is 40px tall, starting at 100. */
  function layOut() {
    for (const el of document.querySelectorAll('.notes-page__group-head')) {
      el.getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140, left: 0, right: 200, width: 200 }) as DOMRect;
    }
  }
  /** Fires with a `clientY`, which jsdom's DragEvent does not carry. Returns true when accepted. */
  function drag(type: 'dragOver' | 'drop', el: Element, dataTransfer: unknown, clientY: number): boolean {
    const event = new MouseEvent(type.toLowerCase(), { bubbles: true, cancelable: true, clientY });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    return !fireEvent(el, event);
  }

  it('drops before or after a neighbour depending on the half of its row', () => {
    const h = setup({ groups, expanded: [] });
    layOut();
    const dt = transfer();
    fireEvent.dragStart(grip(/^One/), { dataTransfer: dt });
    expect(drag('dragOver', toggle(/^Three/), dt, 105)).toBe(true);
    expect(holder(/^Three/).className).toContain('--drop-before');
    expect(drag('dragOver', toggle(/^Three/), dt, 135)).toBe(true);
    expect(holder(/^Three/).className).toContain('--drop-after');
    drag('drop', toggle(/^Three/), dt, 135);
    expect(h.onReorder).toHaveBeenCalledExactlyOnceWith('one', 'three', 'after');
    expect(holder(/^Three/).className).not.toContain('--drop-');
    expect(h.onGroupDrop).not.toHaveBeenCalled();
    expect(h.onGroupDragOver).not.toHaveBeenCalled();
  });

  it('over the contents of an open list lands past that list, in the direction of the drag', () => {
    const h = setup({ groups });
    layOut();
    const down = transfer();
    fireEvent.dragStart(grip(/^One/), { dataTransfer: down });
    drag('drop', toggle(/^KidA/), down, 105);
    expect(h.onReorder).toHaveBeenLastCalledWith('one', 'two', 'after');

    const up = transfer();
    fireEvent.dragStart(grip(/^Three/), { dataTransfer: up });
    drag('drop', toggle(/^KidB/), up, 135);
    expect(h.onReorder).toHaveBeenLastCalledWith('three', 'two', 'before');
  });

  it('orders sub-lists among themselves and never drops one under another parent', () => {
    const h = setup({ groups });
    layOut();
    const dt = transfer();
    fireEvent.dragStart(grip(/^KidB/), { dataTransfer: dt });
    expect(drag('dragOver', toggle(/^One/), dt, 105)).toBe(false);
    expect(drag('dragOver', toggle(/^Two/), dt, 105)).toBe(false);
    drag('drop', toggle(/^One/), dt, 105);
    expect(h.onReorder).not.toHaveBeenCalled();
    drag('drop', toggle(/^KidA/), dt, 105);
    expect(h.onReorder).toHaveBeenCalledExactlyOnceWith('kidB', 'kidA', 'before');
    expect(h.onMove).not.toHaveBeenCalled();
  });

  it('does not accept a list on itself or on its own sub-lists', () => {
    setup({ groups });
    layOut();
    const dt = transfer();
    fireEvent.dragStart(grip(/^Two/), { dataTransfer: dt });
    expect(drag('dragOver', toggle(/^Two/), dt, 135)).toBe(false);
    expect(drag('dragOver', toggle(/^KidA/), dt, 135)).toBe(false);
  });

  it('still opens and closes the list on a plain click on the grip', () => {
    const h = setup({ groups });
    fireEvent.click(grip(/^One/));
    expect(h.onToggle).toHaveBeenCalledExactlyOnceWith('one');
  });

  it('changes nothing when a drag is cancelled, and clears its marks', () => {
    const h = setup({ groups });
    layOut();
    const dt = transfer();
    fireEvent.dragStart(grip(/^One/), { dataTransfer: dt });
    drag('dragOver', toggle(/^Three/), dt, 135);
    expect(holder(/^One/).className).toContain('--dragging');
    fireEvent.dragEnd(grip(/^One/), { dataTransfer: dt });
    expect(holder(/^One/).className).not.toContain('--dragging');
    expect(holder(/^Three/).className).not.toContain('--drop-');
    expect(drag('dragOver', toggle(/^Three/), dt, 135)).toBe(false);
    expect(h.onReorder).not.toHaveBeenCalled();
  });

  it('carries no plain text, so a list dropped on an editor types nothing', () => {
    setup({ groups });
    const dt = transfer();
    fireEvent.dragStart(grip(/^One/), { dataTransfer: dt });
    expect(dt.types).toEqual([NOTE_LIST_DRAG_TYPE]);
  });

  it('still hands a dragged note to the note handlers, also after a list drag', () => {
    const h = setup({ groups });
    layOut();
    fireEvent.dragStart(grip(/^One/), { dataTransfer: transfer() });
    const noteDrag = transfer();
    noteDrag.setData('text/plain', 'some-note');
    drag('dragOver', toggle(/^Two/), noteDrag, 105);
    drag('drop', toggle(/^Two/), noteDrag, 105);
    expect(h.onGroupDragOver).toHaveBeenCalledWith(expect.anything(), 'two');
    expect(h.onGroupDrop).toHaveBeenCalledWith(expect.anything(), 'two');
    expect(h.onReorder).not.toHaveBeenCalled();
  });

  it('offers Move up / Move down only where the list can go', () => {
    const h = setup({ groups });
    fireEvent.contextMenu(head(/^One/));
    expect(screen.queryByRole('menuitem', { name: 'Move up' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    expect(h.onReorder).toHaveBeenLastCalledWith('one', 'two', 'after');

    fireEvent.contextMenu(head(/^KidB/));
    expect(screen.queryByRole('menuitem', { name: 'Move down' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move up' }));
    expect(h.onReorder).toHaveBeenLastCalledWith('kidB', 'kidA', 'before');
  });

  it('moves with Alt+arrows, keeps focus on the list, says where it went and stops at the ends', () => {
    function Live() {
      const [data, setData] = useState({ ...emptyData(), noteGroups: groups });
      const noop = () => {};
      return (
        <ul>
          <NotesGroupTree
            nodes={buildGroupForest({ groups: data.noteGroups, notes: [] }).roots}
            allGroups={data.noteGroups}
            isExpanded={() => false}
            renderNote={() => null}
            dropTargetGroupId={null}
            onToggle={noop}
            onExpand={noop}
            onCreateNote={noop}
            onCreateSubGroup={noop}
            onRename={noop}
            onSetArchived={noop}
            onMove={noop}
            onReorder={(id, target, placement) => setData((d) => reorderNoteGroup(d, id, target, placement))}
            onRequestDelete={noop}
            onGroupDragOver={noop}
            onGroupDrop={noop}
          />
        </ul>
      );
    }
    render(<Live />);
    const names = () => [...document.querySelectorAll('.notes-page__group-name')].map((x) => x.textContent);
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key, altKey: true });

    toggle(/^One/).focus();
    press('ArrowDown');
    expect(names()).toEqual(['Two', 'One', 'Three']);
    expect(document.activeElement).toBe(toggle(/^One/));
    expect(screen.getByRole('status').textContent).toBe('One moved to position 2 of 3');
    press('ArrowDown');
    press('ArrowDown');
    expect(names()).toEqual(['Two', 'Three', 'One']);
    expect(document.activeElement).toBe(toggle(/^One/));
    press('ArrowUp');
    expect(names()).toEqual(['Two', 'One', 'Three']);
  });
});
