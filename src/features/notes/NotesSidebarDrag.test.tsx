import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ui/ConfirmProvider';
import type { Note, NoteGroup } from '../../model';
import { buildGroupForest } from './noteGroupForest';
import { NotesSidebar } from './NotesSidebar';

/**
 * Real pointer drags through the sidebar on made-up geometry (jsdom has no layout): every list head and note is
 * ROW px tall, stacked in the order they are drawn, and an open list is as tall as what is in it. This checks the
 * sensor, what a drop lands on and what is stored, not real browser layout.
 */
const ROW = 40;
const WIDTH = 300;
const AT = '2026-01-01T00:00:00.000Z';

const list = (id: string, sortOrder: number, parentId?: string): NoteGroup => ({
  id,
  name: id,
  sortOrder,
  createdAt: AT,
  ...(parentId ? { parentId } : {}),
});
const note = (id: string, over: Partial<Note> = {}): Note => ({
  id,
  title: id,
  body: '',
  locked: false,
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

const ROWS = '.notes-page__group-head, .notes-page__list-row';
/** Px the panel is scrolled: rows move up, the panel's own rectangle does not. */
let scrolled = 0;
let panelHeight = 1000;

function rectOf(el: Element): DOMRect {
  const make = (top: number, height: number, width = WIDTH) =>
    ({ x: 0, y: top, left: 0, right: width, top, bottom: top + height, width, height, toJSON: () => ({}) }) as DOMRect;
  const rows = [...document.querySelectorAll(ROWS)];
  if (el.classList.contains('notes-page__list')) return make(0, panelHeight);
  if (el.matches(ROWS)) return make(rows.indexOf(el) * ROW - scrolled, ROW);
  if (el.classList.contains('notes-page__group-holder')) {
    const inside = rows.filter((r) => el.contains(r));
    return make(rows.indexOf(inside[0]!) * ROW - scrolled, inside.length * ROW);
  }
  return make(0, ROW, 200);
}

let restore: () => void;
beforeEach(() => {
  scrolled = 0;
  panelHeight = 1000;
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return rectOf(this);
  };
  restore = () => void (Element.prototype.getBoundingClientRect = original);
});
afterEach(() => {
  cleanup();
  restore();
});

function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', target: EventTarget, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
  act(() => void target.dispatchEvent(event));
}

const el = (name: string) => {
  const found = [...document.querySelectorAll('.notes-page__group-name, .notes-page__list-title-text')].find(
    (x) => x.textContent === name && !x.closest('.notes-drag-overlay'),
  );
  if (!found) throw new Error(`no row called ${name}`);
  return found;
};
const rowOf = (name: string) => el(name).closest(ROWS)!;
const midOf = (name: string) => rowOf(name).getBoundingClientRect().top + ROW / 2;

/** Pick `name` up and hold it at y (panel coordinates). */
function hold(name: string, y: number, x = 100) {
  const from = midOf(name);
  pointer('pointerdown', el(name), 100, from);
  pointer('pointermove', document, 100, from + 8);
  pointer('pointermove', document, x, y);
}
const release = (y: number, x = 100) => pointer('pointerup', document, x, y);
function dragTo(name: string, y: number, x = 100) {
  hold(name, y, x);
  release(y, x);
}

function setup(over: { groups?: NoteGroup[]; notes?: Note[]; closed?: string[] } = {}) {
  // Rows: Work, Sub A, Sub B, w1, w2, Home, h1, Ideas, loose
  const groups = over.groups ?? [list('Work', 0), list('Home', 1), list('Ideas', 2), list('Sub A', 0, 'Work'), list('Sub B', 1, 'Work')];
  const notes = over.notes ?? [
    note('w1', { groupId: 'Work' }),
    note('w2', { groupId: 'Work' }),
    note('h1', { groupId: 'Home' }),
    note('loose'),
  ];
  const calls = { onReorderGroup: vi.fn(), onNoteDrop: vi.fn(), onNoteClick: vi.fn(), onToggleGroup: vi.fn(), onMoveGroup: vi.fn() };
  render(
    <ConfirmProvider>
      <NotesSidebar
        groups={groups}
        forest={buildGroupForest({ groups, notes })}
        allNotes={notes}
        sortMode="manual"
        onSortModeChange={() => {}}
        selectedId={null}
        bulkSelectedIds={new Set()}
        onNoteContextMenu={() => {}}
        onCreateNote={() => {}}
        onOpenArchive={() => {}}
        onCreateGroup={() => {}}
        onRenameGroup={() => {}}
        onRemoveGroup={() => {}}
        onSetGroupArchived={() => {}}
        isGroupExpanded={(id) => !over.closed?.includes(id)}
        onExpandGroup={() => {}}
        hasLock={false}
        hasRecovery={false}
        onOpenAddRecovery={() => {}}
        onOpenDisableLocking={() => {}}
        decrypted={null}
        {...calls}
      />
    </ConfirmProvider>,
  );
  return calls;
}
const overlay = () => document.querySelector('.notes-drag-overlay');

describe('dragging lists', () => {
  it('drops a list past the ones it was dragged over, both ways', () => {
    const c = setup({ closed: ['Work', 'Home', 'Ideas'] });
    dragTo('Work', midOf('Ideas'));
    expect(c.onReorderGroup).toHaveBeenLastCalledWith('Work', 'Ideas', 'after');
    dragTo('Ideas', midOf('Work'));
    expect(c.onReorderGroup).toHaveBeenLastCalledWith('Ideas', 'Work', 'before');
    expect(c.onReorderGroup).toHaveBeenCalledTimes(2);
  });

  it('takes anywhere in an open list as that list', () => {
    const c = setup();
    dragTo('Home', midOf('w1'));
    expect(c.onReorderGroup).toHaveBeenCalledExactlyOnceWith('Home', 'Work', 'before');
  });

  it('goes to the end when let go over the notes below the lists', () => {
    const c = setup();
    dragTo('Work', midOf('loose'));
    expect(c.onReorderGroup).toHaveBeenCalledExactlyOnceWith('Work', 'Ideas', 'after');
  });

  it('orders sub-lists among themselves and never puts one under another parent', () => {
    const c = setup();
    dragTo('Sub B', midOf('Home'));
    expect(c.onReorderGroup).not.toHaveBeenCalled();
    dragTo('Sub B', midOf('Sub A'));
    expect(c.onReorderGroup).toHaveBeenCalledExactlyOnceWith('Sub B', 'Sub A', 'before');
    expect(c.onMoveGroup).not.toHaveBeenCalled();
  });

  it('lifts the list off the panel while it is held and makes the others move', () => {
    setup({ closed: ['Work', 'Home', 'Ideas'] });
    hold('Work', midOf('Home'));
    expect(overlay()?.textContent).toBe('Work');
    expect(rowOf('Work').parentElement!.className).toContain('--dragging');
    expect(rowOf('Home').parentElement!.style.transform).toBe(`translate3d(0, -${ROW}px, 0)`);
    expect(rowOf('Ideas').parentElement!.style.transform).toBe('translate3d(0, 0px, 0)');
    release(midOf('Home'));
    expect(rowOf('Work').parentElement!.className).not.toContain('--dragging');
  });
});

describe('dragging notes', () => {
  it('reorders inside its list', () => {
    const c = setup();
    dragTo('w1', midOf('w2'));
    expect(c.onNoteDrop).toHaveBeenLastCalledWith({ kind: 'reorder-note', id: 'w1', targetId: 'w2', placement: 'after' });
    dragTo('w2', midOf('w1'));
    expect(c.onNoteDrop).toHaveBeenLastCalledWith({ kind: 'reorder-note', id: 'w2', targetId: 'w1', placement: 'before' });
  });

  it('moves to another list from its head, one of its notes or a closed list, and marks that list meanwhile', () => {
    const c = setup();
    hold('w1', midOf('h1'));
    expect(rowOf('Home').parentElement!.className).toContain('--drop-target');
    expect(overlay()?.textContent).toContain('w1');
    release(midOf('h1'));
    expect(rowOf('Home').parentElement!.className).not.toContain('--drop-target');
    expect(c.onNoteDrop).toHaveBeenLastCalledWith({ kind: 'move-note', id: 'w1', listId: 'Home' });
    dragTo('w1', midOf('Ideas'));
    expect(c.onNoteDrop).toHaveBeenLastCalledWith({ kind: 'move-note', id: 'w1', listId: 'Ideas' });
    dragTo('w1', midOf('Sub A'));
    expect(c.onNoteDrop).toHaveBeenLastCalledWith({ kind: 'move-note', id: 'w1', listId: 'Sub A' });
  });

  it('leaves its list when let go on a note without one', () => {
    const c = setup();
    dragTo('w1', midOf('loose'));
    expect(c.onNoteDrop).toHaveBeenCalledExactlyOnceWith({ kind: 'move-note', id: 'w1', listId: undefined });
  });

  it('does nothing on its own list, on itself, or next to a pinned note', () => {
    const c = setup({ notes: [note('pin', { groupId: 'Work', pinned: true }), note('w1', { groupId: 'Work' })] });
    dragTo('w1', midOf('Work'));
    dragTo('w1', midOf('w1') + 10);
    dragTo('w1', midOf('pin'));
    expect(c.onNoteDrop).not.toHaveBeenCalled();
    expect(c.onReorderGroup).not.toHaveBeenCalled();
  });
});

describe('drags that must change nothing', () => {
  it('a note whose list is gone, over one without a list: they are drawn together but cannot trade places', () => {
    const c = setup({ notes: [note('lost', { groupId: 'gone' }), note('loose')] });
    hold('lost', midOf('loose'));
    expect(rowOf('loose').getAttribute('style') ?? '').not.toContain('translate3d(0, -');
    release(midOf('loose'));
    expect(c.onNoteDrop).not.toHaveBeenCalled();
  });

  it('let go over the editor, or cancelled with Escape', async () => {
    const c = setup();
    dragTo('w1', midOf('Home'), WIDTH + 200);
    dragTo('Work', midOf('Home'), WIDTH + 200);
    hold('w1', midOf('Home'));
    act(() => void fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' }));
    await waitFor(() => expect(overlay()).toBeNull());
    release(midOf('Home'));
    expect(c.onNoteDrop).not.toHaveBeenCalled();
    expect(c.onReorderGroup).not.toHaveBeenCalled();
  });

  it('let go above the panel, where scrolled-out rows still have a rectangle', () => {
    const c = setup();
    scrolled = 3 * ROW;
    dragTo('h1', midOf('Work'));
    expect(midOf('Work')).toBeLessThan(0);
    expect(c.onNoteDrop).not.toHaveBeenCalled();
  });

  it('a click, also a slightly shaky one, stays a click', async () => {
    // dnd-kit swallows clicks for 50 ms after a drag; the one of the test before must not count here.
    await new Promise((done) => setTimeout(done, 60));
    const c = setup();
    pointer('pointerdown', el('w1'), 100, midOf('w1'));
    pointer('pointermove', document, 102, midOf('w1') + 2);
    pointer('pointerup', document, 102, midOf('w1') + 2);
    fireEvent.click(el('w1'));
    expect(overlay()).toBeNull();
    expect(c.onNoteClick).toHaveBeenCalledTimes(1);
    fireEvent.click(el('Home'));
    expect(c.onToggleGroup).toHaveBeenCalledExactlyOnceWith('Home');
  });

  it('says in words what a drop will do', () => {
    setup();
    hold('w1', midOf('h1'));
    expect(screen.getAllByRole('status').some((x) => x.textContent === 'w1 would go in Home.')).toBe(true);
    release(midOf('h1'));
    expect(screen.getAllByRole('status').some((x) => x.textContent === 'w1 dropped in Home.')).toBe(true);
  });
});
