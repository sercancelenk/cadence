import { describe, expect, it } from 'vitest';
import {
  categoryIdForHash,
  categoryMatchesQuery,
  defaultHashForCategory,
  SETTINGS_CATEGORIES,
} from './settingsNav';

describe('settingsNav', () => {
  it('resolves card hashes to categories', () => {
    expect(categoryIdForHash('pin')).toBe('account');
    expect(categoryIdForHash('#backups')).toBe('data');
    expect(categoryIdForHash('appearance')).toBe('appearance');
    expect(categoryIdForHash('nope')).toBeNull();
    expect(categoryIdForHash('')).toBeNull();
    expect(categoryIdForHash('   ')).toBeNull();
  });

  it('default hash is the first card in the category', () => {
    expect(defaultHashForCategory('account')).toBe('stay-signed-in');
    expect(defaultHashForCategory('appearance')).toBe('appearance');
    // Unknown ids fall back to the id itself (defensive for stale hashes).
    expect(defaultHashForCategory('not-a-category' as 'account')).toBe('not-a-category');
  });

  it('search matches labels and keywords', () => {
    const appearance = SETTINGS_CATEGORIES[0]!;
    expect(categoryMatchesQuery(appearance, '')).toBe(true);
    expect(categoryMatchesQuery(appearance, 'theme')).toBe(true);
    expect(categoryMatchesQuery(appearance, 'ZOOM')).toBe(true);
    expect(categoryMatchesQuery(appearance, 'backup')).toBe(false);
    expect(categoryMatchesQuery(appearance, 'editor text')).toBe(true);
    expect(categoryMatchesQuery(appearance, 'appearance')).toBe(true);
  });
});

describe('settingsNav background category', () => {
  it('has its own hash and is found by tray, dock and login words', () => {
    expect(categoryIdForHash('background')).toBe('background');
    expect(defaultHashForCategory('background')).toBe('background');
    const bg = SETTINGS_CATEGORIES.find((c) => c.id === 'background')!;
    expect(bg.label).toBe('Background & menu bar');
    for (const q of ['tray', 'menu bar', 'Dock', 'login']) expect(categoryMatchesQuery(bg, q)).toBe(true);
  });
});

describe('settingsNav shortcuts category', () => {
  it('has its own hash, sits before About, and is found by key words', () => {
    expect(categoryIdForHash('#shortcuts')).toBe('shortcuts');
    expect(defaultHashForCategory('shortcuts')).toBe('shortcuts');
    const ids = SETTINGS_CATEGORIES.map((c) => c.id);
    expect(ids.indexOf('shortcuts')).toBe(ids.indexOf('about') - 1);
    const cat = SETTINGS_CATEGORIES.find((c) => c.id === 'shortcuts')!;
    expect(cat.label).toBe('Keyboard shortcuts');
    for (const q of ['shortcut', 'keyboard', 'hotkey', 'keymap']) expect(categoryMatchesQuery(cat, q)).toBe(true);
  });
});
