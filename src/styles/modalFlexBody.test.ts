/**
 * A `layout="flex"` AppModal gives its body `flex: 1 1 0` and relies on the panel's min-height
 * (dialogs.css) to have room to fill. A dialog that drops that floor (`min-height: 0`, so the panel
 * sizes to its content) must give its body an `auto` basis too, or the auto-height panel counts the
 * body as 0px and it collapses to its padding: the bug the Planning "How to" guide shipped with.
 * jsdom has no layout, so this guards the CSS itself; e2e/planning-board.spec.ts measures it.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = 'src/styles';
const sheets = readdirSync(dir)
  .filter((name) => name.endsWith('.css'))
  .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));

type Rule = { sheet: string; selector: string; body: string };

function rules(): Rule[] {
  const out: Rule[] = [];
  for (const { name, text } of sheets) {
    const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      out.push({ sheet: name, selector: m[1]!.trim(), body: m[2]! });
    }
  }
  return out;
}

describe('flex AppModal body', () => {
  const all = rules();

  it('the shared rules still pair a 0-basis body with a panel min-height', () => {
    const panel = all.find((r) => r.sheet === 'dialogs.css' && r.selector === '.app-modal--flex');
    const body = all.find((r) => r.sheet === 'dialogs.css' && r.selector === '.app-modal--flex .app-modal__body');
    expect(panel?.body).toMatch(/min-height:\s*min\(/);
    expect(body?.body).toMatch(/flex:\s*1 1 0/);
  });

  it('every panel that drops the min-height gives its body an auto basis', () => {
    const floorless = all.filter(
      (r) => /\.app-modal--flex\b/.test(r.selector) && !/\s/.test(r.selector) && /min-height:\s*0\s*;/.test(r.body),
    );
    expect(floorless.map((r) => r.selector)).toContain('.planning-howto-dialog.app-modal--flex');
    for (const panel of floorless) {
      const bodyRule = all.find((r) => r.selector === `${panel.selector} .app-modal__body`);
      expect(bodyRule?.body, `${panel.selector} .app-modal__body`).toMatch(/flex:\s*1 1 auto/);
    }
  });
});
