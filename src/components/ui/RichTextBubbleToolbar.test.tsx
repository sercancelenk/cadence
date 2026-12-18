/**
 * The selection bubble is moved out of React's tree by tippy (to the node its
 * `appendTo` returns). React only delivers events that reach its root
 * container, so a menu moved into `document.body` showed its buttons while
 * every click on them did nothing — "Task" never created a task.
 *
 * Tippy needs layout jsdom lacks, so `BubbleMenu` is replaced by a stand-in
 * that does what tippy does with the content: append it to `appendTo()`.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tiptap/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tiptap/react')>();
  function BubbleMenu({ children, tippyOptions }: { children?: ReactNode; tippyOptions?: { appendTo?: unknown } }) {
    const ref = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
      const el = ref.current;
      const appendTo = tippyOptions?.appendTo;
      if (!el || typeof appendTo !== 'function') return;
      const host = (appendTo as (ref: Element) => Element)(el);
      const popper = document.createElement('div');
      popper.setAttribute('data-tippy-root', '');
      popper.appendChild(el);
      host.appendChild(popper);
      return () => popper.remove();
    }, [tippyOptions]);
    return (
      <div ref={ref} className="rich-bubble-menu">
        {children}
      </div>
    );
  }
  return { ...actual, BubbleMenu };
});

import { RichTextEditor } from './RichTextEditor';

afterEach(() => cleanup());

const PM = JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Buy milk tomorrow' }] }],
});

type TiptapDom = HTMLElement & {
  editor: {
    chain: () => { focus: () => { setTextSelection: (r: { from: number; to: number }) => { run: () => boolean } } };
    isActive: (name: string) => boolean;
  };
};

async function mountWithSelection(onCreateTaskFromSelection: (title: string) => void) {
  const view = render(
    <RichTextEditor
      value={PM}
      valueFormat="prosemirror"
      onChange={() => {}}
      onCreateTaskFromSelection={onCreateTaskFromSelection}
    />,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  const dom = view.container.querySelector('.ProseMirror') as TiptapDom;
  await act(async () => {
    dom.editor.chain().focus().setTextSelection({ from: 1, to: 9 }).run();
  });
  return { view, dom };
}

function press(el: Element) {
  fireEvent.pointerDown(el);
  fireEvent.mouseDown(el);
  fireEvent.pointerUp(el);
  fireEvent.mouseUp(el);
  fireEvent.click(el);
}

describe('selection bubble', () => {
  it('is mounted inside the React root, not loose in document.body', async () => {
    const { view } = await mountWithSelection(() => {});
    const btn = document.querySelector('[aria-label="Create task from selection"]');
    expect(btn).not.toBeNull();
    expect(view.container.contains(btn)).toBe(true);
  });

  it('Task creates a task from the selected text', async () => {
    const onCreate = vi.fn();
    await mountWithSelection(onCreate);
    const btn = document.querySelector('[aria-label="Create task from selection"]')!;
    await act(async () => press(btn));
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith('Buy milk');
  });

  it('formatting buttons in the bubble apply to the selection', async () => {
    const { dom } = await mountWithSelection(() => {});
    const bold = document.querySelector('.rich-bubble-menu__btn[title="Bold"]')!;
    await act(async () => press(bold));
    expect(dom.editor.isActive('bold')).toBe(true);
  });
});
