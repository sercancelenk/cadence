import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileModePreview } from './FileModePreview';

afterEach(cleanup);

function preview(md: string): HTMLElement {
  const { container } = render(<FileModePreview value={md} />);
  return container;
}

const DATA_PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('FileModePreview: HTML inside Markdown', () => {
  it('renders a README-style centred block as elements, not as tag text', () => {
    const el = preview('<div align="center">\n\n# Cadence\n\nLocal-first <b>notes</b>.\n\n</div>\n');
    const div = el.querySelector('div.md-prose > div');
    expect(div?.getAttribute('align')).toBe('center');
    expect(div?.querySelector('h1')?.textContent).toBe('Cadence');
    expect(div?.querySelector('b')?.textContent).toBe('notes');
    expect(el.textContent).not.toMatch(/<div|<\/div>|<b>/);
  });

  it('keeps tables, details/summary and image width/height', () => {
    const el = preview(
      `<details open><summary>More</summary>\n\nHidden **text**\n\n</details>\n\n<table><tr><td colspan="2" align="right">cell</td></tr></table>\n\n<img src="${DATA_PNG}" alt="logo" width="120" height="40">\n`,
    );
    expect(el.querySelector('details')?.hasAttribute('open')).toBe(true);
    expect(el.querySelector('summary')?.textContent).toBe('More');
    const td = el.querySelector('table td');
    expect(td?.getAttribute('colspan')).toBe('2');
    // react-markdown turns a cell's `align` into text-align itself (not a style from the file).
    expect((td as HTMLElement | null)?.style.textAlign).toBe('right');
    const img = el.querySelector('img');
    expect(img?.getAttribute('src')).toBe(DATA_PNG);
    expect(img?.getAttribute('width')).toBe('120');
    expect(img?.getAttribute('height')).toBe('40');
  });

  it('neutralises scripts, handlers, frames, styles, base/meta and svg', () => {
    const el = preview(
      [
        '<script>window.__pwned = 1</script>',
        '<img src="x" onerror="window.__pwned = 2" alt="broken">',
        '<iframe src="https://evil.example/"></iframe>',
        '<style>body { display: none }</style>',
        '<svg onload="window.__pwned = 3"><circle r="5"/></svg>',
        '<base href="https://evil.example/">',
        '<meta http-equiv="refresh" content="0;url=https://evil.example/">',
        '<object data="https://evil.example/x.swf"></object><embed src="https://evil.example/y">',
        '<form action="https://evil.example/"><input type="text" name="q"><button>Go</button></form>',
        '<p style="position:fixed" class="app-shell" id="root" onclick="alert(1)">styled</p>',
      ].join('\n\n'),
    );
    const html = el.innerHTML;
    for (const tag of ['script', 'iframe', 'style', 'svg', 'base', 'meta', 'object', 'embed', 'form', 'button']) {
      expect(el.querySelector(tag), tag).toBeNull();
    }
    expect(html).not.toMatch(/onerror|onload|onclick|evil\.example|display: none|__pwned/);
    const p = [...el.querySelectorAll('p')].find((n) => n.textContent === 'styled');
    expect(p?.getAttribute('style')).toBeNull();
    expect(p?.getAttribute('class')).toBeNull();
    // Ids only with the prefix, so they never match one of the app's own.
    expect(p?.getAttribute('id')).toBe('user-content-root');
    // A text field is dropped, not turned into a check box.
    expect(el.querySelector('input')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('loads no remote or disk image from raw HTML: src, srcset and picture/source all fall back to alt text', () => {
    const el = preview(
      [
        '<img src="https://tracker.example/p.png" alt="remote">',
        '<img srcset="https://tracker.example/a.png 1x, https://tracker.example/b.png 2x" alt="by srcset">',
        '<img src="file:///etc/x.png" alt="disk">',
        '<img src="./local.png" alt="relative">',
        '<picture><source srcset="https://tracker.example/c.png"><img src="https://tracker.example/d.png" alt="picture"></picture>',
        `<img src="${DATA_PNG}" alt="inline">`,
      ].join('\n\n'),
    );
    const imgs = [...el.querySelectorAll('img')];
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual([DATA_PNG]);
    expect(imgs.some((i) => i.hasAttribute('srcset'))).toBe(false);
    expect(el.querySelector('source')).toBeNull();
    expect(el.innerHTML).not.toMatch(/tracker\.example|file:\/\/|local\.png/);
    for (const alt of ['remote', 'by srcset', 'disk', 'relative', 'picture']) expect(el.textContent).toContain(alt);
  });

  it('links keep the protocol filter and open through the safe path', () => {
    const el = preview(
      [
        '<a href="javascript:alert(1)">js</a>',
        '<a href="file:///Users/me/secret.txt">disk</a>',
        '<a href="https://example.test/" target="_self" rel="opener">web</a>',
        '[md js](javascript:alert(2))',
      ].join('\n\n'),
    );
    const byText = (t: string) => [...el.querySelectorAll('a')].find((a) => a.textContent === t);
    expect(byText('js')?.getAttribute('href') ?? '').not.toMatch(/javascript/i);
    expect(byText('disk')?.getAttribute('href') ?? '').not.toMatch(/file:/i);
    expect(byText('md js')?.getAttribute('href') ?? '').not.toMatch(/javascript/i);
    const web = byText('web');
    expect(web?.getAttribute('href')).toBe('https://example.test/');
    expect(web?.getAttribute('target')).toBe('_blank');
    expect(web?.getAttribute('rel')).toBe('noreferrer');
  });

  it('a data: image inside raw HTML still renders, and Markdown images keep their rule', () => {
    const el = preview(`<p align="center"><img src="${DATA_PNG}" alt="logo"></p>\n\n![remote](https://tracker.example/m.png)\n`);
    expect(el.querySelector('p[align="center"] img')?.getAttribute('src')).toBe(DATA_PNG);
    expect(el.textContent).toContain('remote');
    expect(el.innerHTML).not.toMatch(/tracker\.example/);
  });

  it('GFM still works: task lists, ordered list start, table alignment', () => {
    const el = preview('- [x] done\n- [ ] todo\n\n3. three\n4. four\n\n| a | b |\n|:--|--:|\n| 1 | 2 |\n');
    const boxes = [...el.querySelectorAll('input')];
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false]);
    expect(el.querySelector('ol')?.getAttribute('start')).toBe('3');
    expect(el.querySelector<HTMLElement>('th')?.style.textAlign).toBe('left');
  });

  it('drops raw inputs that are not check boxes; a raw check box stays disabled', () => {
    const el = preview(
      [
        '<input type="hidden" name="token" value="x">',
        '<input type="text" value="typed">',
        '<input type="image" src="https://tracker.example/i.png">',
        '<input>',
        '<input type="CheckBox" checked name="c">',
      ].join('\n\n'),
    );
    const inputs = [...el.querySelectorAll('input')];
    expect(inputs).toHaveLength(1);
    expect(inputs[0].getAttribute('type')).toBe('checkbox');
    expect(inputs[0].hasAttribute('disabled')).toBe(true);
    expect(inputs[0].getAttribute('name')).toBeNull();
    expect(el.innerHTML).not.toMatch(/tracker\.example|token|typed/);
  });

  it('SVG data images show the placeholder, in Markdown and raw HTML alike; raster formats render', () => {
    const svg = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
    const el = preview(
      `![md svg](${svg})\n\n<img src="${svg}" alt="raw svg">\n\n![jpeg](data:image/jpeg;base64,/9j/4A==)\n\n![gif](data:image/gif;base64,R0lGOD==)\n`,
    );
    const srcs = [...el.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(srcs).toEqual(['data:image/jpeg;base64,/9j/4A==', 'data:image/gif;base64,R0lGOD==']);
    expect(el.textContent).toContain('md svg');
    expect(el.textContent).toContain('raw svg');
  });

  it('footnotes work inside the preview: label hidden, jump links scroll there and never open a window', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      const el = preview('Claim[^1].\n\n[^1]: The source.\n');
      const label = el.querySelector('#user-content-footnote-label');
      expect(label?.textContent).toBe('Footnotes');
      expect(label?.className).toBe('sr-only');
      const ref = el.querySelector<HTMLAnchorElement>('sup a');
      expect(ref?.getAttribute('target')).toBeNull();
      expect(ref?.getAttribute('aria-describedby')).toBe('user-content-footnote-label');
      fireEvent.click(ref!);
      expect(scroll).toHaveBeenCalledTimes(1);
      expect((scroll.mock.contexts[0] as HTMLElement).id).toBe('user-content-fn-1');
      const back = [...el.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.getAttribute('href')?.startsWith('#fnref'));
      fireEvent.click(back!);
      expect((scroll.mock.contexts[1] as HTMLElement).id).toBe('user-content-fnref-1');
      expect(open).not.toHaveBeenCalled();
      // Every id carries the prefix exactly once.
      for (const node of el.querySelectorAll('[id]')) expect(node.id).toMatch(/^user-content-(?!user-content-)/);
    } finally {
      Element.prototype.scrollIntoView = original;
      open.mockRestore();
    }
  });

  it('a "#/route" link changes no route, and scrolling never reaches outside the preview', () => {
    const outside = document.createElement('div');
    outside.id = 'user-content-x';
    document.body.appendChild(outside);
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    const before = window.location.href;
    try {
      const el = preview('[to notes](#/notes)\n\n[to x](#x)\n');
      for (const a of el.querySelectorAll('a')) fireEvent.click(a);
      expect(window.location.href).toBe(before);
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
      outside.remove();
    }
  });
});
