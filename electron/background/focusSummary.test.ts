import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

type FocusItem = { id: string; title: string; done: boolean };
const { validateFocusSummary, createFocusSummaryStore } = require('./focusSummary.cjs') as {
  validateFocusSummary: (input: unknown) => FocusItem[] | null;
  createFocusSummaryStore: (gate: { contentAllowed: () => boolean; currentUserId: () => string | null }) => {
    set: (input: unknown) => boolean;
    get: () => FocusItem[];
    clear: () => void;
  };
};

describe('validateFocusSummary', () => {
  it('accepts a valid list and an empty list', () => {
    expect(validateFocusSummary([{ id: 'a', title: 'Write', done: false }])).toEqual([
      { id: 'a', title: 'Write', done: false },
    ]);
    expect(validateFocusSummary([])).toEqual([]);
  });

  it('keeps at most 5 items', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, title: `T${i}`, done: false }));
    expect(validateFocusSummary(many)?.map((i) => i.id)).toEqual(['t0', 't1', 't2', 't3', 't4']);
  });

  it('trims titles and cuts them to 80 characters without splitting a code point', () => {
    const long = `  ${'x'.repeat(79)}😀tail  `;
    const out = validateFocusSummary([{ id: 'a', title: long, done: true }]);
    expect(out?.[0].title).toBe(`${'x'.repeat(79)}😀`);
    expect(Array.from(out?.[0].title ?? '')).toHaveLength(80);
  });

  it.each([
    ['not an array', { id: 'a' }],
    ['null item', [null]],
    ['missing id', [{ title: 't', done: false }]],
    ['empty id', [{ id: '', title: 't', done: false }]],
    ['id too long', [{ id: 'x'.repeat(201), title: 't', done: false }]],
    ['title not a string', [{ id: 'a', title: 5, done: false }]],
    ['done not boolean', [{ id: 'a', title: 't', done: 'yes' }]],
    ['one bad item among good ones', [{ id: 'a', title: 't', done: false }, { id: 'b', title: 't' }]],
  ])('rejects %s', (_name, input) => {
    expect(validateFocusSummary(input)).toBeNull();
  });
});

describe('createFocusSummaryStore', () => {
  function makeStore() {
    const env = { allowed: true, uid: 'u1' as string | null };
    const store = createFocusSummaryStore({ contentAllowed: () => env.allowed, currentUserId: () => env.uid });
    return { env, store };
  }

  it('stores a valid list while allowed and returns copies', () => {
    const { store } = makeStore();
    expect(store.set([{ id: 'a', title: 'A', done: false }])).toBe(true);
    const got = store.get();
    got[0].title = 'changed';
    expect(store.get()[0].title).toBe('A');
  });

  it('ignores an invalid payload and keeps the previous list', () => {
    const { store } = makeStore();
    store.set([{ id: 'a', title: 'A', done: false }]);
    expect(store.set('nope')).toBe(false);
    expect(store.get()).toHaveLength(1);
  });

  it('refuses to store while locked', () => {
    const { env, store } = makeStore();
    env.allowed = false;
    expect(store.set([{ id: 'a', title: 'A', done: false }])).toBe(false);
    env.allowed = true;
    expect(store.get()).toEqual([]);
  });

  it('drops the list once locked, even if unlocked again later', () => {
    const { env, store } = makeStore();
    store.set([{ id: 'a', title: 'A', done: false }]);
    env.allowed = false;
    expect(store.get()).toEqual([]);
    env.allowed = true;
    expect(store.get()).toEqual([]);
  });

  it('never hands one account the list of another', () => {
    const { env, store } = makeStore();
    store.set([{ id: 'a', title: 'A', done: false }]);
    env.uid = 'u2';
    expect(store.get()).toEqual([]);
  });
});
