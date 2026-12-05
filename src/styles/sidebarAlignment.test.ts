import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const shell = readFileSync('src/styles/shell.css', 'utf8');
const rule = (selector: string) => {
  const at = shell.indexOf(`\n${selector} {`);
  return shell.slice(at, shell.indexOf('}', at));
};
const leftPadding = (block: string) => {
  const pad = block.match(/padding:\s*([^;]+);/)?.[1].trim().split(/\s+/) ?? [];
  // CSS shorthand: 1 value = all, 2 = vertical horizontal, 3 = top horizontal bottom, 4 = top right bottom left.
  const left = pad.length === 4 ? pad[3] : pad.length >= 2 ? pad[1] : pad[0];
  return left;
};

describe('sidebar alignment', () => {
  it('starts the logo row at the same left edge as the menu items', () => {
    expect(leftPadding(rule('.app-sidebar__brand'))).toBe(leftPadding(rule('.app-sidebar__link')));
  });
});

describe('sidebar density', () => {
  const decl = (block: string, prop: string) => block.match(new RegExp(`${prop}:\\s*([^;]+);`))?.[1].trim();

  it('is a 40px row: a 24px icon tile with 8px above and below', () => {
    expect(decl(rule('.app-sidebar__link'), 'padding')).toBe('8px 12px');
    expect(decl(rule('.app-sidebar__ic'), 'width')).toBe('24px');
    expect(decl(rule('.app-sidebar__ic'), 'height')).toBe('24px');
    expect(decl(rule('.app-sidebar__ic[data-tone]'), 'width')).toBe('24px');
    expect(decl(rule('.app-sidebar__ic[data-tone]'), 'height')).toBe('24px');
  });

  it('is a 40px target in the icon-only rail', () => {
    expect(decl(rule('.app-shell--nav-collapsed .app-sidebar__link'), 'padding')).toBe('8px');
  });

  it('spaces the flat list with 4px between rows and has no group headings left in the styles', () => {
    expect(decl(rule('.app-sidebar__nav'), 'gap')).toBe('4px');
    expect(shell).not.toMatch(/app-sidebar__section|app-sidebar__group-items|app-sidebar__ai-mark/);
  });

  it('floats as a rounded panel on the window tint, in the rail too', () => {
    const panel = rule('.app-sidebar');
    expect(decl(panel, 'border-radius')).toBe('var(--shell-radius)');
    expect(decl(panel, 'background')).toBe('var(--shell-panel)');
    expect(decl(panel, 'border')).toBe('1px solid var(--shell-panel-border)');
    expect(decl(rule('.app-shell'), 'background')).toBe('var(--shell-bg)');
    expect(decl(rule('.app-shell__body'), 'padding')).toBe('0 var(--shell-inset) var(--shell-inset)');
  });

  it('turns motion off for the panel width change under prefers-reduced-motion', () => {
    expect(shell).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.app-sidebar \{\s*transition: none;/);
  });

  it('has a 48px brand block and a 28px footer toolbar row', () => {
    expect(decl(rule('.app-sidebar__brand'), 'height')).toBe('48px');
    expect(decl(rule('.app-sidebar__foot-links'), 'min-height')).toBe('28px');
  });

  it('defines every sidebar rule once, so there is no dead duplicate in another sheet', () => {
    for (const name of ['polish.css', 'dialogs.css']) {
      const other = readFileSync(`src/styles/${name}`, 'utf8');
      // Mobile-only overrides in dialogs.css are scoped by `.app-shell--mobile`; anything else is a duplicate.
      const lines = [...other.matchAll(/(?:^|\n)(\.app-sidebar[\w-]*)(?:[^{,]*)\s*[{,]/g)].map((m) => m[1]);
      expect(lines, name).toEqual([]);
    }
  });
});

describe('sidebar colour contrast (WCAG AA, 4.5:1 for text)', () => {
  const tokens = readFileSync('src/styles/tokens.css', 'utf8');
  const block = (selector: string) => {
    const at = tokens.indexOf(`\n${selector} {`);
    return tokens.slice(at, tokens.indexOf('\n}', at));
  };
  const dark = block(':root');
  const light = block(":root[data-theme='light']");
  const hex = (css: string, name: string): string => {
    const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
    if (!m) throw new Error(`token --${name} is not a plain hex colour`);
    return m[1]!;
  };
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (h: string) => {
    const n = parseInt(h.slice(1), 16);
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it('keeps the dark panels clearly lighter than the window behind them', () => {
    // A hairline alone cannot separate them; the surfaces themselves must differ.
    expect(ratio(hex(dark, 'shell-panel'), hex(dark, 'shell-bg'))).toBeGreaterThanOrEqual(1.18);
    expect(luminance(hex(dark, 'shell-panel')) - luminance(hex(dark, 'shell-bg'))).toBeGreaterThanOrEqual(0.009);
  });

  for (const [name, css] of [['dark', dark], ['light', light]] as const) {
    it(`reads the active pill's text on the accent fill in the ${name} theme`, () => {
      expect(ratio(hex(css, 'accent-contrast'), hex(css, 'accent'))).toBeGreaterThanOrEqual(4.5);
    });
    it(`reads the muted breadcrumb on the window tint in the ${name} theme`, () => {
      expect(ratio(hex(css, 'muted'), hex(css, 'shell-bg'))).toBeGreaterThanOrEqual(4.5);
    });
    it(`reads the sidebar's label colour on the panel in the ${name} theme`, () => {
      const label = name === 'dark' ? hex(css, 'muted') : hex(css, 'text');
      expect(ratio(label, hex(css, 'shell-panel'))).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('sidebar toggle styles', () => {
  const decl = (block: string, prop: string) => block.match(new RegExp(`${prop}:\\s*([^;]+);`))?.[1].trim();

  it('is a quiet 32px button like the footer buttons, not a tinted circle', () => {
    const block = rule(':root .app-sidebar .app-sidebar__toggle.icon-btn');
    expect(decl(block, 'width')).toBe('32px');
    expect(decl(block, 'height')).toBe('32px');
    expect(decl(block, 'background')).toBe('transparent');
    expect(decl(block, 'color')).toBe('var(--muted)');
    expect(decl(block, 'border-radius')).toBe(decl(rule('.app-sidebar__foot-btn'), 'border-radius'));
  });

  it('sits at the right end of the brand row, and above the logo in the rail', () => {
    expect(decl(rule('.app-sidebar__toggle'), 'order')).toBe('3');
    expect(decl(rule('.app-sidebar__toggle'), 'margin-left')).toBe('auto');
    expect(decl(rule('.app-shell--nav-collapsed .app-sidebar__brand'), 'flex-direction')).toBe('column');
    expect(decl(rule('.app-shell--nav-collapsed .app-sidebar__toggle'), 'order')).toBe('0');
  });
});
