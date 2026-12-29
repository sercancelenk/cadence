import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIST_TONES } from '../lib/listTones';

const content = readFileSync('src/styles/note-content.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const components = readFileSync('src/styles/components.css', 'utf8');
const pane = readFileSync('src/components/ui/RichTextDocumentPane.tsx', 'utf8');

describe('note content look', () => {
  it('reaches notes only: every selector starts at the pane that asks for it', () => {
    const selectors = [...content.matchAll(/(?:^|[}{])\s*([^{}@]+?)\s*\{/g)].map((m) => m[1]!.replace(/\s+/g, ' '));
    expect(selectors.length).toBeGreaterThan(30);
    for (const s of selectors) expect(s).toMatch(/^(:root\[data-theme='light'\] )?\.rich-doc-pane--note\b/);
    expect(pane).toContain('rich-doc-pane--note');
  });

  it('keeps sizes in em, so "Editor size" still scales them', () => {
    for (const [, value] of content.matchAll(/font-size:\s*([^;]+);/g)) expect(value).toMatch(/em$/);
    expect(content).not.toMatch(/font-size:[^;]*rem/);
  });
});

describe('language picker of a code block', () => {
  it('has one look: the dark rule for native selects leaves it alone, without weighing more than before', () => {
    const polish = readFileSync('src/styles/polish.css', 'utf8');
    const selectors = [...polish.matchAll(/([^{}]*)\{([^}]*)\}/g)].filter(([, , body]) => /background|border/.test(body!)).flatMap(([, s]) => s!.split(','));
    expect(selectors.filter((s) => /\sselect$/.test(s.trimEnd()))).toEqual([]);
    expect(polish).toContain('select:where(:not(.rich-editor-codeblock__lang-select)),');
  });
});

describe('note list tile', () => {
  it('uses tones that exist', () => {
    for (const tone of LIST_TONES) expect(components, tone).toContain(`[data-tone='${tone}']`);
  });
});

describe('checkboxes in written text', () => {
  it('are never drawn as settings switches (a 1:1 agenda and a task description sit inside a card)', () => {
    const polish = readFileSync('src/styles/polish.css', 'utf8');
    const switches = polish.match(/^\.(card|settings-page) input\[type='checkbox'\].*$/gm) ?? [];
    expect(switches).toHaveLength(8);
    for (const rule of switches) expect(rule).toContain(":not(:where(.tiptap *, .md-prose *))");
  });
});
