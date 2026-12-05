import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = (name: string) => readFileSync(`src/styles/${name}`, 'utf8');
const shell = strip(sheet('shell.css'));
const rule = (selector: string) => {
  const at = shell.indexOf(`\n${selector} {`);
  return at < 0 ? '' : shell.slice(at, shell.indexOf('}', at));
};
const decl = (block: string, prop: string) => block.match(new RegExp(`${prop}:\\s*([^;]+);`))?.[1].trim();

describe('top bar styles', () => {
  it('defines every .topbar rule in shell.css, none in another sheet', () => {
    const others = readdirSync('src/styles').filter((f) => f.endsWith('.css') && f !== 'shell.css');
    for (const name of others) {
      const hits = [...strip(sheet(name)).matchAll(/\.topbar[\w-]*/g)].map((m) => m[0]);
      // base.css lists `.topbar` once in the shared "App & menus" zoom group; that is not a top-bar rule.
      expect(hits, name).toEqual(name === 'base.css' ? ['.topbar'] : []);
    }
  });

  it('has a search icon button, not a wide field', () => {
    expect(shell.match(/\n\.topbar__search \{/g)).toHaveLength(1);
    const search = rule('.topbar__search');
    expect(decl(search, 'min-width')).toBeUndefined();
    expect(decl(search, 'max-width')).toBeUndefined();
    expect(shell).not.toMatch(/topbar__search-(text|kbd)/);
  });

  it('gives every top-bar control one height, 36px', () => {
    expect(decl(rule('.topbar .icon-btn'), 'height')).toBe('36px');
    expect(decl(rule('.topbar .icon-btn'), 'width')).toBe('36px');
    expect(decl(rule('.profile-avatar'), 'height')).toBe('36px');
  });

  it('centres the strip on the bar: a 1fr auto 1fr grid; the crumb column shrinks, the buttons never do', () => {
    const bar = rule('.topbar');
    expect(decl(bar, 'display')).toBe('grid');
    expect(decl(bar, 'grid-template-columns')).toBe('minmax(0, 1fr) auto minmax(max-content, 1fr)');
    expect(decl(bar, 'background')).toBe('transparent');
    expect(decl(rule('.topbar__right'), 'justify-self')).toBe('end');
    // The crumb is the part that gives way.
    expect(decl(rule('.topbar__left'), 'min-width')).toBe('0');
    expect(decl(rule('.topbar__crumb-item'), 'text-overflow')).toBe('ellipsis');
  });

  it('keeps the quick-access tiles at 32px, three below 1100px, two below 1000px, none below 920px and on phones', () => {
    expect(decl(rule('.quick-access__link'), 'width')).toBe('32px');
    expect(decl(rule('.quick-access__link'), 'height')).toBe('32px');
    expect(shell).toMatch(/@media \(max-width: 1099px\) \{\s*\.topbar \.quick-access__list > li:nth-child\(n \+ 4\) \{\s*display: none;/);
    expect(shell).toMatch(/@media \(max-width: 999px\) \{\s*\.topbar \.quick-access__list > li:nth-child\(n \+ 3\) \{\s*display: none;/);
    expect(shell).toMatch(/@media \(max-width: 919px\) \{\s*\.topbar \.quick-access \{\s*display: none;/);
    // With no strip to centre, the breadcrumb column takes everything the buttons leave.
    expect(shell).toMatch(/@media \(max-width: 919px\) \{[\s\S]*?\.topbar \{\s*grid-template-columns: minmax\(0, 1fr\) auto max-content;/);
    expect(shell).toMatch(/@media \(max-width: 700px\) \{[\s\S]*?\.topbar \.quick-access \{\s*display: none;/);
  });

  it('keeps the shortcut buttons at the one 36px size and quiet until hovered', () => {
    const quiet = shell.slice(shell.indexOf(':root .topbar .topbar__shortcut.icon-btn {'));
    expect(quiet.slice(0, quiet.indexOf('}'))).toMatch(/background: transparent;/);
    expect(shell).toMatch(/\.topbar__shortcuts \{[^}]*flex-shrink: 0;/);
  });

  it('is one flex row on phones, never wrapping', () => {
    const phone = shell.slice(shell.indexOf('@media (max-width: 700px) {\n  .topbar {'));
    expect(phone).toMatch(/\.topbar \{\s*display: flex;/);
    expect(phone.slice(0, phone.indexOf('\n}\n'))).not.toMatch(/flex-wrap/);
  });

  it('no longer styles a team switcher or a top-bar status select', () => {
    for (const name of readdirSync('src/styles').filter((f) => f.endsWith('.css'))) {
      expect(sheet(name), name).not.toMatch(/team-switcher|topbar__status/);
    }
  });
});
