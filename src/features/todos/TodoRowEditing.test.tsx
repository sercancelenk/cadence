import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui/Toast';
import { updateTodoItem } from '../../core/actions';
import { emptyData } from '../../core/model';
import { runBeforeFlushHooksReporting } from '../../lib/pendingSaveFlush';
import { plainTextFromBodyFields } from '../../lib/richTextBody';
import type { TodoGroup, TodoItem } from '../../model';
import { TodoTaskRow, type TodoRowPatch, type TodoTaskRowProps } from './TodoTaskRow';

/**
 * Words typed into a row are never lost: not by Escape, by leaving the field, the window or the page, by quitting, nor
 * by a save that was refused. The details field stands for the real editor and, like it, hands its words over late: on
 * blur, on a flush of the workspace, and when it goes away.
 */
vi.mock('../../components/ui/RichTextEditor', async () => {
  const { useEffect, useRef } = await import('react');
  const { registerBeforeFlushHook } = await import('../../lib/pendingSaveFlush');
  return {
    RichTextEditor: ({ value, onChange, editable }: { value?: string; onChange?: (p: unknown) => void; editable?: boolean }) => {
      const pending = useRef<string | null>(null);
      const emit = useRef(onChange);
      emit.current = onChange;
      const flush = useRef(() => {
        if (pending.current === null) return;
        const text = pending.current;
        pending.current = null;
        if (text === 'IMAGE') {
          emit.current?.({ doc: { type: 'doc', content: [{ type: 'image', attrs: { src: 'cadence-attachment://a', attachmentId: 'a' } }] }, plainText: '' });
          return;
        }
        emit.current?.({ doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, plainText: text });
      });
      useEffect(() => {
        const off = registerBeforeFlushHook(() => flush.current(), 'editor');
        return () => {
          off();
          flush.current();
        };
      }, []);
      if (editable === false) return <div>{value}</div>;
      return (
        <textarea
          aria-label="Details"
          defaultValue={value?.startsWith('{') ? JSON.parse(value).content[0].content?.[0].text : value}
          onChange={(e) => {
            pending.current = e.target.value;
          }}
          onBlur={() => flush.current()}
        />
      );
    },
  };
});

const TS = '2026-01-01T00:00:00.000Z';
const group = { id: 'g1', name: 'Inbox', sortOrder: 0, createdAt: TS } as TodoGroup;
const base: TodoItem = {
  id: 't1',
  groupId: 'g1',
  title: 'Water the plants',
  status: 'todo',
  done: false,
  body: 'first body',
  bodyFormat: 'markdown',
  bodyPlainText: 'first body',
  sortOrder: 0,
  createdAt: TS,
  updatedAt: TS,
};
const noop = () => {};

/** The task as the store holds it; `refuse` stands for a store that takes no changes. */
let stored: TodoItem;
let refuse = false;
/** The task was deleted elsewhere. */
let gone = false;
let writes: Array<{ patch: TodoRowPatch; quiet: boolean }>;

function setup() {
  const save = (_id: string, patch: TodoRowPatch, quiet: boolean) => {
    if (refuse) return false;
    writes.push({ patch, quiet });
    // The real reducer: it has its own idea of what an undefined field means.
    stored = updateTodoItem({ ...emptyData(), todoGroups: [group], todoItems: [stored] }, stored.id, patch).todoItems[0]!;
    return true;
  };
  const row = (over: Partial<TodoTaskRowProps> = {}) => (
    <TodoTaskRow
      item={stored}
      groups={[group]}
      compact={false}
      aiEnabled={false}
      allowDrag={false}
      isDragSrc={false}
      isDropTgt={false}
      attachmentUserId="u"
      onAskAI={noop}
      onBreakDown={noop}
      onPatch={noop}
      onSaveText={save}
      readTodo={() => (gone ? undefined : stored)}
      onToggle={noop}
      onRemove={noop}
      onDragStart={noop}
      onDragOver={noop}
      onDrop={noop}
      onDragEnd={noop}
      {...over}
    />
  );
  const page = (shown: boolean, user = 'u') => (
    <ToastProvider>
      <button type="button">elsewhere</button>
      <ul>{shown ? row({ attachmentUserId: user }) : null}</ul>
    </ToastProvider>
  );
  const view = render(page(true));
  return {
    show: (shown: boolean, user?: string) => view.rerender(page(shown, user)),
    /** The row takes the task as it is stored now, as the page does after every change. */
    sync: () => view.rerender(page(true)),
    unmount: view.unmount,
  };
}

const words = () => ({ title: stored.title, details: plainTextFromBodyFields(stored) });
const title = () => screen.queryByLabelText('Task title') as HTMLInputElement | null;
const details = () => screen.getByLabelText('Details') as HTMLTextAreaElement;
const open = async () => {
  fireEvent.doubleClick(screen.getByRole('button', { name: 'Water the plants', expanded: false }));
  await screen.findByLabelText('Details');
};
const typeTitle = (text: string) => fireEvent.change(title()!, { target: { value: text } });
const typeDetails = (text: string) => {
  details().focus();
  fireEvent.change(details(), { target: { value: text } });
};
const undo = () => fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
const nextTask = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));

beforeEach(() => {
  stored = base;
  refuse = false;
  gone = false;
  writes = [];
});
afterEach(async () => {
  refuse = false;
  cleanup();
  // A row that goes away saves its words a moment later; that belongs to the test that typed them.
  await nextTask();
});

describe('saving', () => {
  it('Enter in the title saves, and focus goes back to the title', async () => {
    setup();
    await open();
    typeTitle('Water all the plants');
    fireEvent.keyDown(title()!, { key: 'Enter' });
    expect(writes).toEqual([{ patch: { title: 'Water all the plants' }, quiet: false }]);
    expect(title()).toBeNull();
    expect(document.activeElement?.className).toContain('todos-row__title');
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])('⌘/Ctrl+Enter from the details saves the words typed a moment ago (%o)', async (mod) => {
    setup();
    await open();
    typeDetails('new body');
    fireEvent.keyDown(details(), { key: 'Enter', ...mod });
    expect(words().details).toBe('new body');
    expect(title()).toBeNull();
  });

  it('a task never loses its title: an empty one is not saved and says why', async () => {
    setup();
    await open();
    typeTitle('  ');
    fireEvent.keyDown(title()!, { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toBe('A task needs a title');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    expect(writes).toEqual([]);
  });

  it('a save that is refused keeps the editor open with the words', async () => {
    setup();
    await open();
    typeTitle('Water all the plants');
    refuse = true;
    fireEvent.keyDown(title()!, { key: 'Enter' });
    expect(title()!.value).toBe('Water all the plants');
    refuse = false;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(stored.title).toBe('Water all the plants');
  });

  it('the Enter that ends a composition (Japanese, Chinese) does not save', async () => {
    setup();
    await open();
    typeTitle('水');
    fireEvent.keyDown(title()!, { key: 'Enter', isComposing: true });
    expect(title()).not.toBeNull();
  });
});

describe('Escape and Cancel', () => {
  it('go back to the task as it was; Undo opens the editor again with title and details', async () => {
    setup();
    await open();
    typeTitle('Water all the plants');
    typeDetails('half a sentence');
    fireEvent.keyDown(details(), { key: 'Escape' });
    expect(title()).toBeNull();
    expect(stored).toEqual(base);
    undo();
    expect(title()!.value).toBe('Water all the plants');
    expect(details().value).toBe('half a sentence');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(words()).toEqual({ title: 'Water all the plants', details: 'half a sentence' });
  });

  it('⌘Z on the title does the same', async () => {
    setup();
    await open();
    typeTitle('Water all the plants');
    fireEvent.keyDown(title()!, { key: 'Escape' });
    fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true });
    expect(title()!.value).toBe('Water all the plants');
  });

  it('offer no Undo when nothing was typed', async () => {
    setup();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Changes discarded')).toBeNull();
    expect(writes).toEqual([]);
  });

  it('Undo after another edit was begun keeps the words of both', async () => {
    setup();
    await open();
    typeTitle('First words');
    fireEvent.keyDown(title()!, { key: 'Escape' });
    await open();
    typeTitle('Second words');
    undo();
    expect(title()!.value).toBe('First words');
    undo();
    expect(title()!.value).toBe('Second words');
  });

  it('Undo when the row has left the page writes the words into the task', async () => {
    const page = setup();
    await open();
    typeTitle('Water all the plants');
    fireEvent.keyDown(title()!, { key: 'Escape' });
    page.show(false);
    await nextTask();
    undo();
    expect(stored.title).toBe('Water all the plants');
  });

  it('an Escape that a popup in the details took for itself does not close the editor', async () => {
    setup();
    await open();
    details().addEventListener('keydown', (e) => e.preventDefault());
    fireEvent.keyDown(details(), { key: 'Escape' });
    expect(title()).not.toBeNull();
  });
});

describe('leaving the field, the window, the page', () => {
  it('a click elsewhere keeps the editor open', async () => {
    setup();
    await open();
    typeTitle('Water all the plants');
    const elsewhere = screen.getByRole('button', { name: 'elsewhere' });
    fireEvent.mouseDown(elsewhere);
    elsewhere.focus();
    fireEvent.click(elsewhere);
    expect(title()!.value).toBe('Water all the plants');
  });

  it('a flush of the workspace (another window, ⌘S, lock, quit) takes the words along and leaves the editor open', async () => {
    const page = setup();
    await open();
    typeTitle('Water all the plants');
    typeDetails('half a sentence');
    await act(async () => expect(await runBeforeFlushHooksReporting()).toEqual({ unsaved: 0 }));
    expect(words()).toEqual({ title: 'Water all the plants', details: 'half a sentence' });
    expect(writes).toHaveLength(1);
    expect(writes[0]!.quiet).toBe(true);
    page.sync();
    expect(title()!.value).toBe('Water all the plants');
    // Nothing new: the next flush writes nothing.
    await act(async () => void (await runBeforeFlushHooksReporting()));
    expect(writes).toHaveLength(1);
  });

  it('Escape after such a flush still goes back to the task as it was, and Undo to the words', async () => {
    const page = setup();
    await open();
    typeTitle('Water all the plants');
    typeDetails('half a sentence');
    await act(async () => void (await runBeforeFlushHooksReporting()));
    page.sync();
    fireEvent.keyDown(title()!, { key: 'Escape' });
    expect(stored).toMatchObject({ title: base.title, body: base.body, bodyFormat: base.bodyFormat });
    page.sync();
    undo();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(words()).toEqual({ title: 'Water all the plants', details: 'half a sentence' });
  });

  it('words that could not be written are reported, so a sign-out or quit does not go on as if they were', async () => {
    setup();
    await open();
    typeTitle('Water all the plants');
    refuse = true;
    await act(async () => expect(await runBeforeFlushHooksReporting()).toEqual({ unsaved: 1 }));
    expect(title()!.value).toBe('Water all the plants');
  });

  it.each(['pagehide', 'beforeunload'])('closing the window (%s) writes the words at once', async (event) => {
    setup();
    await open();
    typeTitle('Water all the plants');
    typeDetails('half a sentence');
    act(() => void window.dispatchEvent(new Event(event)));
    expect(words()).toEqual({ title: 'Water all the plants', details: 'half a sentence' });
  });

  it('a row that leaves the page saves its words and says so, with Undo', async () => {
    const page = setup();
    await open();
    typeTitle('Water all the plants');
    typeDetails('half a sentence');
    page.show(false);
    await nextTask();
    expect(words()).toEqual({ title: 'Water all the plants', details: 'half a sentence' });
    expect(screen.getByText('Your changes to the task were saved')).toBeTruthy();
    undo();
    expect(stored).toMatchObject({ title: base.title, body: base.body });
  });

  it('leaving the page altogether saves them too', async () => {
    const page = setup();
    await open();
    typeDetails('half a sentence');
    page.unmount();
    await nextTask();
    expect(words().details).toBe('half a sentence');
  });

  it('when that is refused, the words wait and the editor opens with them the next time', async () => {
    const page = setup();
    await open();
    typeTitle('Water all the plants');
    refuse = true;
    page.show(false);
    await nextTask();
    refuse = false;
    page.show(true);
    expect(title()!.value).toBe('Water all the plants');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  });
});

describe('the task is changed somewhere else while its editor is open', () => {
  const flush = () => act(async () => void (await runBeforeFlushHooksReporting()));
  const elsewhere = (page: ReturnType<typeof setup>, patch: Partial<TodoItem>) => {
    stored = { ...stored, ...patch };
    page.sync();
  };
  const theirs = { title: 'Water the garden', body: 'their text', bodyFormat: 'markdown' as const, bodyPlainText: 'their text' };

  it('Cancel after a flush leaves the newer words alone, and Undo brings mine back to the editor only', async () => {
    const page = setup();
    await open();
    typeTitle('Mine');
    typeDetails('my text');
    await flush();
    elsewhere(page, theirs);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(words()).toEqual({ title: 'Water the garden', details: 'their text' });
    undo();
    expect(title()!.value).toBe('Mine');
    expect(words()).toEqual({ title: 'Water the garden', details: 'their text' });
  });

  it('Save writes the words on the screen, also when a flush had written them before', async () => {
    const page = setup();
    await open();
    typeTitle('Mine');
    typeDetails('my text');
    await flush();
    elsewhere(page, theirs);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(words()).toEqual({ title: 'Mine', details: 'my text' });
  });

  it('Save of one field keeps the newer words of the other', async () => {
    const page = setup();
    await open();
    typeTitle('Mine');
    elsewhere(page, theirs);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(words()).toEqual({ title: 'Mine', details: 'their text' });
  });

  it('a flush does not put more typing over newer words; it reports them, and the editor keeps them', async () => {
    const page = setup();
    await open();
    typeDetails('my text');
    await flush();
    elsewhere(page, theirs);
    typeDetails('my text, longer');
    await act(async () => expect(await runBeforeFlushHooksReporting()).toEqual({ unsaved: 1 }));
    expect(words().details).toBe('their text');
    expect(details().value).toBe('my text, longer');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(words().details).toBe('my text, longer');
  });

  it('Undo of words saved on leaving the page does not touch what was changed since', async () => {
    const page = setup();
    await open();
    typeTitle('Mine');
    page.show(false);
    await nextTask();
    stored = { ...stored, title: 'Renamed in Planning' };
    undo();
    expect(stored.title).toBe('Renamed in Planning');
  });

  it('a task deleted with its row, and brought back, opens with the words', async () => {
    const page = setup();
    await open();
    typeTitle('Mine');
    gone = true;
    page.show(false);
    await nextTask();
    gone = false;
    page.show(true);
    expect(title()!.value).toBe('Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(stored.title).toBe('Mine');
  });

  it('a task deleted meanwhile is not written, and the editor keeps the words', async () => {
    setup();
    await open();
    typeTitle('Mine');
    gone = true;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(writes).toEqual([]);
    expect(title()!.value).toBe('Mine');
    gone = false;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  });
});

describe('the details go back exactly as they were stored', () => {
  const bodyOf = (t: TodoItem) => ({ body: t.body, bodyFormat: t.bodyFormat, bodyPlainText: t.bodyPlainText });
  const cases: Array<[string, Partial<TodoItem>]> = [
    ['markdown without plain text', { body: 'old text', bodyFormat: 'markdown', bodyPlainText: undefined }],
    ['a legacy body without a format', { body: 'old text', bodyFormat: undefined, bodyPlainText: undefined }],
    ['no details', { body: undefined, bodyFormat: undefined, bodyPlainText: undefined }],
  ];

  it.each(cases)('%s: Cancel after a flush', async (_name, body) => {
    stored = { ...base, ...body };
    const page = setup();
    await open();
    typeDetails('cancelled words');
    await act(async () => void (await runBeforeFlushHooksReporting()));
    expect(words().details).toBe('cancelled words');
    page.sync();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(bodyOf(stored)).toEqual(bodyOf({ ...base, ...body }));
  });

  it.each(cases)('%s: Undo after leaving the page', async (_name, body) => {
    stored = { ...base, ...body };
    const page = setup();
    await open();
    typeDetails('cancelled words');
    page.show(false);
    await nextTask();
    expect(words().details).toBe('cancelled words');
    undo();
    expect(bodyOf(stored)).toEqual(bodyOf({ ...base, ...body }));
  });

  it('text replaced by a picture alone settles after one write, so a sign-out can go on', async () => {
    setup();
    await open();
    typeDetails('IMAGE');
    for (let i = 0; i < 3; i += 1) await act(async () => expect(await runBeforeFlushHooksReporting()).toEqual({ unsaved: 0 }));
    expect(writes).toHaveLength(1);
    expect(stored.body).toContain('image');
    expect(stored.bodyPlainText).toBeUndefined();
  });
});

describe('whose words they are', () => {
  it('words that wait for a row never open in another account that has a task with the same id', async () => {
    const page = setup();
    await open();
    typeTitle('Mine');
    refuse = true;
    page.show(false);
    await nextTask();
    refuse = false;
    page.show(true, 'someone-else');
    expect(title()).toBeNull();
    await act(async () => void (await runBeforeFlushHooksReporting()));
    expect(stored.title).toBe(base.title);
    page.show(false);
    page.show(true);
    expect(title()!.value).toBe('Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('the lock screen shows no toast about them', async () => {
    const page = setup();
    await open();
    typeTitle('Mine');
    const lock = document.createElement('div');
    lock.className = 'auth-screen';
    document.body.append(lock);
    page.show(false);
    await nextTask();
    lock.remove();
    expect(stored.title).toBe('Mine');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});
