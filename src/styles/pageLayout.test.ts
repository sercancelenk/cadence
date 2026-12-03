/**
 * Every left-menu page uses `.page`. It must fill the shell (like Notes) rather
 * than sit in a centred, width-capped column on large or maximised windows.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function css(name: string): string {
  return readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');
}

const base = css('./base.css');

/** Declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const m = new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(base);
  return m?.[1] ?? '';
}

describe('page width', () => {
  it('.page fills the available width and is not centred in a capped column', () => {
    const decl = rule('.page');
    expect(decl).toMatch(/max-width:\s*none/);
    expect(decl).toMatch(/width:\s*100%/);
    expect(decl).not.toMatch(/margin:\s*0 auto/);
  });

  it('no width modifier brings a cap back', () => {
    expect(rule('.page--wide')).not.toMatch(/max-width:\s*\d/);
    expect(rule('.page--narrow')).not.toMatch(/max-width:\s*\d/);
    expect(base).not.toMatch(/\.page[^{]*\{[^}]*max-width:\s*\d/);
  });
});

describe('page shell', () => {
  it('uses the compact standard padding, so a page title sits about 76px from the top', () => {
    expect(rule('.page')).toMatch(/padding:\s*20px 24px 32px/);
    const shell = css('./shell.css');
    const main = /\n\.main--scroll\s*\{([^}]*)\}/.exec(shell)?.[1] ?? '';
    expect(main).not.toMatch(/padding/);
  });

  it('has explicit full-bleed and tool modifiers instead of ad-hoc overrides', () => {
    expect(rule('.page--bleed')).toMatch(/padding:\s*0\s*;/);
    expect(rule('.page--tool')).toMatch(/padding:\s*12px 16px 16px/);
    for (const name of ['notes.css', 'sketch.css', 'settings-structure.css']) {
      expect(css(`./${name}`), name).not.toMatch(/\.main--scroll:has\([^{]*\{[^}]*padding-top:\s*0/);
    }
  });

  it('defines the page title once: 28px standard, 22px in a tool header', () => {
    const all = ['base.css', 'polish.css', 'misc-teams-people.css'].map(css);
    const defs = all.flatMap((sheet) => [...sheet.matchAll(/(?:^|\n)\s*\.page-head h1\s*\{([^}]*)\}/g)].map((m) => m[1]));
    expect(defs).toHaveLength(1);
    expect(defs[0]).toMatch(/font-size:\s*28px/);
    expect(base).toMatch(/\.page--tool \.page-head h1\s*\{[^}]*font-size:\s*22px/);
  });
});

describe('focus ring', () => {
  it('has one global ring for every focusable element', () => {
    expect(base).toMatch(
      /:where\(a, button, input, select, textarea, summary, \[role='button'\], \[tabindex\]\):focus-visible\s*\{\s*outline:\s*2px solid var\(--accent\);\s*outline-offset:\s*2px;\s*\}/,
    );
  });

  it('keeps `outline: none` only where an equivalent focus style is drawn another way', () => {
    // Each entry says how the element still shows focus (or why it is an editing surface).
    const allowed = [
      'components.css: .card__toggle', // inset 2px accent ring on :focus-visible
      'components.css: .textarea:focus', // border + 3px ring
      'dialogs.css: .app-modal', // the dialog container, focused only by script
      'erd.css: .erd-table-node__title:focus', // accent border
      'misc.css: .backup-snapshots__select:focus-visible', // border + ring
      'notes.css: .notes-page__title-input', // note title: an editing surface with a caret
      'notes.css: .notes-page__title-input:focus-visible', // same
      'notes.css: .rich-doc-pane__surface--preview .rich-editor__surface .tiptap:focus', // editing surface
      'notes.css: .structured-text-editor__host .cm-editor.cm-focused', // editing surface, inset accent border
      'planning.css: .planning-add-dialog__search input:focus', // the field around it shows :focus-within
      // (`.rich-editor__surface .tiptap` is the same editing surface; its comment holds braces the matcher skips.)
      'richtext.css: .rich-editor__surface .tiptap:focus', // editing surface
      'richtext.css: .rich-editor__surface .tiptap img.ProseMirror-selectednode', // selection style of the editor
      'todos.css: .todos-section__title:focus', // 2px accent ring
      'utilities-tools.css: .utility-saved__search input:focus', // the field around it shows :focus-within
    ];
    const found: string[] = [];
    const sheets = ['components', 'dialogs', 'erd', 'misc-teams-people', 'misc', 'notes', 'planning', 'richtext', 'todos-dnd', 'todos', 'utilities-tools'];
    for (const name of sheets) {
      for (const m of css(`./${name}.css`).matchAll(/([^{}]+)\{([^{}]*outline:\s*(?:none|0)\b[^{}]*)\}/g)) {
        found.push(`${name}.css: ${m[1]!.trim().split('\n').pop()!.trim()}`);
      }
    }
    expect(found.sort()).toEqual(allowed.sort());
  });
});
