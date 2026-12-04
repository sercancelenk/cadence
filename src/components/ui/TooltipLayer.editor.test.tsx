import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { Editor, type JSONContent } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRichTextExtensions } from '../../lib/richTextEditorExtensions';
import { StructuredTextEditor } from './StructuredTextEditor';
import { TooltipLayer } from './TooltipLayer';
import { TOOLTIP_SHOW_DELAY_MS, TOOLTIP_STASH_ATTR } from './tooltipController';

/**
 * Proves the global tooltip layer never mutates the DOM of a REAL Tiptap editor (the app's own extensions),
 * editable or not. The editor observes its own DOM; a stashed `title` or a temporary aria attribute inside it
 * could be read back into a note.
 */

const CONTENT: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'see ' },
        {
          type: 'text',
          text: 'the docs',
          marks: [{ type: 'link', attrs: { href: 'https://example.com/docs' } }],
        },
      ],
    },
    {
      type: 'image',
      attrs: { src: 'https://example.com/a.png', alt: 'Alt text', title: 'Image tip' },
    },
    { type: 'paragraph', content: [{ type: 'text', text: 'tail' }] },
  ],
};

const IMAGE_TITLE = 'Image tip';
const LINK_TITLE = 'Link tip';

let editor: Editor | null = null;
let host: HTMLElement | null = null;
let restoreRange: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  editor?.destroy();
  editor = null;
  host?.remove();
  host = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreRange?.();
  restoreRange = null;
});

const bubble = () => document.querySelector('[role="tooltip"]');
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const flushObservers = () => act(async () => void (await Promise.resolve()));
const stashedCount = () => document.querySelectorAll(`[${TOOLTIP_STASH_ATTR}]`).length;

function mountEditor(editable: boolean) {
  host = document.createElement('div');
  document.body.appendChild(host);
  editor = new Editor({
    element: host,
    extensions: createRichTextExtensions(),
    content: CONTENT,
    editable,
  });
  return { editor, host };
}

describe.each([true, false])('real Tiptap editor with the tooltip layer (editable: %s)', (editable) => {
  it('never mutates titled elements inside the editor on hover', async () => {
    render(<TooltipLayer />);
    const { editor: ed, host: root } = mountEditor(editable);
    await flushObservers();

    const img = root.querySelector<HTMLImageElement>('img');
    const wrapper = root.querySelector<HTMLElement>('.rich-editor-image-wrap');
    const link = root.querySelector<HTMLAnchorElement>('a[href]');
    if (!img || !wrapper || !link) throw new Error('editor DOM is missing the image or the link');
    expect(img.getAttribute('title')).toBe(IMAGE_TITLE);

    // The link mark has no title attribute in the schema; give the rendered anchor one like a pasted page would.
    link.setAttribute('title', LINK_TITLE);
    await flushObservers();
    expect(link.getAttribute('title')).toBe(LINK_TITLE);

    let docChanging = 0;
    ed.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) docChanging += 1;
    });
    const jsonBefore = ed.getJSON();
    const htmlBefore = ed.getHTML();
    const domBefore = root.innerHTML;
    const titles = new Map<Element, string>([
      [img, IMAGE_TITLE],
      [link, LINK_TITLE],
    ]);

    for (const target of [img, link, wrapper, root.querySelector('.ProseMirror') as Element]) {
      fireEvent.pointerOver(target, { pointerType: 'mouse' });
      advance(TOOLTIP_SHOW_DELAY_MS * 3);
      await flushObservers();

      expect(bubble()).toBeNull();
      expect(stashedCount()).toBe(0);
      expect(document.querySelectorAll('[aria-description]')).toHaveLength(0);
      expect(img.hasAttribute('aria-label')).toBe(false);
      expect(link.hasAttribute('aria-label')).toBe(false);
      for (const [el, title] of titles) expect(el.getAttribute('title')).toBe(title);
    }

    // Keyboard-style hover leave, too.
    fireEvent.pointerOver(document.body, { pointerType: 'mouse' });
    advance(TOOLTIP_SHOW_DELAY_MS);
    await flushObservers();

    expect(root.innerHTML).toBe(domBefore);
    expect(docChanging).toBe(0);
    expect(ed.getJSON()).toEqual(jsonBefore);
    expect(ed.getHTML()).toBe(htmlBefore);
    expect(img.getAttribute('title')).toBe(IMAGE_TITLE);
    expect(bubble()).toBeNull();
  });

  it('still shows the tooltip for a titled button outside the editor and leaves the doc unchanged', async () => {
    render(
      <>
        <TooltipLayer />
        <button title="Bold">B</button>
      </>,
    );
    const { editor: ed, host: root } = mountEditor(editable);
    await flushObservers();
    const button = document.querySelector('button') as HTMLButtonElement;

    let docChanging = 0;
    ed.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) docChanging += 1;
    });
    const jsonBefore = ed.getJSON();
    const htmlBefore = ed.getHTML();
    const domBefore = root.innerHTML;

    fireEvent.pointerOver(button, { pointerType: 'mouse' });
    advance(TOOLTIP_SHOW_DELAY_MS);
    await flushObservers();
    expect(bubble()?.textContent).toBe('Bold');
    expect(button.getAttribute(TOOLTIP_STASH_ATTR)).toBe('Bold');
    expect(button.getAttribute('title')).toBe('');
    expect(docChanging).toBe(0);
    expect(ed.getJSON()).toEqual(jsonBefore);
    expect(ed.getHTML()).toBe(htmlBefore);
    expect(root.innerHTML).toBe(domBefore);

    fireEvent.pointerOver(root.querySelector('img') as Element, { pointerType: 'mouse' });
    await flushObservers();
    expect(bubble()).toBeNull();
    expect(button.getAttribute('title')).toBe('Bold');
    expect(stashedCount()).toBe(0);
    expect(docChanging).toBe(0);
    expect(ed.getJSON()).toEqual(jsonBefore);
    expect(ed.getHTML()).toBe(htmlBefore);
    expect(root.innerHTML).toBe(domBefore);
  });
});

describe('real CodeMirror structured text editor with the tooltip layer', () => {
  it('never mutates a titled element inside the CodeMirror content on hover or keyboard focus', async () => {
    const onChange = vi.fn();
    // jsdom has no ResizeObserver; the editor only uses it to re-measure.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    // ...and no layout on Range, which CodeMirror's measure pass reads.
    const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
    const rangeProto = Range.prototype as unknown as Record<string, unknown>;
    const rangeOriginals = { rects: rangeProto.getClientRects, box: rangeProto.getBoundingClientRect };
    rangeProto.getClientRects = () => [] as unknown as DOMRectList;
    rangeProto.getBoundingClientRect = () => rect as DOMRect;
    restoreRange = () => {
      rangeProto.getClientRects = rangeOriginals.rects;
      rangeProto.getBoundingClientRect = rangeOriginals.box;
    };
    render(
      <>
        <TooltipLayer />
        <StructuredTextEditor value={'{"a": 1}'} language="json" onChange={onChange} onChangeDebounceMs={0} />
      </>,
    );
    await flushObservers();
    const content = document.querySelector<HTMLElement>('.cm-content');
    if (!content) throw new Error('CodeMirror content not mounted');
    expect(content.getAttribute('contenteditable')).toBe('true');
    // CodeMirror renders no titled element of its own and discards foreign child nodes, so title its editable
    // root (a real `[contenteditable]` host); it is also the element that receives keyboard focus.
    const titled = content;
    titled.setAttribute('title', 'Inside CM');
    await flushObservers();
    advance(10);
    onChange.mockClear();
    expect(titled.isConnected).toBe(true);
    const domBefore = content.innerHTML;
    const records: MutationRecord[] = [];
    const mo = new MutationObserver((r) => records.push(...r));
    mo.observe(content, { attributes: true, childList: true, subtree: true, characterData: true });

    fireEvent.pointerOver(titled, { pointerType: 'mouse' });
    advance(TOOLTIP_SHOW_DELAY_MS * 2);
    vi.spyOn(titled, 'matches').mockImplementation((sel: string) => sel === ':focus-visible');
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.focusIn(titled);
    await flushObservers();
    records.push(...mo.takeRecords());
    mo.disconnect();

    expect(bubble()).toBeNull();
    expect(stashedCount()).toBe(0);
    expect(titled.getAttribute('title')).toBe('Inside CM');
    expect(titled.isConnected).toBe(true);
    expect(content.innerHTML).toBe(domBefore);
    // CodeMirror may re-render its own children around the foreign node; the tooltip layer must write no attribute.
    expect(records.filter((r) => r.type === 'attributes')).toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
  });
});
