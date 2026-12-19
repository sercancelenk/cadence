import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The quick capture page (quickCapture.js) in jsdom with a fake bridge: it reports whether the box has
 * text, and answers a held quit with "Save and quit" (the normal submit), "Discard and quit" or
 * "Keep editing". On a failed save the text stays and the question goes away.
 */

const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(DIR, 'quickCapture.js'), 'utf8');

type Api = {
  submit: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  setHasText: ReturnType<typeof vi.fn>;
  quitChoice: ReturnType<typeof vi.fn>;
  onCloseRequested: (cb: () => void) => void;
  onQuitRequested: (cb: () => void) => void;
  getHints: () => Promise<{ notesEncrypted: boolean }>;
  platform: string;
};

let api: Api;
let askQuit: () => void;

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function type(text: string) {
  const box = el<HTMLTextAreaElement>('text');
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  const body = /<body>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.innerHTML = body;
  api = {
    submit: vi.fn(async () => ({ ok: true })),
    close: vi.fn(),
    setHasText: vi.fn(),
    quitChoice: vi.fn(),
    onCloseRequested: () => {},
    onQuitRequested: (cb) => {
      askQuit = cb;
    },
    getHints: async () => ({ notesEncrypted: false }),
    platform: 'darwin',
  };
  (window as unknown as { cadenceQuickCapture: Api }).cadenceQuickCapture = api;
  // The page script is an IIFE written for the window; run it as such.
  new Function(script)();
});

afterEach(() => {
  delete (window as unknown as { cadenceQuickCapture?: Api }).cadenceQuickCapture;
  document.body.innerHTML = '';
});

describe('quick capture page', () => {
  it('reports only changes of "has text", never the text', () => {
    type('a');
    type('ab');
    type('   ');
    expect(api.setHasText.mock.calls).toEqual([[true], [false]]);
  });

  it('shows the quit question when main holds the quit', () => {
    type('Idea');
    expect(el('quit').hidden).toBe(true);
    askQuit();
    expect(el('quit').hidden).toBe(false);
    expect(el('quit-text').textContent).toBe('Cadence is quitting. Save this note first?');
  });

  it('"Save and quit" saves through the normal submit', async () => {
    type('Idea');
    askQuit();
    el('quit-save').click();
    await vi.waitFor(() => expect(api.submit).toHaveBeenCalledTimes(1));
    expect(api.submit.mock.calls[0]![0]).toMatchObject({ mode: 'note', text: 'Idea' });
    expect(api.quitChoice).not.toHaveBeenCalled();
  });

  it('a failed save keeps the text, shows the error and drops the question', async () => {
    api.submit.mockResolvedValueOnce({ ok: false, error: 'unavailable' });
    type('Idea');
    askQuit();
    el('quit-save').click();
    await vi.waitFor(() => expect(el('error').hidden).toBe(false));
    expect(el('quit').hidden).toBe(true);
    expect(el<HTMLTextAreaElement>('text').value).toBe('Idea');
  });

  it('"Discard and quit" and "Keep editing" send their choice', () => {
    type('Idea');
    askQuit();
    el('quit-discard').click();
    expect(api.quitChoice).toHaveBeenLastCalledWith('discard');
    el('quit-keep').click();
    expect(api.quitChoice).toHaveBeenLastCalledWith('keep');
    expect(el('quit').hidden).toBe(true);
    expect(el<HTMLTextAreaElement>('text').value).toBe('Idea');
  });

  it('Esc on the question means "Keep editing"', () => {
    type('Idea');
    askQuit();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(api.quitChoice).toHaveBeenCalledWith('keep');
    expect(el('quit').hidden).toBe(true);
    expect(api.close).not.toHaveBeenCalled();
  });
});
