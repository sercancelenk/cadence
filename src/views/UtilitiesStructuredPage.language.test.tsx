/** Language switching with the real editor, diff pane and reducers (only the app shell is stubbed). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData, UtilityStructuredTab } from '../core/model';
import {
  addStructuredTab,
  patchStructuredTab,
  setActiveStructuredTab,
} from '../core/actions';

const store = vi.hoisted(() => ({
  data: {} as unknown,
  listeners: new Set<() => void>(),
  set(next: unknown) {
    this.data = next;
    this.listeners.forEach((l) => l());
  },
}));

vi.mock('../AppDataContext', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useAppData: () => {
      const data = useSyncExternalStore(
        (cb) => {
          store.listeners.add(cb);
          return () => store.listeners.delete(cb);
        },
        () => store.data as AppData,
      );
      return {
        data,
        getLatestSnapshot: () => store.data,
        flushPendingSave: async () => undefined,
        addStructuredTab: () => store.set(addStructuredTab(store.data as AppData, 'new')),
        patchStructuredTab: (id: string, patch: Partial<UtilityStructuredTab>) =>
          store.set(patchStructuredTab(store.data as AppData, id, patch)),
        setActiveStructuredTab: (id: string) =>
          store.set(setActiveStructuredTab(store.data as AppData, id)),
      };
    },
  };
});
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn() }) }));
vi.mock('../features/tools/useMoveTabToNote', () => ({ useMoveTabToNote: () => ({ request: vi.fn(), dialog: null }) }));

import { UtilitiesStructuredPage } from './UtilitiesStructuredPage';

const EMPTY_JSON = '{\n}\n';
const tab = () => (store.data as AppData).utilityStructuredTabs![0]!;
const views = () =>
  [...document.querySelectorAll<HTMLElement>('.cm-editor')].map((el) => EditorView.findFromDOM(el)!);
const text = (index = 0) => views()[index]!.state.doc.toString();
const type = (value: string, index = 0) =>
  act(() => {
    const view = views()[index]!;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  });
const pick = (name: 'JSON' | 'YAML') =>
  fireEvent.click(within(screen.getByRole('group', { name: 'Language' })).getByRole('button', { name }));
const settle = () => act(() => void vi.advanceTimersByTime(1000));

function open(over: Partial<UtilityStructuredTab> = {}) {
  store.data = addStructuredTab({} as AppData, 'a');
  if (Object.keys(over).length > 0) {
    store.data = patchStructuredTab(store.data as AppData, 'a', over);
  }
  render(<UtilitiesStructuredPage />);
}

describe('JSON / YAML language switch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    // jsdom has no text layout; CodeMirror only needs these to exist.
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('an untouched new document follows the language, there and back', () => {
    open();
    expect(text()).toBe(EMPTY_JSON);
    pick('YAML');
    settle();
    expect(text()).toBe('');
    expect(tab()).toMatchObject({ language: 'yaml', content: '' });
    pick('JSON');
    settle();
    expect(text()).toBe(EMPTY_JSON);
    expect(tab()).toMatchObject({ language: 'json', content: EMPTY_JSON });
  });

  it('Convert on an empty document leaves no JSON braces in YAML', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /Convert to YAML/ }));
    settle();
    expect(text()).toBe('');
    expect(tab()).toMatchObject({ language: 'yaml', content: '' });
  });

  it('typing after the switch is saved', () => {
    open();
    pick('YAML');
    type('name: cadence\n');
    settle();
    expect(text()).toBe('name: cadence\n');
    expect(tab()).toMatchObject({ language: 'yaml', content: 'name: cadence\n' });
  });

  it.each([
    ['json', 'YAML', '{\n  "a": 1\n}\n'],
    ['json', 'YAML', '{ broken'],
    ['json', 'YAML', '[]'],
    ['yaml', 'JSON', 'a: 1\n'],
    ['yaml', 'JSON', '# only a comment\n'],
    ['yaml', 'JSON', '{}\n'],
  ] as const)('keeps written text byte for byte (%s to %s: %j)', (language, target, content) => {
    open({ language, content });
    pick(target);
    settle();
    expect(text()).toBe(content);
    expect(tab()).toMatchObject({ language: target.toLowerCase(), content });
  });

  it('keeps text typed a moment ago, while the saved copy still looks empty', () => {
    open();
    type('a: 1');
    expect(tab().content).toBe(EMPTY_JSON);
    pick('YAML');
    settle();
    expect(text()).toBe('a: 1');
    expect(tab()).toMatchObject({ language: 'yaml', content: 'a: 1' });
  });

  it('text erased before the switch can still be brought back with undo', () => {
    open();
    type('{"a":1}');
    settle(); // a pause, so typing and erasing are two undo steps
    type('');
    pick('YAML');
    settle();
    act(() => void undo(views()[0]!));
    settle();
    expect(text()).toContain('{"a":1}');
    expect(tab().content).toBe(text());
  });

  it('empty Diff sides follow the language in Diff and in Edit mode', () => {
    open();
    fireEvent.click(screen.getByRole('tab', { name: 'Diff' }));
    expect([text(0), text(1)]).toEqual([EMPTY_JSON, EMPTY_JSON]);
    pick('YAML');
    settle();
    expect([text(0), text(1)]).toEqual(['', '']);
    expect(tab()).toMatchObject({ language: 'yaml', content: '', diffContentLeft: '', diffContent: '' });
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    expect(text()).toBe('');
    pick('JSON');
    settle();
    expect(tab()).toMatchObject({ content: EMPTY_JSON, diffContentLeft: EMPTY_JSON, diffContent: EMPTY_JSON });
  });

  it('Diff opened for the first time after a switch still starts from the edit text', () => {
    open();
    pick('YAML');
    type('a: 1\n');
    settle();
    fireEvent.click(screen.getByRole('tab', { name: 'Diff' }));
    expect([text(0), text(1)]).toEqual(['a: 1\n', 'a: 1\n']);
  });

  it('a Diff side with content and an edit buffer with content are not touched', () => {
    open({ content: '{"edit":1}', diffContentLeft: '{"left":1}', diffContent: EMPTY_JSON, mode: 'diff' });
    type('{"left":2}');
    pick('YAML');
    settle();
    expect([text(0), text(1)]).toEqual(['{"left":2}', '']);
    expect(tab()).toMatchObject({ content: '{"edit":1}', diffContentLeft: '{"left":2}', diffContent: '' });
  });

  it('with Align keys on, an empty side is still saved as empty', () => {
    open({ mode: 'diff' });
    fireEvent.click(screen.getByRole('button', { name: 'Align keys' }));
    pick('YAML');
    settle();
    expect(tab()).toMatchObject({ language: 'yaml', diffContentLeft: '', diffContent: '' });
  });
});
