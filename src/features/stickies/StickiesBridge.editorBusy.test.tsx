import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../../core/model';
import { patchNote as patchNoteFn } from '../../core/actions';
import type { AppData, Note } from '../../model';
import type { StickyToggleTaskRequest } from '../../vite-env';
import { RichTextEditor } from '../../components/ui/RichTextEditor';
import { isNoteEditorBusy } from '../../lib/noteEditorBusy';
import { resetStickiesStoreForTests, refreshPinnedStickies } from './stickiesStore';

/**
 * A tick from a sticky must never be reported as saved and then undone by the main editor. While the note is
 * open in the editor with focus, unsaved typing or a queued outside value, the editor would save its own copy
 * over the tick (richTextExternalSync `drop-stale`), so the bridge refuses the tick as `busy` and writes nothing.
 */

// The selection bubble positions itself with tippy, which needs layout jsdom does not have.
vi.mock('../../components/ui/RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));

const session = { phase: 'open' as const };
const persist = { ready: true };
const store: { data: AppData } = { data: normalizeData(null) };
const actions = {
  getLatestSnapshot: () => store.data,
  isPersistBlocked: () => false,
  isWorkspaceUnreadable: () => false,
  patchNote: vi.fn((id: string, patch: Parameters<typeof patchNoteFn>[2]) => {
    store.data = patchNoteFn(store.data, id, patch);
    return true;
  }),
};

vi.mock('../../providers/AuthContext', () => ({ useSession: () => session }));
vi.mock('../../providers/AppDataContext', () => ({
  useAppDataActions: () => actions,
  useAppDataSelector: <T,>(sel: (d: AppData) => T) => sel(store.data),
  usePersistStatus: () => persist,
}));

import { StickiesBridge } from './StickiesBridge';

const taskBody = JSON.stringify({
  type: 'doc',
  content: [
    {
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
      ],
    },
  ],
});

function note(id: string): Note {
  return {
    id,
    title: id,
    body: taskBody,
    bodyFormat: 'prosemirror',
    locked: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
  };
}

type TiptapDom = HTMLElement & { editor?: { commands: { focus: () => boolean; blur: () => boolean } } };
const editorOf = (container: HTMLElement) => {
  const e = (container.querySelector('.ProseMirror') as TiptapDom | null)?.editor;
  if (!e) throw new Error('editor not mounted');
  return e;
};

/** Tiptap's focus command focuses on the next animation frame. */
async function focusEditor(container: HTMLElement) {
  await act(async () => {
    editorOf(container).commands.focus();
    await new Promise((r) => setTimeout(r, 30));
  });
}

const request = (noteId: string): StickyToggleTaskRequest => ({
  requestId: `r-${noteId}`,
  noteId,
  taskIndex: 0,
  checked: true,
  baseRevision: '2026-12-19T10:00:00.000Z',
});

let toggleTask: ((r: StickyToggleTaskRequest) => void) | null;
let toggleResult: ReturnType<typeof vi.fn>;
let content: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  store.data = { ...normalizeData(null), notes: [note('a'), note('b')] };
  actions.patchNote.mockClear();
  toggleTask = null;
  toggleResult = vi.fn();
  content = vi.fn();
  (window as unknown as { cadence: unknown }).cadence = {
    windowChrome: { platform: 'darwin' },
    stickiesList: async () => ['a', 'b'],
    stickiesPin: async () => ({ ok: true }),
    stickiesUnpin: async () => ({ ok: true }),
    stickiesContent: content,
    stickiesDeleted: vi.fn(),
    stickiesToggleResult: toggleResult,
    onStickiesRequestContent: () => () => {},
    onStickiesToggleTask: (cb: (r: StickyToggleTaskRequest) => void) => {
      toggleTask = cb;
      return () => {
        toggleTask = null;
      };
    },
  };
  resetStickiesStoreForTests();
  await refreshPinnedStickies();
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

async function mountWithEditorOn(noteId: string) {
  const view = render(
    <>
      <StickiesBridge />
      <RichTextEditor value={taskBody} valueFormat="prosemirror" onChange={vi.fn()} busyProbeNoteId={noteId} />
    </>,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  return view;
}

describe('a sticky tick while the note is open for editing', () => {
  it('editor focused on the note: the tick is refused as busy, nothing is written, fresh content is pushed', async () => {
    const view = await mountWithEditorOn('a');
    await focusEditor(view.container);
    expect(isNoteEditorBusy('a')).toBe(true);
    const before = store.data.notes[0]!;
    act(() => toggleTask!(request('a')));
    expect(toggleResult).toHaveBeenCalledWith({ requestId: 'r-a', ok: false, error: 'busy' });
    expect(actions.patchNote).not.toHaveBeenCalled();
    expect(store.data.notes[0]).toBe(before);
    expect(content.mock.calls.at(-1)![0]).toMatchObject({ noteId: 'a' });
  });

  it('editor on another note: the tick applies', async () => {
    const view = await mountWithEditorOn('b');
    await focusEditor(view.container);
    expect(isNoteEditorBusy('a')).toBe(false);
    act(() => toggleTask!(request('a')));
    expect(toggleResult).toHaveBeenCalledWith({ requestId: 'r-a', ok: true });
    expect(actions.patchNote).toHaveBeenCalledTimes(1);
  });

  it('editor open on the note but idle (no focus, nothing pending): the tick applies', async () => {
    await mountWithEditorOn('a');
    expect(isNoteEditorBusy('a')).toBe(false);
    act(() => toggleTask!(request('a')));
    expect(toggleResult).toHaveBeenCalledWith({ requestId: 'r-a', ok: true });
    expect(actions.patchNote).toHaveBeenCalledTimes(1);
  });

  it('the probe goes away with the editor', async () => {
    const view = await mountWithEditorOn('a');
    await focusEditor(view.container);
    expect(isNoteEditorBusy('a')).toBe(true);
    view.unmount();
    expect(isNoteEditorBusy('a')).toBe(false);
  });
});
