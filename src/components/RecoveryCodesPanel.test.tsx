import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecoveryCodesPanel } from './RecoveryCodesPanel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

describe('RecoveryCodesPanel: keep on this Mac', () => {
  const codes = ['AAAA-1111', 'BBBB-2222'];
  const stub = (canKeep: boolean, reply: object = { ok: true }) => {
    const keep = vi.fn(async (_payload: { codes: string[] }) => reply);
    vi.stubGlobal('cadence', { accountKeepCodes: keep, accountGetRecoveryStatus: async () => ({ configured: true, canKeep }) });
    return keep;
  };

  it('keeps them on request, and saving them elsewhere is still asked for', async () => {
    const keep = stub(true);
    render(<RecoveryCodesPanel codes={codes} onConfirmed={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep on this Mac' }));
    expect(await screen.findByText(/^Kept on this Mac/)).toBeTruthy();
    expect(keep).toHaveBeenCalledWith({ codes });
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says so when macOS did not confirm, and can be tried again', async () => {
    stub(true, { ok: false, error: 'Not confirmed.' });
    render(<RecoveryCodesPanel codes={codes} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep on this Mac' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not confirmed.');
    expect((screen.getByRole('button', { name: 'Keep on this Mac' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('is not offered where the Mac cannot ask', async () => {
    stub(false);
    render(<RecoveryCodesPanel codes={codes} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button', { name: 'Keep on this Mac' })).toBeNull();
  });
});
