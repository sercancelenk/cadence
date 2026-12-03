import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// `NotesSidebar` is `memo`-wrapped so editor keystrokes and dialogs on the page
// do not re-render the whole notes list. One inline arrow or object literal in
// its props gives it a new identity on every page render and silently undoes that.
describe('NotesPage → NotesSidebar props', () => {
  it('passes no inline functions to the memoized sidebar', () => {
    const src = readFileSync(join(__dirname, 'NotesPage.tsx'), 'utf8');
    const start = src.indexOf('<NotesSidebar');
    expect(start).toBeGreaterThan(-1);
    const end = src.indexOf('/>', start);
    const jsx = src.slice(start, end);
    expect(jsx).not.toMatch(/=>/);
    expect(jsx).not.toMatch(/function\s*\(/);
  });
});
