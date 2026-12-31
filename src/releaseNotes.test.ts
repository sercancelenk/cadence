import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a build script without types
import { buildWhatsNew, parseReleaseNote, readReleaseNotes, renderReleaseNotes } from '../scripts/release-notes.mjs';

/** docs/release-notes is the one source of the website's What's new page and of the notes on GitHub. */
const ROOT = join(__dirname, '..');
const note = (version: string, body: string, day = '2026-12-31') => parseReleaseNote(`v${version}.md`, `<!-- released: ${day} -->\n\n${body}\n`);

describe('release notes', () => {
  it('every file has the format, and the page can be built from them', () => {
    const notes = readReleaseNotes(join(ROOT, 'docs/release-notes'));
    const page: string = buildWhatsNew(readFileSync(join(ROOT, 'landing/whats-new/index.html'), 'utf8'), notes);
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) expect(page).toContain(`id="v${n.version}"`);
    expect(page).not.toContain('cadence:releases');
  });

  it('shows markup in a note as text, and keeps only https links', () => {
    const html: string = renderReleaseNotes([
      note('2026.12.9', '<img src=x onerror=alert(1)> <script>alert(1)</script>\n\n[a](javascript:alert(1)) [b](http://x.test) [c](https://x.test/) ![d](https://x.test/p.png)'),
    ]);
    expect(html).not.toMatch(/<(script|img)/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html.match(/href="[^"]*"/g)).toEqual(['href="https://x.test/"', 'href="https://x.test/p.png"']);
  });

  it('puts the headings of a note under the heading of its version', () => {
    expect(renderReleaseNotes([note('2026.12.9', '## Fixed\n\nText')])).toContain('<h3>Fixed</h3>');
  });

  it('refuses a wrong name, a missing or impossible day, a title and an empty note', () => {
    expect(() => parseReleaseNote('2026.12.104.md', '<!-- released: 2026-12-31 -->\nx')).toThrow(/name/);
    expect(() => parseReleaseNote('v2026.12.9.md', 'x')).toThrow(/first line/);
    expect(() => note('2026.12.9', 'x', '2026-02-31')).toThrow(/not a day/);
    expect(() => note('2026.12.9', '# 2026.12.9\n\nx')).toThrow(/title/);
    expect(() => note('2026.12.9', '')).toThrow(/no text/);
  });

  it('shows versions for everyone only, the newest first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cadence-notes-'));
    const file = (name: string, day: string) => writeFileSync(join(dir, name), `<!-- released: ${day} -->\n\nText\n`);
    file('v2026.12.96.md', '2026-12-21');
    file('v2026.12.106.md', '2026-12-31');
    file('v2027.1.110-beta.1.md', '2027-01-02');
    file('v2027.1.111.md', 'not yet');
    const versions = readReleaseNotes(dir).map((n: { version: string }) => n.version);
    rmSync(dir, { recursive: true });
    expect(versions).toEqual(['2026.12.106', '2026.12.96']);
  });
});
