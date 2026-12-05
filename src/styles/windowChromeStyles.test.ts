import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const css = (name: string) => strip(readFileSync(`src/styles/${name}`, 'utf8'));

/** Selectors of every rule in the sheet that mentions the drag region or the window-chrome token. */
function chromeSelectors(sheet: string): string[] {
  const out: string[] = [];
  for (const m of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const [, selector, body] = m;
    if (/-webkit-app-region|window-lights-reserve|window-drag-h/.test(body!)) out.push(selector!.trim());
  }
  return out;
}

describe('hidden title bar styles', () => {
  it('gates every drag-region and traffic-light rule on the macOS attribute, so browser, Windows and Linux match none', () => {
    for (const name of ['window-chrome.css', 'shell.css']) {
      const selectors = chromeSelectors(css(name));
      expect(selectors.length, name).toBeGreaterThan(0);
      for (const selector of selectors) {
        expect(selector.startsWith("html[data-window-chrome='inset']"), `${name}: ${selector}`).toBe(true);
      }
    }
  });

  it('declares -webkit-app-region nowhere else', () => {
    const files = ['base.css', 'components.css', 'dialogs.css', 'misc.css', 'polish.css', 'sketch.css', 'tokens.css', 'notes.css'];
    for (const name of files) expect(css(name), name).not.toMatch(/-webkit-app-region/);
  });
});
