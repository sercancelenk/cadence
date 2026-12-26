import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** One text font and one fixed-width font in the whole app; no screen or window falls back to the system font. */
const DIR = 'src/styles';
const sheets = readdirSync(DIR).filter((f) => f.endsWith('.css') && f !== 'fonts.css' && f !== 'tokens.css');
const read = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('fonts', () => {
  it('gives buttons and fields the app font, at a specificity every other rule beats', () => {
    expect(read(`${DIR}/base.css`)).toMatch(
      /:where\(button, input, select, optgroup, textarea\) \{\s*font-family: inherit;\s*\}/,
    );
  });

  it.each(sheets)('%s names no font of its own', (sheet) => {
    const families = [...read(`${DIR}/${sheet}`).matchAll(/font-family:\s*([^;}]+)/g)].map((m) => m[1]!.trim());
    for (const family of families) {
      expect(family).toMatch(/^(inherit|var\(--font\)|var\(--font-mono\)|var\(--editor-font-family, var\(--font\)\))$/);
    }
  });

  it.each(['stickies/sticky.css', 'quickCapture/quickCapture.css'])('the %s window uses the app font', (css) => {
    const page = readFileSync(`electron/${css.split('/')[0]}/index.html`, 'utf8');
    expect(page).toContain("font-src 'self'");
    expect(page.indexOf('../fonts/fonts.css')).toBeGreaterThan(0);
    expect(read(`electron/${css}`)).toContain("'Plus Jakarta Sans'");
  });

  it('ships the same font files next to those windows', () => {
    const files = readdirSync('electron/fonts').filter((f) => f.endsWith('.woff2'));
    expect(files).toHaveLength(4);
    const css = readFileSync('electron/fonts/fonts.css', 'utf8');
    for (const file of files) {
      expect(css).toContain(`url('${file}')`);
      expect(readFileSync(`electron/fonts/${file}`).equals(readFileSync(`src/assets/fonts/plus-jakarta-sans/${file}`))).toBe(true);
    }
  });
});
