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

type TippyProps = { zIndex: number; popperOptions?: { strategy?: 'fixed' | 'absolute' } };
type TippyLike = {
  popper: HTMLElement;
  props: TippyProps;
  setProps: (props: Partial<TippyProps>) => void;
};

vi.mock('@tiptap/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tiptap/react')>();
  function BubbleMenu({
    children,
    tippyOptions,
  }: {
    children?: ReactNode;
    tippyOptions?: {
      appendTo?: unknown;
      zIndex?: number;
      popperOptions?: { strategy?: 'fixed' | 'absolute' };
      onShow?: (instance: TippyLike) => void;
    };
  }) {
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
      // As tippy does: onShow, then the popper's z-index is (re)written from props, and again on
      // every later setProps (the bubble calls it on each editor update).
      // Popper then positions the popper with the strategy from props.
      const props: TippyProps = { zIndex: tippyOptions?.zIndex ?? 9999, popperOptions: tippyOptions?.popperOptions };
      const applyStyles = () => {
        popper.style.zIndex = String(props.zIndex);
        popper.style.position = props.popperOptions?.strategy ?? 'absolute';
      };
      const instance: TippyLike = {
        popper,
        props,
        setProps: (next) => {
          Object.assign(props, next);
          applyStyles();
        },
      };
      tippyOptions?.onShow?.(instance);
      applyStyles();
      instance.setProps({});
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
    isActive: (name: string, attrs?: Record<string, unknown>) => boolean;
    getAttributes: (name: string) => Record<string, unknown>;
  };
};

async function mountWithSelection(
  onCreateTaskFromSelection: (title: string) => void,
  extra: { onAiAction?: (id: string, text: string) => void } = {},
) {
  const view = render(
    <RichTextEditor
      value={PM}
      valueFormat="prosemirror"
      onChange={() => {}}
      onCreateTaskFromSelection={onCreateTaskFromSelection}
      aiEnabled={!!extra.onAiAction}
      onAiAction={extra.onAiAction ? (id, text) => extra.onAiAction?.(id, text) : undefined}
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

function bubbleButton(title: string): Element {
  const btn = document.querySelector(`.rich-bubble-menu__btn[title="${title}"]`);
  if (!btn) throw new Error(`no bubble button titled ${title}`);
  return btn;
}

/**
 * Every control in the selection bubble, pressed the way a user does (pointer, mouse, click on
 * the mounted menu), with its effect checked on the document. A button that renders but whose
 * click never reaches React fails here.
 */
describe('selection bubble: every button works', () => {
  it.each([
    ['Bold', 'bold'],
    ['Italic', 'italic'],
    ['Underline', 'underline'],
    ['Strikethrough', 'strike'],
    ['Highlight', 'highlight'],
    ['Inline code', 'code'],
  ])('%s toggles the %s mark on the selection, and off again', async (title, mark) => {
    const { dom } = await mountWithSelection(() => {});
    expect(dom.editor.isActive(mark)).toBe(false);
    await act(async () => press(bubbleButton(title)));
    expect(dom.editor.isActive(mark)).toBe(true);
    expect(bubbleButton(title).classList.contains('is-active')).toBe(true);
    await act(async () => press(bubbleButton(title)));
    expect(dom.editor.isActive(mark)).toBe(false);
  });

  it('Link opens the URL field; Apply links the selection', async () => {
    const { dom } = await mountWithSelection(() => {});
    await act(async () => press(bubbleButton('Link')));
    const input = document.querySelector('input[aria-label="Link URL"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    fireEvent.change(input, { target: { value: 'example.com' } });
    const apply = Array.from(document.querySelectorAll('.rich-bubble-menu__btn')).find(
      (b) => b.textContent === 'Apply',
    )!;
    await act(async () => press(apply));
    expect(dom.editor.isActive('link')).toBe(true);
    expect(dom.editor.getAttributes('link').href).toBe('https://example.com');
    expect(document.querySelector('input[aria-label="Link URL"]')).toBeNull();
  });

  it('Link: Enter applies, and an unsafe URL is refused with a message', async () => {
    const { dom } = await mountWithSelection(() => {});
    await act(async () => press(bubbleButton('Link')));
    const input = document.querySelector('input[aria-label="Link URL"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'javascript:alert(1)' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(dom.editor.isActive('link')).toBe(false);
    expect(document.querySelector('.rich-bubble-menu__link-error')?.textContent).toMatch(/http\(s\)/);
    fireEvent.change(input, { target: { value: 'https://cadence.test/a' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(dom.editor.getAttributes('link').href).toBe('https://cadence.test/a');
  });

  it('Link: Cancel closes the field without linking; an empty URL removes a link', async () => {
    const { dom } = await mountWithSelection(() => {});
    await act(async () => press(bubbleButton('Link')));
    const cancel = Array.from(document.querySelectorAll('.rich-bubble-menu__btn')).find(
      (b) => b.textContent === 'Cancel',
    )!;
    await act(async () => press(cancel));
    expect(document.querySelector('input[aria-label="Link URL"]')).toBeNull();
    expect(dom.editor.isActive('link')).toBe(false);

    await act(async () => {
      dom.editor.chain().focus().setTextSelection({ from: 1, to: 9 }).run();
    });
    await act(async () => press(bubbleButton('Link')));
    let input = document.querySelector('input[aria-label="Link URL"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://cadence.test' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(dom.editor.isActive('link')).toBe(true);

    await act(async () => {
      dom.editor.chain().focus().setTextSelection({ from: 1, to: 9 }).run();
    });
    await act(async () => press(bubbleButton('Link')));
    input = document.querySelector('input[aria-label="Link URL"]') as HTMLInputElement;
    expect(input.value).toBe('https://cadence.test');
    fireEvent.change(input, { target: { value: '' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(dom.editor.isActive('link')).toBe(false);
  });

  it('AI opens its menu and picking an action sends it with the selected text', async () => {
    const onAi = vi.fn();
    await mountWithSelection(() => {}, { onAiAction: onAi });
    const ai = document.querySelector('.rich-bubble-menu [aria-label="AI actions"][aria-haspopup="menu"]')!;
    expect(ai).not.toBeNull();
    await act(async () => press(ai));
    const items = document.querySelectorAll('.ai-menu__item');
    expect(items.length).toBeGreaterThan(0);
    await act(async () => press(items[0]!));
    expect(onAi).toHaveBeenCalledTimes(1);
    const [id, text] = onAi.mock.calls[0] as [string, string];
    expect(typeof id).toBe('string');
    expect(id.length).toBeGreaterThan(0);
    expect(text).toBe('Buy milk');
    expect(document.querySelectorAll('.ai-menu__item').length).toBe(0);
  });
});

describe('selection bubble inside a dialog', () => {
  it('is layered above the dialog backdrop so it can be seen and clicked (quick add New note)', async () => {
    const backdrop = document.createElement('div');
    backdrop.className = 'quick-add-backdrop';
    backdrop.style.position = 'fixed';
    backdrop.style.zIndex = '90';
    document.body.appendChild(backdrop);
    try {
      render(
        <RichTextEditor value={PM} valueFormat="prosemirror" onChange={() => {}} onCreateTaskFromSelection={() => {}} />,
        { container: backdrop },
      );
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      const dom = backdrop.querySelector('.ProseMirror') as TiptapDom;
      await act(async () => {
        dom.editor.chain().focus().setTextSelection({ from: 1, to: 9 }).run();
      });
      const popper = document.querySelector('[data-tippy-root]') as HTMLElement;
      expect(popper).not.toBeNull();
      expect(Number(popper.style.zIndex)).toBeGreaterThan(90);
      await act(async () => press(bubbleButton('Bold')));
      expect(dom.editor.isActive('bold')).toBe(true);
    } finally {
      cleanup();
      backdrop.remove();
    }
  });
});

describe('selection bubble positioning', () => {
  async function showBubbleIn(container: HTMLElement) {
    render(
      <RichTextEditor value={PM} valueFormat="prosemirror" onChange={() => {}} onCreateTaskFromSelection={() => {}} />,
      { container },
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const dom = container.querySelector('.ProseMirror') as TiptapDom;
    await act(async () => {
      dom.editor.chain().focus().setTextSelection({ from: 1, to: 9 }).run();
    });
    return document.querySelector('[data-tippy-root]') as HTMLElement;
  }

  it('measures against a scrolling modal it is mounted in, so it stays on the selection', async () => {
    const backdrop = document.createElement('div');
    backdrop.className = 'app-modal-backdrop';
    backdrop.style.position = 'fixed';
    backdrop.style.overflowY = 'auto';
    document.body.appendChild(backdrop);
    try {
      const popper = await showBubbleIn(backdrop);
      expect(popper.parentElement).toBe(backdrop);
      expect(popper.style.position).toBe('absolute');
      await act(async () => press(bubbleButton('Bold')));
      expect((backdrop.querySelector('.ProseMirror') as TiptapDom).editor.isActive('bold')).toBe(true);
    } finally {
      cleanup();
      backdrop.remove();
    }
  });

  it('stays fixed to the viewport on an ordinary page', async () => {
    const root = document.createElement('div');
    root.id = 'root';
    document.body.appendChild(root);
    try {
      const popper = await showBubbleIn(root);
      expect(popper.parentElement).toBe(root);
      expect(popper.style.position).toBe('fixed');
    } finally {
      cleanup();
      root.remove();
    }
  });
});
