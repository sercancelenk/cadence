import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppModal } from './AppModal';

afterEach(cleanup);

describe('AppModal Escape', () => {
  it('closes on Escape by default', () => {
    const onClose = vi.fn();
    render(<AppModal title="T" onClose={onClose} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onEscape instead of onClose when given', () => {
    const onClose = vi.fn();
    const onEscape = vi.fn();
    render(<AppModal title="T" onClose={onClose} onEscape={onEscape} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });
});
