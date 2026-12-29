import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UI_LANGUAGE_STORAGE_KEY } from '../lib/i18n/language';

/** docs/USER-GUIDE.tr.md is the Turkish copy of docs/USER-GUIDE.md: same structure, same pictures and links. */
const en = readFileSync('docs/USER-GUIDE.md', 'utf8');
const tr = readFileSync('docs/USER-GUIDE.tr.md', 'utf8');

function withoutCode(md: string): string {
  return md.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
}

function headingCounts(md: string): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const m of withoutCode(md).matchAll(/^(#{1,6}) \S/gm)) counts[m[1].length] = (counts[m[1].length] ?? 0) + 1;
  return counts;
}

function headingLevels(md: string): number[] {
  return [...withoutCode(md).matchAll(/^(#{1,6}) \S/gm)].map((m) => m[1].length);
}

function imageTargets(md: string): string[] {
  return [...withoutCode(md).matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]);
}

/** Link targets that are not in-page anchors (external sites and other files), in order. */
function linkTargets(md: string): string[] {
  return [...withoutCode(md).matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]).filter((h) => !h.startsWith('#'));
}

/** GitHub-style heading id: lower case, punctuation dropped, spaces to hyphens; letters of any script stay. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
}

function anchorsResolve(md: string): string[] {
  const ids = new Set([...withoutCode(md).matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1])));
  return [...withoutCode(md).matchAll(/\]\(#([^)\s]+)\)/g)].map((m) => m[1]).filter((id) => !ids.has(id));
}

describe('Turkish user guide', () => {
  it('has the same number of headings at each level, in the same order', () => {
    expect(headingCounts(tr)).toEqual(headingCounts(en));
    expect(headingLevels(tr)).toEqual(headingLevels(en));
  });

  it('shows the same pictures', () => {
    expect(imageTargets(tr)).toEqual(imageTargets(en));
  });

  it('links the same sites and files', () => {
    expect(linkTargets(tr)).toEqual(linkTargets(en));
  });

  it('has as many in-page links as the English guide, each pointing at one of its own headings', () => {
    const count = (md: string) => [...withoutCode(md).matchAll(/\]\(#[^)\s]+\)/g)].length;
    expect(count(tr)).toBe(count(en));
    expect(anchorsResolve(en)).toEqual([]);
    expect(anchorsResolve(tr)).toEqual([]);
  });

  it('lists the same shortcut keys', () => {
    const keys = (md: string) => [...md.matchAll(/^\| ([^|]*[⌘⌃⌥⇧][^|]*|\d[–-]\d|0) \|/gm)].map((m) => m[1]);
    expect(keys(tr)).toEqual(keys(en));
  });
});

describe('UserGuidePage language', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.resetModules();
  });

  async function renderIn(language: 'en' | 'tr') {
    vi.resetModules();
    localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, language);
    const { UserGuidePage } = await import('./UserGuidePage');
    render(<UserGuidePage />);
  }

  it('shows the Turkish guide when the interface is Turkish', async () => {
    await renderIn('tr');
    expect(screen.getByRole('heading', { level: 2, name: 'Hızlı başlangıç' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: 'Quick start' })).toBeNull();
  });

  it('shows the English guide otherwise', async () => {
    await renderIn('en');
    expect(screen.getByRole('heading', { level: 2, name: 'Quick start' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: 'Hızlı başlangıç' })).toBeNull();
  });
});
