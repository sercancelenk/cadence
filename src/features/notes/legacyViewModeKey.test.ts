import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Older releases stored an Active/Archived switch under
 * `cadence.notes.viewMode.v1:<user>`. The switch is gone and nothing may read
 * that key any more: a stored `archived` would otherwise empty the sidebar.
 * The Notes page behaviour with the key present is pinned in
 * `src/views/NotesPage.archivedNote.test.tsx`; this guards the source side.
 */
const ROOT = join(__dirname, '..', '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name === 'node_modules') return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|js|cjs|mjs)$/.test(name) && !/\.test\.[jt]sx?$/.test(name) ? [full] : [];
  });
}

describe('legacy notes view-mode key', () => {
  it('is not referenced by any production file in src/ or electron/', () => {
    const files = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'electron'))];
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.filter((f) => /notes\.viewMode|viewMode\.v1/.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
  });
});
