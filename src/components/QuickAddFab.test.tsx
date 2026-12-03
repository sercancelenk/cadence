import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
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
vi.mock('./ui/RichTextEditor', () => ({ RichTextEditor: () => <div data-testid="rte" /> }));

import { QuickAddFab } from './QuickAddFab';

let nav: NavigateFunction | null = null;
function NavProbe() {
  nav = useNavigate();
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

  it('shows the Sketch shortcut beside "+" off Sketch and hides both on Sketch', () => {
    renderAt(PATH_TODOS);
    expect(screen.getByRole('button', { name: 'Open Sketch' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Sketch' }));
    expect(screen.queryByRole('button', { name: 'Open Sketch' })).toBeNull();
    expect(screen.queryByRole('button', { name: /quick add menu/ })).toBeNull();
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

  it('keeps a note draft and its single provisional note when leaving Sketch with the dialog open', () => {
    renderAt(PATH_UTILITIES_TOOLS_SKETCH);
    act(() => openQuickAdd('note'));
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByPlaceholderText('Untitled'), { target: { value: 'Draft note' } });

    go(PATH_NOTES);
    expect((screen.getByPlaceholderText('Untitled') as HTMLInputElement).value).toBe('Draft note');
    // A remount would create a second provisional note and orphan the first.
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    expect(actions.removeNote).not.toHaveBeenCalled();
  });

  it('keeps a note draft and one provisional note across non-Sketch -> Sketch -> non-Sketch', () => {
    renderAt(PATH_NOTES);
    act(() => openQuickAdd('note'));
    fireEvent.change(screen.getByPlaceholderText('Untitled'), { target: { value: 'Draft note' } });

    go(PATH_UTILITIES_TOOLS_SKETCH);
    expect((screen.getByPlaceholderText('Untitled') as HTMLInputElement).value).toBe('Draft note');
    go(PATH_TODOS);
    expect((screen.getByPlaceholderText('Untitled') as HTMLInputElement).value).toBe('Draft note');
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
    expect(screen.queryByPlaceholderText('Untitled')).toBeNull();
  });

  it('does not render the Sketch shortcut while a quick-add dialog is open', () => {
    renderAt(PATH_TODOS);
    act(() => openQuickAdd('task'));
    expect(screen.queryByRole('button', { name: 'Open Sketch' })).toBeNull();
    expect(screen.getByRole('button', { name: /quick add menu/ })).toBeTruthy();
  });

  it('ignores the menu event on Sketch and does not carry an open menu across it', () => {
    renderAt(PATH_UTILITIES_TOOLS_SKETCH);
    act(() => openQuickAddMenu());
    go(PATH_TODOS);
    expect(screen.queryByRole('menu', { name: 'Quick add' })).toBeNull();

    act(() => openQuickAddMenu());
    expect(screen.getByRole('menu', { name: 'Quick add' })).toBeTruthy();
    go(PATH_UTILITIES_TOOLS_SKETCH);
    go(PATH_TODOS);
    expect(screen.queryByRole('menu', { name: 'Quick add' })).toBeNull();
  });
});
