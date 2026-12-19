import { describe, expect, it } from 'vitest';
import { shortcutErrorText } from './useShortcuts';

describe('shortcutErrorText', () => {
  it('gives the new main error codes readable text', () => {
    expect(shortcutErrorText('needs-two-modifiers')).toMatch(/at least two modifier keys/);
    expect(shortcutErrorText('locked')).toBe('Unlock Cadence to change shortcuts.');
  });

  it('falls back for unknown or missing codes', () => {
    expect(shortcutErrorText('nope')).toBe('Could not save this shortcut.');
    expect(shortcutErrorText(undefined)).toBe('Could not save this shortcut.');
    expect(shortcutErrorText('__proto__')).toBe('Could not save this shortcut.');
    expect(shortcutErrorText('toString')).toBe('Could not save this shortcut.');
  });
});
