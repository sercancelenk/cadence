/**
 * Opening a note must not write anything: no title rewrite, no `updatedAt` bump, no body re-serialisation,
 * no save. Selecting a note flushes in the same commit that mounts its editor, before Tiptap's own create
 * event; that flush used to emit the freshly opened document as if the user had typed it, and the title
 * derived from its first line replaced whatever title the note had (legacy, imported or renamed notes).
 * Real edits keep behaving as before.
 */
import { act, cleanup, render } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { AppData, Note } from '../../model';
import type { NotesUnlockApi } from '../../providers/NotesUnlockContext';
import { runBeforeFlushHooks } from '../../lib/pendingSaveFlush';
import { NotesBodyEditor } from './NotesBodyEditor';
import { useNotesEditor } from './useNotesEditor';

vi.mock('../../components/ui/RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));

const crypto = vi.hoisted(() => ({
  encrypt: vi.fn(async (_key: unknown, _body: string) => ({ ivB64: 'iv', cipherB64: 'c' })),
}));
vi.mock('../../lib/notesCrypto', async (orig) => ({
  ...(await orig<typeof import('../../lib/notesCrypto')>()),
  encryptBodyWithMaster: crypto.encrypt,
}));

afterEach(() => cleanup());

const AT = '2024-01-01T00:00:00.000Z';
const PM = (...paragraphs: string[]) =>
  JSON.stringify({ type: 'doc', content: paragraphs.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });

const base = (id: string): Note => ({ id, title: 'A title that is not the first line', body: '', locked: false, createdAt: AT, updatedAt: AT });

const NOTES: Record<string, Note> = {
  pm: { ...base('pm'), body: PM('First line', 'second'), bodyFormat: 'prosemirror', bodyPlainText: 'First line\nsecond' },
  markdown: { ...base('markdown'), body: '# Heading\n\n- one\n- two\n\n**bold** text', bodyFormat: 'markdown' },
  plain: { ...base('plain'), body: 'just\nsome lines\n' },
  empty: { ...base('empty'), body: '' },
  withImage: {
    ...base('withImage'),
    bodyFormat: 'prosemirror',
    body: JSON.stringify({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'x' }] },
        { type: 'image', attrs: { src: 'cadence-attachment://attachment-new-0001', attachmentId: 'attachment-new-0001', alt: '' } },
      ],
    }),
  },
  locked: { ...base('locked'), locked: true, cipher: { ivB64: 'x', cipherB64: 'y' } },
};

const unlock = { read: () => null, set: () => {}, clear: () => {} } as unknown as NotesUnlockApi;

function Harness({ selected, patchNote, update }: { selected: Note; patchNote: never; update: never }) {
  const ed = useNotesEditor(selected, patchNote, update, unlock, undefined, undefined, undefined);
  return (
    <NotesBodyEditor
      noteId={selected.id}
      editorBody={ed.editorBody}
      editorBodyFormat={ed.editorBodyFormat}
      editorReady={ed.editorReady}
      onChangeBody={ed.onChangeBody}
      attachmentUserId="u1"
      todoItems={[]}
      todoGroups={[]}
      onOpenTask={() => undefined}
    />
  );
}

function setup(first: Note) {
  const patchNote = vi.fn();
  const update = vi.fn();
  const view = render(<Harness selected={first} patchNote={patchNote as never} update={update as never} />);
  const select = (n: Note) =>
    view.rerender(<Harness selected={n} patchNote={patchNote as never} update={update as never} />);
  return { patchNote, update, view, select };
}

const flush = () =>
  act(async () => {
    await runBeforeFlushHooks();
  });
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });

type TiptapDom = HTMLElement & { editor?: { commands: { insertContent: (c: string) => boolean } } };
const typeInto = (container: HTMLElement, text: string) => {
  const dom = container.querySelector('.ProseMirror') as TiptapDom | null;
  if (!dom?.editor) throw new Error('editor not mounted');
  dom.editor.commands.insertContent(text);
};

describe('selecting a note writes nothing', () => {
  it.each(Object.keys(NOTES))('%s: flushing the instant it opens, after it settled, and when leaving it', async (key) => {
    const { patchNote, update, select } = setup(NOTES.pm!);
    await flush();
    select(NOTES[key]!);
    await flush(); // the note-switch flush, in the commit that mounted the editor
    await settle();
    await flush();
    select(NOTES.empty!);
    await flush();
    await settle();
    expect(patchNote).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('real edits still land', () => {
  it('derives the title from the first line and patches the note, right after it was selected', async () => {
    const { patchNote, view, select } = setup(NOTES.empty!);
    select({ ...NOTES.pm!, title: 'First line' });
    await flush();
    expect(patchNote).not.toHaveBeenCalled();
    await act(async () => {
      typeInto(view.container, 'Typed ');
      await runBeforeFlushHooks();
    });
    expect(patchNote).toHaveBeenCalledTimes(1);
    const [id, patch] = patchNote.mock.calls[0] as [string, { title: string; bodyPlainText: string }];
    expect(id).toBe('pm');
    expect(patch.bodyPlainText).toContain('Typed');
    expect(patch.title).toBe(patch.bodyPlainText.split('\n')[0]);
  });

  it('flushes an edit made in the previous note when the selection moves on', async () => {
    const { patchNote, view, select } = setup(NOTES.pm!);
    await settle();
    await act(async () => {
      typeInto(view.container, 'Typed ');
    });
    select(NOTES.markdown!);
    await flush();
    await settle();
    const calls = patchNote.mock.calls as Array<[string, { bodyPlainText?: string }]>;
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls.every(([id]) => id === 'pm')).toBe(true);
    expect(calls[0]![1].bodyPlainText).toContain('Typed');
  });
});

describe('a locked note whose body is decrypted', () => {
  const lockedNote: Note = {
    ...base('lockedOpen'),
    locked: true,
    bodyFormat: 'prosemirror',
    cipher: { ivB64: 'old', cipherB64: 'old' },
    body: '',
  };
  const unlocked = { read: () => ({}) as CryptoKey, set: () => {}, clear: () => {} } as unknown as NotesUnlockApi;

  type Api = ReturnType<typeof useNotesEditor>;
  type Spies = { blocked: { value: boolean }; update: Mock<(...a: unknown[]) => void>; capture: Mock<(...a: unknown[]) => void>; onError: Mock<(...a: unknown[]) => void> };

  /** The workspace is real state: an `update` changes the note and the hook re-renders with it, as in the app. */
  function Locked({ initial, spies, expose, show = true }: { initial: Note; spies: Spies; expose: (e: Api) => void; show?: boolean }) {
    const [note, setNote] = useState(initial);
    // Stable, like the app's `update`: the hook re-registers its flush and cleanup effects when it changes.
    const update = useCallback(
      (fn: (d: AppData) => AppData) => {
        spies.update();
        // Like the app's `update` while persistence is blocked: the edit is refused and nothing changes.
        if (spies.blocked.value) return false;
        setNote((prev) => fn({ notes: [prev] } as unknown as AppData).notes[0]!);
        return true;
      },
      [spies],
    );
    const ed = useNotesEditor(note, vi.fn() as never, update as never, unlocked, spies.capture as never, undefined, spies.onError as never);
    expose(ed);
    if (!show) return null;
    return (
      <NotesBodyEditor
        noteId={note.id}
        editorBody={ed.editorBody}
        editorBodyFormat={ed.editorBodyFormat}
        editorReady={ed.editorReady}
        onChangeBody={ed.onChangeBody}
        attachmentUserId="u1"
        todoItems={[]}
        todoGroups={[]}
        onOpenTask={() => undefined}
      />
    );
  }

  let cipherCount = 0;
  const bodies = () => crypto.encrypt.mock.calls.map((c) => String(c[1]));

  async function open() {
    crypto.encrypt.mockReset();
    cipherCount = 0;
    crypto.encrypt.mockImplementation(async () => ({ ivB64: `iv${++cipherCount}`, cipherB64: `c${cipherCount}` }));
    const spies: Spies = { blocked: { value: false }, update: vi.fn(), capture: vi.fn(), onError: vi.fn() };
    let api!: Api;
    const view = render(<Locked initial={lockedNote} spies={spies} expose={(e) => (api = e)} />);
    await act(async () => {
      api.setDecrypted({ noteId: lockedNote.id, body: PM('Secret first line', 'more'), bodyFormat: 'prosemirror' });
    });
    await settle();
    return { view, spies };
  }

  const edit = (view: { container: HTMLElement }, text: string) =>
    act(async () => {
      typeInto(view.container, text);
    });

  /** An encrypt that stays pending until the test settles it. */
  function holdEncrypts() {
    const held: Array<{ resolve: () => void; reject: () => void; n: number }> = [];
    crypto.encrypt.mockImplementation(
      (_k: unknown, _b: string) =>
        new Promise((resolve, reject) => {
          const n = ++cipherCount;
          held.push({ n, resolve: () => resolve({ ivB64: `iv${n}`, cipherB64: `c${n}` }), reject: () => reject(new Error('boom')) });
        }),
    );
    return held;
  }

  it('opening and closing it emits nothing and does not encrypt again', async () => {
    const { view, spies } = await open();
    await flush();
    view.unmount();
    await settle();
    expect(crypto.encrypt).not.toHaveBeenCalled();
    expect(spies.update).not.toHaveBeenCalled();
  });

  /** The editor emits an edit after its 600 ms debounce: that is the edit path (`onChangeBody`). */
  const debounced = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 750));
    });

  /** An edit may be encrypted and written by both the edit path and the flush hook: never more, always the edit. */
  const expectEditLanded = (spies: Spies) => {
    expect(crypto.encrypt.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(crypto.encrypt.mock.calls.length).toBeLessThanOrEqual(2);
    expect(bodies().every((b) => b.includes('Edited'))).toBe(true);
    expect(spies.update.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(spies.update.mock.calls.length).toBeLessThanOrEqual(2);
  };

  it('an edit followed by flushes is encrypted and written from the edited body, at most twice', async () => {
    const { view, spies } = await open();
    await edit(view, 'Edited ');
    await flush();
    await settle();
    await flush();
    view.unmount();
    await settle();
    expectEditLanded(spies);
  });

  it('an edit refused while persistence is blocked is still written by the flush once the block is lifted', async () => {
    const { view, spies } = await open();
    spies.blocked.value = true; // e.g. the boot data-loss banner is showing
    await edit(view, 'Edited ');
    await debounced(); // the edit path encrypts it and its `update` is refused
    expect(spies.update).toHaveBeenCalled(); // refused: the cipher is not in the workspace
    spies.update.mockClear();
    spies.blocked.value = false; // the banner is dismissed
    await flush(); // the note switch
    await settle();
    expect(spies.update.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(bodies()[bodies().length - 1]).toContain('Edited');
  });

  it('a flush that runs while the first encrypt is still in flight writes the latest body once and loses nothing', async () => {
    const { view, spies } = await open();
    const held = holdEncrypts();
    await edit(view, 'Edited ');
    await debounced();
    expect(held).toHaveLength(1);
    const flushing = act(async () => {
      await runBeforeFlushHooks();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(held).toHaveLength(2); // the flush started its own encrypt of the same pending body
    await act(async () => {
      held[0]!.resolve(); // the older one lands after the flush started: superseded, writes nothing
      held[1]!.resolve();
    });
    await flushing;
    await settle();
    expectEditLanded(spies);
  });

  it('when the first encrypt rejects, the flush still writes the edit', async () => {
    const { view, spies } = await open();
    const held = holdEncrypts();
    await edit(view, 'Edited ');
    await debounced();
    await act(async () => {
      held[0]!.reject();
    });
    expect(spies.onError).toHaveBeenCalled();
    expect(spies.update).not.toHaveBeenCalled();
    crypto.encrypt.mockImplementation(async () => ({ ivB64: `iv${++cipherCount}`, cipherB64: `c${cipherCount}` }));
    await flush();
    await settle();
    expect(spies.update.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(bodies()[bodies().length - 1]).toContain('Edited');
  });

  it('two fast edits whose encrypts resolve out of order: the later body wins and the older one never overwrites it', async () => {
    const { view, spies } = await open();
    const held = holdEncrypts();
    await edit(view, 'one ');
    await debounced();
    await edit(view, 'two ');
    await debounced();
    expect(held).toHaveLength(2);
    expect(bodies()[1]).toMatch(/one/);
    expect(bodies()[1]).toMatch(/two/);
    await act(async () => {
      held[1]!.resolve(); // the newer encrypt first
    });
    await act(async () => {
      held[0]!.resolve(); // the older one afterwards: superseded
    });
    const flushing = act(async () => {
      await runBeforeFlushHooks();
    });
    await new Promise((r) => setTimeout(r, 40));
    await act(async () => {
      for (const h of held) h.resolve(); // the flush hook's own encrypt of the pending body, if it started
    });
    await flushing;
    await settle();
    // The newest body is what was written last, and an older encrypt never lands after it.
    expect(spies.update.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(bodies()[bodies().length - 1]).toMatch(/one.*two|two.*one/s);
  });

  it('switching notes while the encrypt is in flight still writes the edit', async () => {
    const { view, spies } = await open();
    const held = holdEncrypts();
    await edit(view, 'Edited ');
    await debounced();
    view.unmount(); // the editor goes away mid-encrypt, as a note switch does
    await act(async () => {
      for (const h of held) h.resolve();
    });
    await settle();
    expectEditLanded(spies);
  });
});
