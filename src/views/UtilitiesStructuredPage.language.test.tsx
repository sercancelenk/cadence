/** Content safety with the real editor, diff pane and reducers (only the app shell is stubbed). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData, type AppData, type UtilityStructuredTab } from '../core/model';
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
const confirmMock = vi.hoisted(() => vi.fn(async (_options: { title: string; description: string }) => true));
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: confirmMock }) }));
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

const click = (name: RegExp | string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));

function setUpEditorTests() {
  beforeEach(() => {
    confirmMock.mockClear();
    confirmMock.mockResolvedValue(true);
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
}

describe('JSON / YAML language switch', () => {
  setUpEditorTests();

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

describe('Format, Compact and Stringify results are saved', () => {
  setUpEditorTests();

  it.each([
    [/^Pretty-print/, '{"a":[1,2]}', '{\n  "a": [\n    1,\n    2\n  ]\n}\n'],
    [/^Compact/, '{\n  "a": 1\n}\n', '{"a":1}\n'],
    [/^Escape as JSON/, '{"a":1}', '"{\\"a\\":1}"\n'],
  ])('%s', async (button, content, expected) => {
    open({ content });
    await click(button);
    expect(text()).toBe(expected);
    expect(tab().content).toBe(expected);
    settle();
    fireEvent.click(screen.getByRole('tab', { name: 'Diff' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    expect(text()).toBe(expected);
    type('{"next":1}');
    settle();
    expect(tab().content).toBe('{"next":1}');
  });

  it('formatting back to the saved text still lets a later outside change in', async () => {
    open({ content: '{"a":1}\n' });
    type('{ "a": 1 }');
    await click(/^Compact/);
    settle();
    expect(tab().content).toBe('{"a":1}\n');
    act(() => store.set(patchStructuredTab(store.data as AppData, 'a', { content: '{"synced":1}' })));
    expect(text()).toBe('{"synced":1}');
  });

  it('Diff Format right after typing saves the formatted text', async () => {
    const saved = '{\n  "a": 1\n}\n';
    open({ mode: 'diff', diffContentLeft: saved, diffContent: saved });
    type('{"a":1}');
    await click(/^Pretty-print both/);
    settle();
    expect(text()).toBe(saved);
    expect(tab().diffContentLeft).toBe(saved);
    act(() => store.set(patchStructuredTab(store.data as AppData, 'a', { diffContentLeft: '{"out":1}' })));
    expect(text()).toBe('{"out":1}');
  });

  it('Diff Format is saved on both sides', async () => {
    open({ mode: 'diff', diffContentLeft: '{"b":1}', diffContent: '{"a":1}' });
    await click(/^Pretty-print both/);
    settle();
    expect(tab()).toMatchObject({ diffContentLeft: '{\n  "b": 1\n}\n', diffContent: '{\n  "a": 1\n}\n' });
  });
});

describe('Align keys is display only', () => {
  setUpEditorTests();
  const LEFT = '# keep me\nb: 1\na: 0644 # why\n';
  const RIGHT = 'b: 1\na: 2\n';

  it('turning it on and off, and undo afterwards, leaves both saved sides as they were', async () => {
    open({ mode: 'diff', language: 'yaml', diffContentLeft: LEFT, diffContent: RIGHT });
    await click('Align keys');
    settle();
    expect(text(1)).toBe('a: 2\nb: 1\n');
    expect(tab()).toMatchObject({ diffContentLeft: LEFT, diffContent: RIGHT });
    await click('Align keys');
    act(() => views().forEach((view) => void undo(view)));
    settle();
    expect([text(0), text(1)]).toEqual([LEFT, RIGHT]);
    expect(tab()).toMatchObject({ diffContentLeft: LEFT, diffContent: RIGHT });
  });

  it('is read-only while on, and gives editing and undo back afterwards', async () => {
    open({ mode: 'diff', diffContentLeft: '{"b":1,"a":"hello"}', diffContent: '{"a":1}' });
    act(() => views()[0]!.dispatch({ changes: { from: 12, to: 13 } })); // "ello"
    expect(text()).toBe('{"b":1,"a":"ello"}');
    await click('Align keys');
    expect(views().map((view) => view.state.readOnly)).toEqual([true, true]);
    act(() => void undo(views()[0]!));
    settle();
    expect(tab().diffContentLeft).toBe('{"b":1,"a":"ello"}');
    await click('Align keys');
    expect(views().map((view) => view.state.readOnly)).toEqual([false, false]);
    expect(text()).toBe('{"b":1,"a":"ello"}');
    act(() => void undo(views()[0]!));
    settle();
    expect(text()).toBe('{"b":1,"a":"hello"}');
    expect(tab().diffContentLeft).toBe('{"b":1,"a":"hello"}');
    type('{"b":2}');
    settle();
    expect(tab().diffContentLeft).toBe('{"b":2}');
  });

  it('keeps text typed just before it is turned on or off', async () => {
    open({ mode: 'diff', diffContentLeft: '{"b":1}', diffContent: '{"a":1}' });
    type('{"z":1,"a":5}');
    await click('Align keys');
    await click('Align keys');
    expect(text()).toBe('{"z":1,"a":5}');
    settle();
    expect(text()).toBe('{"z":1,"a":5}');
    expect(tab().diffContentLeft).toBe('{"z":1,"a":5}');
  });

  it('shows a change from outside, sorted, and keeps it when turned off', async () => {
    open({ mode: 'diff', diffContentLeft: '{"b":1}', diffContent: '{"a":1}' });
    await click('Align keys');
    act(() => store.set(patchStructuredTab(store.data as AppData, 'a', { diffContentLeft: '{"d":1,"c":2}' })));
    expect(JSON.stringify(JSON.parse(text()))).toBe('{"c":2,"d":1}');
    await click('Align keys');
    settle();
    expect(text()).toBe('{"d":1,"c":2}');
    act(() => void undo(views()[0]!));
    expect(text()).toBe('{"d":1,"c":2}');
    expect(tab().diffContentLeft).toBe('{"d":1,"c":2}');
  });

  it('follows an outside change back to the value it was turned on with', async () => {
    open({ mode: 'diff', diffContentLeft: '{"b":1}', diffContent: '{"a":1}' });
    type('{"z":1,"a":5}');
    await click('Align keys');
    settle();
    expect(tab().diffContentLeft).toBe('{"z":1,"a":5}');
    act(() => store.set(patchStructuredTab(store.data as AppData, 'a', { diffContentLeft: '{"b":1}' })));
    await click('Align keys');
    expect(text()).toBe('{"b":1}');
    act(() => void undo(views()[0]!));
    settle();
    expect(text()).toBe('{"b":1}');
    expect(tab().diffContentLeft).toBe('{"b":1}');
  });

  it('leaving Diff while it is on saves nothing but the typed text', async () => {
    open({ mode: 'diff', language: 'yaml', diffContentLeft: LEFT, diffContent: RIGHT });
    type('z: 1 # mine\na: 2\n', 1);
    await click('Align keys');
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    settle();
    expect(tab()).toMatchObject({ diffContentLeft: LEFT, diffContent: 'z: 1 # mine\na: 2\n' });
  });

  it('turns itself off when a side does not parse, also after a language switch', async () => {
    open({ mode: 'diff', diffContentLeft: '{ bad', diffContent: '{"a":1}' });
    await click('Align keys');
    expect(screen.getByText(/needs valid text on both sides/)).toBeTruthy();
    expect(views().map((view) => view.state.readOnly)).toEqual([false, false]);
    expect(text()).toBe('{ bad');
    cleanup();
    open({ mode: 'diff', language: 'yaml', diffContentLeft: LEFT, diffContent: RIGHT });
    await click('Align keys');
    pick('JSON');
    settle();
    expect([text(0), text(1)]).toEqual([LEFT, RIGHT]);
    expect(views().map((view) => view.state.readOnly)).toEqual([false, false]);
    expect(tab()).toMatchObject({ language: 'json', diffContentLeft: LEFT, diffContent: RIGHT });
  });

  it('Format while it is on formats the saved text, not the sorted copy', async () => {
    open({ mode: 'diff', diffContentLeft: '{"id":12345678901234567890,"a":1}', diffContent: '{"a":1}' });
    await click('Align keys');
    await click(/^Pretty-print both/);
    settle();
    const formatted = '{\n  "id": 12345678901234567890,\n  "a": 1\n}\n';
    expect(tab().diffContentLeft).toBe(formatted);
    await click('Align keys');
    expect(text()).toBe(formatted);
  });
});

describe('a Convert that would lose something asks first', () => {
  setUpEditorTests();
  const YAML = '# note\nmode: 0644\n';

  it('changes nothing when the answer is no', async () => {
    confirmMock.mockResolvedValue(false);
    open({ language: 'yaml', content: YAML });
    await click(/Convert to JSON/);
    settle();
    expect(confirmMock.mock.calls[0]![0].description).toMatch(/Comments are removed and some numbers/);
    expect(text()).toBe(YAML);
    expect(tab()).toMatchObject({ language: 'yaml', content: YAML });
  });

  it('converts when the answer is yes', async () => {
    open({ language: 'yaml', content: YAML });
    await click(/Convert to JSON/);
    settle();
    expect(tab()).toMatchObject({ language: 'json', content: '{\n  "mode": 644\n}\n' });
    expect(text()).toBe(tab().content);
  });

  it('does not replace text that changed while the question was open', async () => {
    let answer: (ok: boolean) => void = () => {};
    confirmMock.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    open({ language: 'yaml', content: YAML });
    await click(/Convert to JSON/);
    type('newer: 1\n');
    await act(async () => answer(true));
    settle();
    expect(tab()).toMatchObject({ language: 'yaml', content: 'newer: 1\n' });
  });

  it('does not ask when nothing is lost', async () => {
    open({ language: 'yaml', content: 'a: 1\n' });
    await click(/Convert to JSON/);
    expect(confirmMock).not.toHaveBeenCalled();
    expect(tab()).toMatchObject({ language: 'json', content: '{\n  "a": 1\n}\n' });
  });
});

describe('saved documents, restarts and tab changes', () => {
  setUpEditorTests();
  const reopen = () => {
    cleanup();
    store.data = normalizeData({ version: 2, ...JSON.parse(JSON.stringify(store.data)) });
    render(<UtilitiesStructuredPage />);
  };

  it.each([
    ['a YAML tab still holding the old empty braces', { language: 'yaml', content: '{\n}\n' }],
    ['compact JSON with a long id and a repeated key', { language: 'json', content: '{"id":12345678901234567890,"a":1,"a":2}' }],
    ['YAML with comments', { language: 'yaml', content: '# c\nmode: 0644 # why\n' }],
    ['invalid text', { language: 'json', content: '{ "half": ' }],
    ['no mode, language or diff fields', { content: 'plain' }],
  ])('opening a document saved by an earlier release changes nothing: %s', (_name, saved) => {
    store.data = normalizeData({
      version: 2,
      utilityStructuredTabs: [{ id: 'old', title: 'Old', updatedAt: '2026-10-01T00:00:00.000Z', ...saved }],
      activeStructuredTabId: 'old',
    });
    const before = JSON.stringify((store.data as AppData).utilityStructuredTabs);
    render(<UtilitiesStructuredPage />);
    settle();
    expect(text()).toBe(saved.content);
    fireEvent.click(screen.getByRole('tab', { name: /Old/ }));
    settle();
    expect(JSON.stringify((store.data as AppData).utilityStructuredTabs)).toBe(before);
  });

  it('an empty YAML document and a formatted one come back after a restart', async () => {
    open();
    pick('YAML');
    settle();
    reopen();
    expect(text()).toBe('');
    expect(tab().language).toBe('yaml');
    type('a:   1 # c\n');
    await click(/^Format YAML/);
    reopen();
    expect(text()).toBe('a: 1 # c\n');
  });

  it('typing, Format or a language switch right before another tab opens stays with its own tab', async () => {
    open({ content: '{"first":1}' });
    act(() => store.set(patchStructuredTab(addStructuredTab(store.data as AppData, 'b'), 'b', { content: '{"second":1}' })));
    expect(text()).toBe('{"second":1}');
    await click(/^Pretty-print/);
    act(() => store.set(setActiveStructuredTab(store.data as AppData, 'a')));
    expect(text()).toBe('{"first":1}');
    type('first: 2');
    pick('YAML');
    act(() => store.set(setActiveStructuredTab(store.data as AppData, 'b')));
    settle();
    const [a, b] = (store.data as AppData).utilityStructuredTabs!;
    expect(a).toMatchObject({ id: 'a', language: 'yaml', content: 'first: 2' });
    expect(b).toMatchObject({ id: 'b', language: 'json', content: '{\n  "second": 1\n}\n' });
    expect(text()).toBe(b!.content);
  });

  it('a question still open when the tab changes converts neither tab', async () => {
    let answer: (ok: boolean) => void = () => {};
    confirmMock.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    open({ language: 'yaml', content: 'a: 1 # c\n' });
    await click(/Convert to JSON/);
    act(() => store.set(patchStructuredTab(addStructuredTab(store.data as AppData, 'b'), 'b', { content: '{"b":1}' })));
    await act(async () => answer(true));
    settle();
    const [a, b] = (store.data as AppData).utilityStructuredTabs!;
    expect(a).toMatchObject({ language: 'yaml', content: 'a: 1 # c\n' });
    expect(b).toMatchObject({ language: 'json', content: '{"b":1}' });
  });

  it('invalid text is left alone by every button', async () => {
    for (const [language, content] of [['json', '{ "a": '], ['yaml', 'a: [1\nb: 2']] as const) {
      open({ language, content });
      const buttons = language === 'json' ? [/^Pretty-print/, /^Compact/, /^Escape as JSON/, /Convert to YAML/] : [/^Format YAML/, /Convert to JSON/];
      for (const button of buttons) await click(button);
      settle();
      expect(text()).toBe(content);
      expect(tab()).toMatchObject({ language, content });
      cleanup();
    }
  });
});
