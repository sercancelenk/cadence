import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui/Toast';
import { RichTextEditor } from '../../components/ui/RichTextEditor';
import { updateTodoItem } from '../../core/actions';
import { emptyData } from '../../core/model';
import { plainTextFromBodyFields } from '../../lib/richTextBody';
import type { TodoGroup, TodoItem } from '../../model';
import { TodoTaskRow, type TodoRowPatch } from './TodoTaskRow';

/**
 * Escape in the details of an open task, with the REAL editor: ProseMirror marks every Escape as handled, which a
 * stand-in does not show. The selection bubble needs layout that jsdom does not have.
 */
vi.mock('../../components/ui/RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));

const TS = '2026-01-01T00:00:00.000Z';
const group = { id: 'g1', name: 'Inbox', sortOrder: 0, createdAt: TS } as TodoGroup;
const base: TodoItem = {
  id: 't1',
  groupId: 'g1',
  title: 'Water the plants',
  status: 'todo',
  done: false,
  body: 'first **body**',
  bodyFormat: 'markdown',
  bodyPlainText: 'first body',
  sortOrder: 0,
  createdAt: TS,
  updatedAt: TS,
};
const noop = () => {};
let stored: TodoItem;
let writes = 0;

const save = (_id: string, patch: TodoRowPatch) => {
  writes += 1;
  stored = updateTodoItem({ ...emptyData(), todoGroups: [group], todoItems: [stored] }, 't1', patch).todoItems[0]!;
  return true;
};

type ProseDom = HTMLElement & { editor: { commands: { insertContent: (c: string) => boolean; focus: (at?: string) => boolean } } };
const prose = () => document.querySelector<ProseDom>('.ProseMirror')!;
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const type = (text: string) =>
  act(() => {
    prose().editor.commands.focus('end');
    prose().editor.commands.insertContent(text);
  });
const escape = (at: Element = prose(), init: object = {}) => fireEvent.keyDown(at, { key: 'Escape', keyCode: 27, ...init });
const editing = () => screen.queryByLabelText('Task title') !== null;

async function open(outside = noop) {
  stored = base;
  writes = 0;
  render(
    <ToastProvider>
      <div onKeyDown={outside}>
        <ul>
          <TodoTaskRow
            item={base}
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
            readTodo={() => stored}
            onToggle={noop}
            onRemove={noop}
            onDragStart={noop}
            onDragOver={noop}
            onDrop={noop}
            onDragEnd={noop}
          />
        </ul>
      </div>
    </ToastProvider>,
  );
  fireEvent.doubleClick(screen.getByRole('button', { name: 'Water the plants', expanded: false }));
  await waitFor(() => expect(prose()?.editor).toBeTruthy(), { timeout: 10_000 });
  await settle();
}

afterEach(async () => {
  cleanup();
  await settle(5);
});

describe('Escape while the details are written', () => {
  it('cancels like in the title: the task stays as it was, and Undo brings back the words of a moment ago', async () => {
    const outside = vi.fn();
    await open(outside);
    type(' and more');
    outside.mockClear();
    escape();
    // One key press, one effect.
    expect(outside).not.toHaveBeenCalled();
    await waitFor(() => expect(editing()).toBe(false));
    expect(writes).toBe(0);
    expect(stored).toEqual(base);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(prose()?.textContent).toContain('and more'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(plainTextFromBodyFields(stored)).toBe('first body and more');
  });

  it('that belongs to an input method does nothing', async () => {
    await open();
    type(' and more');
    escape(prose(), { isComposing: true });
    escape(prose(), { keyCode: 229 });
    await settle();
    expect(editing()).toBe(true);
  });

  it('closes find first', async () => {
    await open();
    type(' and more');
    fireEvent.keyDown(prose(), { key: 'f', keyCode: 70, ctrlKey: true });
    expect(screen.getByRole('search')).toBeTruthy();
    escape();
    await waitFor(() => expect(screen.queryByRole('search')).toBeNull());
    expect(editing()).toBe(true);
    escape();
    await waitFor(() => expect(editing()).toBe(false));
  });

  it.each([
    ['link', /^Add link/, 'Link URL'],
    ['image', /^Insert image/, 'Image URL'],
    ['date', /^Insert date/, 'Date'],
  ])('closes the open %s field first, wherever the focus is', async (_name, button, field) => {
    await open();
    type(' and more');
    const show = () => fireEvent.click(document.querySelector('.rich-editor__toolbar')!.querySelectorAll('button')[Array.from(document.querySelectorAll('.rich-editor__toolbar button')).findIndex((b) => button.test(b.getAttribute('title') ?? b.getAttribute('aria-label') ?? ''))]!);
    for (const at of [() => screen.getByLabelText(field), () => prose(), () => document.querySelector('.rich-editor__pop button')!]) {
      show();
      expect(screen.getByLabelText(field)).toBeTruthy();
      escape(at());
      await waitFor(() => expect(screen.queryByLabelText(field)).toBeNull());
      expect(editing()).toBe(true);
    }
    escape();
    await waitFor(() => expect(editing()).toBe(false));
  });

  it('closes the slash menu first; the next one cancels, though the slash is still there', async () => {
    await open();
    type(' /');
    await waitFor(() => expect(document.querySelector('.rich-slash-menu')).toBeTruthy());
    escape();
    await waitFor(() => expect(document.querySelector('.rich-slash-menu')).toBeNull());
    expect(editing()).toBe(true);
    escape();
    await waitFor(() => expect(editing()).toBe(false));
  });
});

describe('an editor without a host for Escape (notes, documents)', () => {
  it('keeps its old behaviour: open fields stay, the event is handled and goes on', async () => {
    const outside = vi.fn();
    render(
      <div onKeyDown={(e) => outside(e.defaultPrevented)}>
        <RichTextEditor value="text" valueFormat="markdown" />
      </div>,
    );
    await waitFor(() => expect(prose()?.editor).toBeTruthy());
    await settle();
    fireEvent.click(Array.from(document.querySelectorAll('.rich-editor__toolbar button')).find((b) => /^Add link/.test(b.getAttribute('title') ?? ''))!);
    escape();
    expect(outside).toHaveBeenLastCalledWith(true);
    expect(screen.getByLabelText('Link URL')).toBeTruthy();
  });
});
