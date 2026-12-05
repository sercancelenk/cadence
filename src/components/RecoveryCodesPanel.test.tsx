import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { RecoveryCodesPanel } from './RecoveryCodesPanel';

afterEach(cleanup);

const css = readFileSync('src/styles/components.css', 'utf8');
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  return css.slice(at, css.indexOf('}', at));
};

describe('RecoveryCodesPanel numbering', () => {
  it('numbers each code once: an explicit index and no list marker', () => {
    expect(rule('.recovery-codes__list')).toMatch(/list-style:\s*none;/);
    expect(rule('.recovery-codes__list')).not.toMatch(/list-style:\s*decimal/);
    // The index sits in the list's own padding now that no marker needs the 28px gutter.
    expect(rule('.recovery-codes__list')).toMatch(/padding:\s*12px;/);
  });

  it('keeps the codes text exactly as given, in both the standalone and the embedded form', () => {
    const codes = ['BFY3-AAAA-1111', 'K9QW-BBBB-2222', 'ZZZ1-CCCC-3333'];
    for (const embedded of [false, true]) {
      const { container, unmount } = render(<RecoveryCodesPanel codes={codes} embedded={embedded} />);
      const rows = [...container.querySelectorAll('.recovery-codes__list li')];
      expect(rows.map((r) => r.querySelector('.recovery-codes__code')?.textContent)).toEqual(codes);
      expect(rows.map((r) => r.querySelector('.recovery-codes__idx')?.textContent)).toEqual(['1.', '2.', '3.']);
      unmount();
    }
  });
});
