import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOTE_LIST_TONES } from '../features/notes/noteListTones';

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

describe('note list tile', () => {
  it('uses tones that exist', () => {
    for (const tone of NOTE_LIST_TONES) expect(components, tone).toContain(`[data-tone='${tone}']`);
  });
});
