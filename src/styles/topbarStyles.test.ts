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

  it('draws every right-hand button as the same tone-tinted circle, the "+" as an accent circle', () => {
    const block = (selector: string) => {
      const at = shell.indexOf(selector);
      return at < 0 ? '' : shell.slice(at, shell.indexOf('}', at));
    };
    // One rule covers the shortcuts and the search button, so they cannot drift apart.
    const base = block(':root .topbar .topbar__shortcut.icon-btn,\n:root .topbar .topbar__search.icon-btn {');
    expect(base).not.toBe('');
    expect(decl(base, 'border-radius')).toBe('50%');
    // A transparent border, not none, so Windows High Contrast still draws the circle.
    expect(decl(base, 'border')).toBe('1px solid transparent');
    expect(decl(base, 'background')).toBe('color-mix(in srgb, var(--tone) 16%, transparent)');
    expect(decl(base, 'color')).toBe('var(--tone)');
    const hover = block(':root .topbar .topbar__shortcut.icon-btn:hover,\n:root .topbar .topbar__search.icon-btn:hover {');
    expect(decl(hover, 'border')).toBe('1px solid transparent');
    expect(decl(hover, 'background')).toBe('color-mix(in srgb, var(--tone) 28%, transparent)');
    const active = block(':root .topbar .topbar__shortcut--active.icon-btn,');
    expect(active).toMatch(/\[aria-expanded='true'\]/);
    expect(decl(active, 'background')).toBe('color-mix(in srgb, var(--tone) 28%, transparent)');
    // The ring is the icon colour; the rule sets no colour, so the light-theme shade reaches it.
    expect(decl(active, 'box-shadow')).toBe('inset 0 0 0 1.5px currentColor');
    expect(decl(active, 'color')).toBeUndefined();
    // The 1px border stays inside the 36px: border-box sizing for every element.
    expect(strip(sheet('base.css'))).toMatch(/^\* \{\s*box-sizing: border-box;/);
    expect(shell).toMatch(/\.topbar \.topbar__shortcut \.ui-ic,\s*\.topbar \.topbar__search \.ui-ic \{\s*opacity: 1;/);
    expect(decl(block(':root .topbar .quick-fab__btn.icon-btn {'), 'border-radius')).toBe('50%');
    expect(shell).toMatch(/\.topbar__shortcuts \{[^}]*flex-shrink: 0;/);
  });

  // Specificity of a simple selector: [ids, classes + attributes + pseudo-classes, types]. `:not(x)` counts as x.
  const specificity = (selector: string): number => {
    const s = selector.replace(/:not\(([^)]*)\)/g, ' $1');
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length;
    const types = (s.replace(/\[[^\]]+\]/g, '').match(/(^|[\s>+~])[a-z][\w-]*/g) ?? []).length;
    return ids * 10_000 + classes * 100 + types;
  };
  const selectorsOf = (css: string, header: RegExp) =>
    [...css.matchAll(header)].flatMap((m) => m[0].replace(/\{$/, '').split(',').map((x) => x.trim()));

  it('beats every theme-wide .icon-btn rule, in both themes, at rest and on hover', () => {
    const iconBtnRules = (css: string) => selectorsOf(strip(css), /(^|\n)[^\n{}@]*\.icon-btn(:hover)?\s*\{/g).filter((x) => /^[^ ]*\s*\.icon-btn(:hover)?$/.test(x) || /^\.icon-btn(:hover)?$/.test(x));
    const themeWide = [...iconBtnRules(sheet('polish.css')), ...iconBtnRules(sheet('tokens.css')), ...iconBtnRules(sheet('shell.css'))];
    // The sheets really hold the dark and light .icon-btn rules this guards against.
    expect(themeWide).toContain(":root:not([data-theme='light']) .icon-btn");
    expect(themeWide).toContain(":root:not([data-theme='light']) .icon-btn:hover");
    expect(themeWide).toContain(":root[data-theme='light'] .icon-btn");
    expect(themeWide).toContain(":root[data-theme='light'] .icon-btn:hover");
    const strongest = (hover: boolean) => Math.max(...themeWide.filter((x) => x.endsWith(':hover') === hover).map(specificity));
    expect(specificity(':root .topbar .topbar__search.icon-btn')).toBeGreaterThan(strongest(false));
    expect(specificity(':root .topbar .topbar__search.icon-btn:hover')).toBeGreaterThan(strongest(true));
  });

  it('keeps every tone icon at 3:1 or more on its own tint over the window, in both themes', () => {
    const tokens = strip(sheet('tokens.css'));
    const dark = tokens.slice(tokens.indexOf(':root {'), tokens.indexOf(":root[data-theme='light'] {"));
    const light = tokens.slice(tokens.indexOf(":root[data-theme='light'] {"));
    const hex = (block: string, name: string) => {
      const v = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
      expect(v, name).toBeTruthy();
      const n = parseInt(v!.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const lum = (rgb: number[]) =>
      [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => {
        const c = rgb[i]! / 255;
        return sum + w * (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
    const contrast = (a: number[], b: number[]) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    // color-mix(in srgb, a p%, b) on gamma-encoded channels, as the browser does.
    const mix = (a: number[], b: number[], p: number) => a.map((v, i) => v * p + b[i]! * (1 - p));

    // Light theme: the icon is a darker shade of its tone; the rule must cover rest and hover of both kinds.
    const lightRule = shell.slice(shell.indexOf(":root[data-theme='light'] .topbar .topbar__shortcut.icon-btn,"));
    const lightBlock = lightRule.slice(0, lightRule.indexOf('}'));
    for (const sel of ['.topbar__shortcut.icon-btn', '.topbar__shortcut.icon-btn:hover', '.topbar__search.icon-btn', '.topbar__search.icon-btn:hover']) {
      expect(lightBlock).toContain(`:root[data-theme='light'] .topbar ${sel}`);
    }
    const shade = decl(lightBlock, 'color')?.match(/^color-mix\(in srgb, var\(--tone\) (\d+)%, black\)$/);
    expect(shade, 'light icon colour').toBeTruthy();
    const keep = Number(shade![1]) / 100;

    // The shortcut tones (Utilities, Analytics, Games) and Search.
    for (const tone of ['slate', 'pink', 'teal', 'blue']) {
      for (const [theme, block, icon] of [
        ['dark', dark, (t: number[]) => t],
        ['light', light, (t: number[]) => mix(t, [0, 0, 0], keep)],
      ] as const) {
        const t = hex(block, `--tone-${tone}`);
        const windowTint = hex(block, '--shell-bg');
        for (const tint of [0.16, 0.28]) {
          expect(contrast(icon(t), mix(t, windowTint, tint)), `${theme} ${tone} on ${tint * 100}%`).toBeGreaterThanOrEqual(3);
        }
        // The current-page ring is currentColor, i.e. the icon colour, drawn on the 28% tint.
        expect(contrast(icon(t), mix(t, windowTint, 0.28)), `${theme} ${tone} ring`).toBeGreaterThanOrEqual(3);
      }
    }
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
