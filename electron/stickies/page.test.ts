import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The sticky page (sticky.js) in jsdom with a fake bridge: note text is drawn as text (never HTML), a tick
 * goes out with the revision it was made on and is put back when refused, and a null payload (lock) clears
 * everything shown.
 */

const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(DIR, 'sticky.js'), 'utf8');

type Api = {
  onContent: (cb: (payload: unknown) => void) => void;
  toggleTask: ReturnType<typeof vi.fn>;
  openInCadence: ReturnType<typeof vi.fn>;
  unpin: ReturnType<typeof vi.fn>;
  setColor: ReturnType<typeof vi.fn>;
  setOnTop: ReturnType<typeof vi.fn>;
};

let api: Api;
let deliver: (payload: unknown) => void;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function content(extra: Record<string, unknown> = {}) {
  return {
    noteId: 'n1',
    revision: 'r1',
    color: 'green',
    onTop: false,
    model: {
      title: 'Groceries <script>',
      truncated: false,
      blocks: [
        { type: 'heading', level: 1, runs: [{ text: 'Week' }] },
        { type: 'paragraph', runs: [{ text: '<img src=x onerror="window.pwned=1">' }, { text: 'bold', bold: true }] },
        { type: 'task', checked: false, taskIndex: 0, runs: [{ text: 'Milk' }] },
        { type: 'task', checked: true, taskIndex: 1, runs: [{ text: 'Eggs' }] },
        { type: 'task', checked: false, runs: [{ text: 'Untickable' }] },
        { type: 'ordered', runs: [{ text: 'one' }] },
        { type: 'ordered', runs: [{ text: 'two' }] },
      ],
    },
    ...extra,
  };
}

beforeEach(() => {
  const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.innerHTML = body;
  document.body.className = 'sticky sticky--yellow';
  api = {
    onContent: (cb) => {
      deliver = cb;
    },
    toggleTask: vi.fn(async () => ({ ok: true })),
    openInCadence: vi.fn(),
    unpin: vi.fn(),
    setColor: vi.fn(),
    setOnTop: vi.fn(),
  };
  (window as unknown as { cadenceSticky: Api }).cadenceSticky = api;
  new Function(script)();
});

afterEach(() => {
  delete (window as unknown as { cadenceSticky?: Api }).cadenceSticky;
  delete (window as unknown as { pwned?: number }).pwned;
});

describe('sticky page', () => {
  it('the page has a strict CSP and loads only its own files', () => {
    expect(html).toContain("default-src 'none'; script-src 'self'; style-src 'self'");
    expect(html).not.toMatch(/<script>[^<]/);
  });

  it('draws the model as text, with the colour and numbered list', () => {
    deliver(content());
    expect(el('title').textContent).toBe('Groceries <script>');
    const main = el('content');
    expect(main.querySelector('img')).toBeNull();
    expect(main.textContent).toContain('<img src=x onerror="window.pwned=1">');
    expect(main.querySelector('strong')?.textContent).toBe('bold');
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
    const boxes = Array.from(main.querySelectorAll('input[type=checkbox]')) as HTMLInputElement[];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([
      [false, false],
      [true, false],
      [false, true],
    ]);
    expect(Array.from(main.querySelectorAll('.sticky__marker')).map((m) => m.textContent)).toEqual(['1.', '2.']);
    expect(document.body.classList.contains('sticky--green')).toBe(true);
    expect(document.body.classList.contains('sticky--yellow')).toBe(false);
  });

  it('a tick goes out with its revision; a refused one is put back with a message', async () => {
    deliver(content());
    const box = el('content').querySelector('input[type=checkbox]') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(api.toggleTask).toHaveBeenCalledWith({ noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' });
    await vi.waitFor(() => expect(box.disabled).toBe(false));
    expect(box.checked).toBe(true);

    api.toggleTask.mockResolvedValueOnce({ ok: false, error: 'stale' });
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(el('error').hidden).toBe(false));
    expect(box.checked).toBe(true);
    expect(el('error').textContent).toBe('This note changed. Showing the latest.');
  });

  it('null (Cadence locked) clears everything shown and ticks stop', () => {
    deliver(content());
    deliver(null);
    expect(el('title').textContent).toBe('');
    expect(el('content').childElementCount).toBe(0);
    el('open').click();
    expect(api.openInCadence).not.toHaveBeenCalled();
  });

  it('placement only (no model): nothing of the note is shown', () => {
    deliver(content({ model: null, revision: null }));
    expect(el('content').childElementCount).toBe(0);
    expect(el('title').textContent).toBe('');
  });

  it('controls: open, unpin, keep on top, colour', () => {
    deliver(content({ onTop: true }));
    el('open').click();
    el('content').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(api.openInCadence).toHaveBeenCalledTimes(2);
    expect(el('on-top').getAttribute('aria-pressed')).toBe('true');
    el('on-top').click();
    expect(api.setOnTop).toHaveBeenCalledWith(false);
    el('color').click();
    expect(el('palette').hidden).toBe(false);
    (el('palette').querySelector('[data-color="purple"]') as HTMLElement).click();
    expect(api.setColor).toHaveBeenCalledWith('purple');
    expect(el('palette').hidden).toBe(true);
    el('unpin').click();
    expect(api.unpin).toHaveBeenCalled();
  });

  it('a truncated note says so', () => {
    deliver(content({ model: { title: 't', blocks: [], truncated: true } }));
    expect(el('more').hidden).toBe(false);
  });
});
