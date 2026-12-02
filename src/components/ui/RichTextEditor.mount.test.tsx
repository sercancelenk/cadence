import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runBeforeFlushHooks } from '../../lib/pendingSaveFlush';
import { RichTextEditor } from './RichTextEditor';

// The selection bubble positions itself with tippy, which needs layout jsdom does not have. Irrelevant to emission.
vi.mock('./RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));

afterEach(() => cleanup());

const PM = (content: unknown[]) => JSON.stringify({ type: 'doc', content });
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

const CASES: Array<[string, string, 'prosemirror' | 'markdown' | 'auto' | undefined]> = [
  ['prosemirror JSON', PM([para('First line'), para('second')]), 'prosemirror'],
  ['empty prosemirror doc', PM([{ type: 'paragraph' }]), 'prosemirror'],
  ['markdown', '# Title\n\n- one\n- two\n\n**bold** text', 'markdown'],
  ['plain text', 'just\nsome lines\n', undefined],
  ['empty string', '', 'auto'],
  [
    'prosemirror with an attachment image',
    PM([para('x'), { type: 'image', attrs: { src: 'cadence-attachment://attachment-new-0001', attachmentId: 'attachment-new-0001', alt: '' } }]),
    'prosemirror',
  ],
  ['prosemirror ending in a list (no trailing paragraph)', PM([{ type: 'bulletList', content: [{ type: 'listItem', content: [para('a')] }] }]), 'prosemirror'],
];

describe('flushing the instant a document opens does not emit a change', () => {
  it.each(CASES)('%s', async (_name, value, format) => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={value} valueFormat={format ?? 'auto'} onChange={onChange} />);
    // A note switch flushes in the same commit that mounts the new editor, before Tiptap's own create event.
    await act(async () => {
      await runBeforeFlushHooks();
    });
    view.unmount();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('opening a document in the editor does not emit a change', () => {
  it.each(CASES)('%s', async (_name, value, format) => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={value} valueFormat={format ?? 'auto'} onChange={onChange} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    // What a note switch does: drain the before-flush hooks, then the old editor unmounts.
    await act(async () => {
      await runBeforeFlushHooks();
    });
    view.unmount();
    expect(onChange).not.toHaveBeenCalled();
  });
});

type TiptapDom = HTMLElement & { editor?: { commands: { insertContent: (c: string) => boolean } } };
const typeInto = (container: HTMLElement, text: string) => {
  const dom = container.querySelector('.ProseMirror') as TiptapDom | null;
  if (!dom?.editor) throw new Error('editor not mounted');
  dom.editor.commands.insertContent(text);
};

describe('a real edit is still emitted', () => {
  it('right after the document opened, when the flush comes before the create event', async () => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={PM([para('First line')])} valueFormat="prosemirror" onChange={onChange} />);
    await act(async () => {
      await runBeforeFlushHooks();
    });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => {
      typeInto(view.container, 'typed ');
      await runBeforeFlushHooks();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0].plainText).toContain('typed');
  });

  it('typed before any flush at all, then flushed by the unmount', async () => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={PM([para('First line')])} valueFormat="prosemirror" onChange={onChange} />);
    await act(async () => {
      typeInto(view.container, 'typed ');
    });
    view.unmount();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0].plainText).toContain('typed');
  });

  it('typed after the editor settled, then flushed by the note switch', async () => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={PM([para('First line')])} valueFormat="prosemirror" onChange={onChange} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
      typeInto(view.container, 'typed ');
    });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => {
      await runBeforeFlushHooks();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

type EdgeEditor = HTMLElement & { editor?: { commands: { insertContent: (c: string) => boolean; undo: () => boolean } } };
const editorOf = (container: HTMLElement) => {
  const e = (container.querySelector('.ProseMirror') as EdgeEditor | null)?.editor;
  if (!e) throw new Error('editor not mounted');
  return e;
};
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

describe('edges of the baseline', () => {
  it('typed before the create event, with no flush: the debounce timer emits it after create', async () => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={PM([para('A')])} valueFormat="prosemirror" onChange={onChange} />);
    await act(async () => {
      editorOf(view.container).commands.insertContent('typed ');
    });
    await wait(900); // past the 600 ms debounce, create event long fired
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0].plainText).toContain('typed');
  });

  it('an edit that was emitted and then undone back to the original is emitted again', async () => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={PM([para('A')])} valueFormat="prosemirror" onChange={onChange} />);
    await wait(50);
    await act(async () => {
      editorOf(view.container).commands.insertContent('typed ');
      await runBeforeFlushHooks();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    await act(async () => {
      editorOf(view.container).commands.undo();
      await runBeforeFlushHooks();
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1]![0].plainText).not.toContain('typed');
  });

  it('typed, flushed before create, then typed again after create: both are emitted', async () => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={PM([para('A')])} valueFormat="prosemirror" onChange={onChange} />);
    await act(async () => {
      editorOf(view.container).commands.insertContent('one ');
      await runBeforeFlushHooks();
    });
    await wait(50);
    await act(async () => {
      editorOf(view.container).commands.insertContent('two ');
      await runBeforeFlushHooks();
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1]![0].plainText).toContain('two');
  });

  it('a read-only document writes nothing when flushed and closed', async () => {
    const onChange = vi.fn();
    const view = render(<RichTextEditor value={'# md\n\ntext'} valueFormat="markdown" editable={false} onChange={onChange} />);
    await act(async () => {
      await runBeforeFlushHooks();
    });
    await wait(50);
    view.unmount();
    expect(onChange).not.toHaveBeenCalled();
  });
});
