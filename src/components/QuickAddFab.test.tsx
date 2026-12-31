import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openQuickAdd, openQuickAddMenu } from '../lib/quickAddEvents';
import { PATH_NOTES, PATH_TODOS, PATH_UTILITIES_TOOLS_SKETCH } from '../lib/routes';

const actions = vi.hoisted(() => ({
  addNote: vi.fn(() => 'note-provisional'),
  patchNote: vi.fn(),
  removeNote: vi.fn(),
  addTodoGroup: vi.fn(() => 'g-new'),
  addTodoItem: vi.fn(),
  getLatestSnapshot: vi.fn(() => ({
    notes: [{ id: 'note-provisional', title: '', body: '', bodyFormat: undefined, bodyPlainText: '' }],
  })),
}));

vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: null }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => actions,
  useAppDataSelector: <T,>(select: (d: unknown) => T) =>
    select({ todoGroups: [{ id: 'g1', name: 'Inbox', archived: false, sortOrder: 0 }], notesLock: undefined }),
}));
// Stands in for the rich editor: a textarea whose text is turned into a one-paragraph doc, the
// way the real editor reports a change.
vi.mock('./ui/RichTextEditor', () => ({
  RichTextEditor: (props: {
    placeholder?: string;
    ariaLabel?: string;
    onChange: (payload: { doc: unknown; plainText: string }) => void;
  }) => (
    <textarea
      data-testid="rte"
      aria-label={props.ariaLabel}
      placeholder={props.placeholder}
      onChange={(e) => {
        const text = e.target.value;
        // "[image]" stands for a pasted picture: a non-text block with no text at all.
        const block =
          text === '[image]'
            ? { type: 'image', attrs: { src: 'cadence-attachment://img-1' } }
            : text
              ? { type: 'paragraph', content: [{ type: 'text', text }] }
              : { type: 'paragraph' };
        props.onChange({
          doc: { type: 'doc', content: [block] },
          plainText: text === '[image]' ? '' : text,
        });
      }}
    />
  ),
}));

import { QuickAddFab } from './QuickAddFab';

let nav: NavigateFunction | null = null;
let at: Location | null = null;
function NavProbe() {
  nav = useNavigate();
  at = useLocation();
  return null;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <NavProbe />
      <QuickAddFab />
    </MemoryRouter>,
  );
}

function go(path: string) {
  act(() => {
    nav?.(path);
  });
}

describe('QuickAddFab on the Sketch route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav = null;
  });
  afterEach(() => cleanup());

  it('shows the "+" trigger on every route, Sketch included, and no floating Sketch shortcut', () => {
    renderAt(PATH_TODOS);
    expect(screen.getByRole('button', { name: 'Open quick add menu' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open Sketch' })).toBeNull();
    go(PATH_UTILITIES_TOOLS_SKETCH);
    expect(screen.getByRole('button', { name: 'Open quick add menu' })).toBeTruthy();
  });

  it('opens its menu from the trigger, offers Add task / Add note, and closes on Escape', () => {
    renderAt(PATH_TODOS);
    const trigger = screen.getByRole('button', { name: 'Open quick add menu' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(screen.getByRole('menu', { name: 'Quick add' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Add task/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Add note/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Quick add' })).toBeNull();
  });

  it('keeps a task draft when the route moves to and from Sketch with the dialog open', () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('task'));
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Draft task' } });

    go(PATH_UTILITIES_TOOLS_SKETCH);
    expect((screen.getByLabelText('Task title') as HTMLTextAreaElement).value).toBe('Draft task');

    go(PATH_TODOS);
    expect((screen.getByLabelText('Task title') as HTMLTextAreaElement).value).toBe('Draft task');
  });

  it('keeps a note draft and its single provisional note when leaving Sketch with the dialog open', async () => {
    renderAt(PATH_UTILITIES_TOOLS_SKETCH);
    act(() => openQuickAdd('note'));
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    fireEvent.change(await screen.findByLabelText('Note body'), { target: { value: 'Draft note' } });

    go(PATH_NOTES);
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe('Draft note');
    // A remount would create a second provisional note and orphan the first.
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    expect(actions.removeNote).not.toHaveBeenCalled();
  });

  it('keeps a note draft and one provisional note across non-Sketch -> Sketch -> non-Sketch', async () => {
    renderAt(PATH_NOTES);
    act(() => openQuickAdd('note'));
    fireEvent.change(await screen.findByLabelText('Note body'), { target: { value: 'Draft note' } });

    go(PATH_UTILITIES_TOOLS_SKETCH);
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe('Draft note');
    go(PATH_TODOS);
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe('Draft note');
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    expect(actions.removeNote).not.toHaveBeenCalled();
  });

  it('cancelling a pristine note dialog after a Sketch route change removes its only provisional note', () => {
    renderAt(PATH_NOTES);
    act(() => openQuickAdd('note'));
    go(PATH_UTILITIES_TOOLS_SKETCH);
    go(PATH_NOTES);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    expect(actions.removeNote).toHaveBeenCalledTimes(1);
    expect(actions.removeNote).toHaveBeenCalledWith('note-provisional');
    expect(screen.queryByLabelText('Note body')).toBeNull();
  });

  it('opens the menu from the command-palette event on any route and does not carry it to the next page', () => {
    renderAt(PATH_UTILITIES_TOOLS_SKETCH);
    act(() => openQuickAddMenu());
    expect(screen.getByRole('menu', { name: 'Quick add' })).toBeTruthy();
    go(PATH_TODOS);
    expect(screen.queryByRole('menu', { name: 'Quick add' })).toBeNull();

    act(() => openQuickAddMenu());
    expect(screen.getByRole('menu', { name: 'Quick add' })).toBeTruthy();
  });
});

describe('QuickAddFab note dialog has no title field', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav = null;
  });
  afterEach(() => cleanup());

  it('asks only for the note text, not a separate title', async () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('note'));
    expect(await screen.findByLabelText('Note body')).toBeTruthy();
    expect(screen.queryByText('Title')).toBeNull();
    expect(screen.queryByPlaceholderText('Untitled')).toBeNull();
    expect(screen.queryByRole('textbox', { name: /title/i })).toBeNull();
  });

  it('keeps Add note disabled until the note has text', async () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('note'));
    const add = screen.getByRole('button', { name: 'Add note' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(await screen.findByLabelText('Note body'), { target: { value: 'Hello' } });
    expect(add.disabled).toBe(false);
  });

  it('saves the first line of the text as the stored title, never "Untitled"', async () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('note'));
    fireEvent.change(await screen.findByLabelText('Note body'), {
      target: { value: 'Shopping list\nmilk\neggs' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(actions.patchNote).toHaveBeenCalledTimes(1);
    const [id, patch] = actions.patchNote.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(id).toBe('note-provisional');
    expect(patch.title).toBe('Shopping list');
    expect(patch.bodyFormat).toBe('prosemirror');
    expect(patch.bodyPlainText).toBe('Shopping list\nmilk\neggs');
    expect(typeof patch.body).toBe('string');
    expect(actions.removeNote).not.toHaveBeenCalled();
    // Named to the page, which then shows it also when a label filter would hide it.
    expect([at?.pathname, at?.search]).toEqual([PATH_NOTES, '?focus=note-provisional']);
  });

  it('keeps Add note disabled for a note of only spaces or empty lines', async () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('note'));
    const add = screen.getByRole('button', { name: 'Add note' }) as HTMLButtonElement;
    fireEvent.change(await screen.findByLabelText('Note body'), { target: { value: '   ' } });
    expect(add.disabled).toBe(true);
    fireEvent.click(add);
    expect(actions.patchNote).not.toHaveBeenCalled();
  });

  it('allows a note that is only a picture', async () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('note'));
    fireEvent.change(await screen.findByLabelText('Note body'), { target: { value: '[image]' } });
    const add = screen.getByRole('button', { name: 'Add note' }) as HTMLButtonElement;
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    expect(actions.patchNote).toHaveBeenCalledTimes(1);
    const [, patch] = actions.patchNote.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(patch.title).toBe('');
  });

  it('cancelling after typing discards the draft and leaves no empty note behind', async () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('note'));
    fireEvent.change(await screen.findByLabelText('Note body'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(actions.patchNote).not.toHaveBeenCalled();
    expect(actions.removeNote).toHaveBeenCalledWith('note-provisional');
  });

  it('Escape after typing also leaves no empty note behind', async () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('note'));
    fireEvent.change(await screen.findByLabelText('Note body'), { target: { value: 'hello' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(actions.removeNote).toHaveBeenCalledWith('note-provisional');
  });

  it('never removes the note once it was added', async () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('note'));
    fireEvent.change(await screen.findByLabelText('Note body'), { target: { value: 'keep me' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(actions.patchNote).toHaveBeenCalledTimes(1);
    expect(actions.removeNote).not.toHaveBeenCalled();
  });
});

describe('QuickAddFab task details editor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav = null;
  });
  afterEach(() => cleanup());

  it('is not wrapped in a <label>, which would hand clicks to the editor toolbar', () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('task'));
    fireEvent.click(screen.getByRole('button', { name: /Add details/ }));
    const editor = screen.getByTestId('rte');
    expect(editor.closest('label')).toBeNull();
  });
});
