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
  act(async () =>
    void fireEvent.click(within(screen.getByRole('group', { name: 'Language' })).getByText(name)),
  );
const chosen = () =>
  screen.getByRole('group', { name: 'Language' }).querySelector('[aria-current="true"]')!.textContent;
/** Undo / redo the way the app does it: through the key binding, which Diff links across both sides. */
const press = (key: 'z' | 'y', index = 0) =>
  act(() => {
    const event = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true });
    views()[index]!.contentDOM.dispatchEvent(event);
  });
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
  const JSON_TEXT = '{"name":"cadence","tags":["a","b"]}';
  const YAML_TEXT = 'name: cadence\ntags:\n  - a\n  - b\n';
  const JSON_PRETTY = '{\n  "name": "cadence",\n  "tags": [\n    "a",\n    "b"\n  ]\n}\n';

  it('the buttons convert the text, there and back, and there is no Convert button', async () => {
    open({ content: JSON_TEXT });
    const names = within(screen.getByRole('toolbar')).getAllByRole('button', { name: /JSON, |YAML/ });
    expect(names.map((button) => button.getAttribute('aria-label'))).toEqual(['JSON, current language', 'Convert to YAML']);
    await pick('YAML');
    expect(text()).toBe(YAML_TEXT);
    expect(tab()).toMatchObject({ language: 'yaml', content: YAML_TEXT });
    expect(screen.getByText('Converted to YAML')).toBeTruthy();
    await pick('JSON');
    settle();
    expect(text()).toBe(JSON_PRETTY);
    expect(tab()).toMatchObject({ language: 'json', content: JSON_PRETTY });
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('clicking the language that is already chosen does nothing', async () => {
    open({ content: JSON_TEXT });
    const before = JSON.stringify(tab());
    await pick('JSON');
    settle();
    expect(JSON.stringify(tab())).toBe(before);
  });

  it('an untouched new document follows the language, there and back', async () => {
    open();
    expect(text()).toBe(EMPTY_JSON);
    await pick('YAML');
    settle();
    expect(text()).toBe('');
    expect(tab()).toMatchObject({ language: 'yaml', content: '' });
    await pick('JSON');
    settle();
    expect(text()).toBe(EMPTY_JSON);
    expect(tab()).toMatchObject({ language: 'json', content: EMPTY_JSON });
  });

  it.each([
    ['YAML pasted while JSON is chosen', 'json', 'YAML', 'a: 1 # mine\nb:   0644\n'],
    ['broken YAML pasted while JSON is chosen', 'json', 'YAML', 'a: [1\nb: 2'],
    ['plain words while JSON is chosen', 'json', 'YAML', 'hello there'],
    ['compact JSON pasted while YAML is chosen', 'yaml', 'JSON', '{"id":12345678901234567890,"a":1}'],
    ['broken JSON pasted while YAML is chosen', 'yaml', 'JSON', '{"a": 1,, "b"'],
  ] as const)('only corrects the label, byte for byte: %s', async (_name, language, target, content) => {
    open({ language, content });
    await pick(target);
    expect(screen.getByText(/only the label changed/)).toBeTruthy();
    settle();
    expect(text()).toBe(content);
    expect(tab()).toMatchObject({ language: target.toLowerCase(), content });
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it.each([
    ['json', 'YAML', '{\n  "a": 1\n  "b": 2\n}', /Not converted, nothing changed\. .*line 3/i],
    ['yaml', 'JSON', 'a: 1\n  b: 2\n', /Not converted, nothing changed\. .*line/i],
    ['yaml', 'JSON', 'a: 1\n---\nb: 2\n', /Not converted, nothing changed\. .*multiple documents/i],
  ] as const)('broken %s is not relabelled %s, and the reason is shown', async (language, target, content, notice) => {
    open({ language, content });
    const before = JSON.stringify(tab());
    await pick(target);
    expect(screen.getByText(notice)).toBeTruthy();
    expect(chosen()).toBe(language.toUpperCase());
    settle();
    expect(text()).toBe(content);
    expect(JSON.stringify(tab())).toBe(before);
  });

  it('almost-JSON with a trailing comma becomes real YAML', async () => {
    open({ content: '{"a": 1, "b": [true,],}' });
    await pick('YAML');
    expect(tab()).toMatchObject({ language: 'yaml', content: 'a: 1\nb:\n  - true\n' });
  });

  it('converts text typed a moment ago, while the saved copy is still older', async () => {
    open();
    type('{"a":1}');
    expect(tab().content).toBe(EMPTY_JSON);
    await pick('YAML');
    expect(tab()).toMatchObject({ language: 'yaml', content: 'a: 1\n' });
    settle();
    expect(text()).toBe('a: 1\n');
    expect(tab()).toMatchObject({ language: 'yaml', content: 'a: 1\n' });
  });

  it('typing after the switch is saved', async () => {
    open();
    await pick('YAML');
    type('name: cadence\n');
    settle();
    expect(tab()).toMatchObject({ language: 'yaml', content: 'name: cadence\n' });
  });

  it('undo and redo move the text and the language together', async () => {
    open({ content: JSON_TEXT });
    await pick('YAML');
    type(`${YAML_TEXT}more: 1\n`);
    settle();
    press('z');
    expect(tab()).toMatchObject({ language: 'yaml' });
    expect(text()).toBe(YAML_TEXT);
    press('z');
    expect(text()).toBe(JSON_TEXT);
    expect(tab()).toMatchObject({ language: 'json', content: JSON_TEXT });
    expect(chosen()).toBe('JSON');
    settle();
    expect(tab()).toMatchObject({ language: 'json', content: JSON_TEXT });
    press('y');
    settle();
    expect(text()).toBe(YAML_TEXT);
    expect(tab()).toMatchObject({ language: 'yaml', content: YAML_TEXT });
    type('last: 1\n');
    settle();
    expect(tab()).toMatchObject({ language: 'yaml', content: 'last: 1\n' });
  });

  it('undo cannot mix the old text into a change from outside', async () => {
    open({ content: '{"name":"x"}' });
    await pick('YAML');
    await click(/^Format YAML/);
    act(() => store.set(patchStructuredTab(store.data as AppData, 'a', { content: 'other: 2\n' })));
    for (const key of ['z', 'z', 'z', 'y', 'y'] as const) press(key);
    settle();
    expect(text()).toBe('other: 2\n');
    expect(tab()).toMatchObject({ language: 'yaml', content: 'other: 2\n' });
    type('mine: 3\n');
    settle();
    press('z');
    settle();
    expect(tab().content).toBe('other: 2\n');
  });

  it('undo after a label correction or an empty switch keeps text and language matched', async () => {
    open({ content: JSON_TEXT });
    type('a: 1\n');
    await pick('YAML');
    press('z');
    expect(tab()).toMatchObject({ language: 'json', content: 'a: 1\n' });
    press('z');
    settle();
    expect(tab()).toMatchObject({ language: 'json', content: JSON_TEXT });
    type('');
    await pick('YAML');
    press('z');
    press('z');
    settle();
    expect(tab()).toMatchObject({ language: 'json', content: JSON_TEXT });
  });
});

describe('the language of Diff', () => {
  setUpEditorTests();
  const DIFF = { mode: 'diff', diffContentLeft: '{"b":1,"a":1}', diffContent: '{"a":2}' } as const;

  it('its buttons convert both sides and leave Edit alone', async () => {
    open({ ...DIFF, content: '{"edit":1}' });
    await pick('YAML');
    settle();
    expect([text(0), text(1)]).toEqual(['b: 1\na: 1\n', 'a: 2\n']);
    expect(tab()).toMatchObject({
      content: '{"edit":1}',
      language: 'json',
      diffLanguage: 'yaml',
      diffContentLeft: 'b: 1\na: 1\n',
      diffContent: 'a: 2\n',
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    expect(chosen()).toBe('JSON');
    expect(text()).toBe('{"edit":1}');
    fireEvent.click(screen.getByRole('tab', { name: 'Diff' }));
    expect(chosen()).toBe('YAML');
  });

  it('switching Edit leaves Diff text in the language it is written in', async () => {
    open({ ...DIFF, mode: 'edit', content: '{"edit":1}' });
    await pick('YAML');
    settle();
    expect(tab()).toMatchObject({ ...DIFF, mode: 'edit', language: 'yaml', content: 'edit: 1\n', diffLanguage: 'json' });
    fireEvent.click(screen.getByRole('tab', { name: 'Diff' }));
    expect(chosen()).toBe('JSON');
    expect(document.querySelectorAll('.structured-text-diff-pane__label--err')).toHaveLength(0);
  });

  it('empty buffers follow from either mode', async () => {
    open();
    fireEvent.click(screen.getByRole('tab', { name: 'Diff' }));
    expect([text(0), text(1)]).toEqual([EMPTY_JSON, EMPTY_JSON]);
    await pick('YAML');
    settle();
    expect([text(0), text(1)]).toEqual(['', '']);
    expect(tab()).toMatchObject({ language: 'yaml', diffLanguage: 'yaml', content: '', diffContentLeft: '', diffContent: '' });
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    await pick('JSON');
    settle();
    expect(tab()).toMatchObject({ language: 'json', diffLanguage: 'json', content: EMPTY_JSON, diffContentLeft: EMPTY_JSON, diffContent: EMPTY_JSON });
  });

  it('Diff opened for the first time starts from the edit text and its language', async () => {
    open();
    await pick('YAML');
    type('a: 1\n');
    settle();
    fireEvent.click(screen.getByRole('tab', { name: 'Diff' }));
    expect([text(0), text(1)]).toEqual(['a: 1\n', 'a: 1\n']);
    expect(chosen()).toBe('YAML');
    expect(tab().diffLanguage).toBe('yaml');
  });

  it('switches neither side when one is broken, and names it', async () => {
    open({ ...DIFF, diffContent: '{"a": ' });
    const before = JSON.stringify(tab());
    await pick('YAML');
    expect(screen.getByText(/Not converted, nothing changed\. Right:/)).toBeTruthy();
    settle();
    expect(JSON.stringify(tab())).toBe(before);
    expect(chosen()).toBe('JSON');
  });

  it('asks once for both sides, and "no" changes nothing', async () => {
    confirmMock.mockResolvedValue(false);
    open({ mode: 'diff', language: 'yaml', diffContentLeft: '# c\na: 1\n', diffContent: 'a: 0644\n' });
    const before = JSON.stringify(tab());
    await pick('JSON');
    settle();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock.mock.calls[0]![0].description).toMatch(/Left: Comments are removed\. Right: Some numbers/);
    expect(JSON.stringify(tab())).toBe(before);
    expect([text(0), text(1)]).toEqual(['# c\na: 1\n', 'a: 0644\n']);
  });

  it('undo and redo take the switch back on both sides at once', async () => {
    open(DIFF);
    await pick('YAML');
    press('z', 1);
    settle();
    expect([text(0), text(1)]).toEqual([DIFF.diffContentLeft, DIFF.diffContent]);
    expect(tab()).toMatchObject({ ...DIFF, diffLanguage: 'json' });
    expect(chosen()).toBe('JSON');
    press('y', 0);
    settle();
    expect(tab()).toMatchObject({ diffLanguage: 'yaml', diffContentLeft: 'b: 1\na: 1\n', diffContent: 'a: 2\n' });
  });

  it('does not undo the switch on one side while the other has newer edits', async () => {
    open(DIFF);
    await pick('YAML');
    type('a: 3\n', 1);
    press('z', 0);
    settle();
    expect(screen.getByText(/other side was edited after/)).toBeTruthy();
    expect(tab()).toMatchObject({ diffLanguage: 'yaml', diffContentLeft: 'b: 1\na: 1\n', diffContent: 'a: 3\n' });
    press('z', 1);
    press('z', 0);
    settle();
    expect(tab()).toMatchObject({ ...DIFF, diffLanguage: 'json' });
  });

  it.each(['off', 'on'])('undo cannot mix old text into an outside change, with Align keys %s', async (align) => {
    open(DIFF);
    await pick('YAML');
    if (align === 'on') await click('Align keys');
    act(() => store.set(patchStructuredTab(store.data as AppData, 'a', { diffContentLeft: 'q: 9\n' })));
    if (align === 'on') await click('Align keys');
    for (const side of [0, 1, 0, 1]) press('z', side);
    settle();
    expect([text(0), text(1)]).toEqual(['q: 9\n', 'a: 2\n']);
    expect(tab()).toMatchObject({ diffLanguage: 'yaml', diffContentLeft: 'q: 9\n', diffContent: 'a: 2\n' });
  });

  it("the app menu's Undo is linked the same way", async () => {
    open(DIFF);
    await pick('YAML');
    act(() => {
      const event = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
      views()[0]!.contentDOM.dispatchEvent(event);
    });
    settle();
    expect(tab()).toMatchObject({ ...DIFF, diffLanguage: 'json' });
  });

  it('with Align keys on, converts the real text and sorts it again', async () => {
    open(DIFF);
    await click('Align keys');
    await pick('YAML');
    settle();
    expect(tab()).toMatchObject({ diffLanguage: 'yaml', diffContentLeft: 'b: 1\na: 1\n', diffContent: 'a: 2\n' });
    expect(text()).toBe('a: 1\nb: 1\n');
    expect(views().map((view) => view.state.readOnly)).toEqual([true, true]);
    press('z');
    expect(text()).toBe('a: 1\nb: 1\n');
    await click('Align keys');
    press('z');
    settle();
    expect(tab()).toMatchObject({ ...DIFF, diffLanguage: 'json' });
  });

  it('text typed just before the switch is converted with it', async () => {
    open(DIFF);
    type('{"left":2}');
    await pick('YAML');
    settle();
    expect(tab()).toMatchObject({ diffContentLeft: 'left: 2\n', diffContent: 'a: 2\n' });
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

  it('turns itself off when a side does not parse', async () => {
    open({ mode: 'diff', diffContentLeft: '{ bad', diffContent: '{"a":1}' });
    await click('Align keys');
    expect(screen.getByText(/needs valid text on both sides/)).toBeTruthy();
    expect(views().map((view) => view.state.readOnly)).toEqual([false, false]);
    expect(text()).toBe('{ bad');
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

describe('a switch that would lose something asks first', () => {
  setUpEditorTests();
  const YAML = '# note\nmode: 0644\n';

  it('changes nothing when the answer is no', async () => {
    confirmMock.mockResolvedValue(false);
    open({ language: 'yaml', content: YAML });
    await pick('JSON');
    settle();
    expect(confirmMock.mock.calls[0]![0].description).toMatch(/Comments are removed and some numbers/);
    expect(text()).toBe(YAML);
    expect(tab()).toMatchObject({ language: 'yaml', content: YAML });
  });

  it('converts when the answer is yes', async () => {
    open({ language: 'yaml', content: YAML });
    await pick('JSON');
    settle();
    expect(tab()).toMatchObject({ language: 'json', content: '{\n  "mode": 644\n}\n' });
    expect(text()).toBe(tab().content);
  });

  it('does not replace text that changed while the question was open', async () => {
    let answer: (ok: boolean) => void = () => {};
    confirmMock.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    open({ language: 'yaml', content: YAML });
    await pick('JSON');
    type('newer: 1\n');
    await act(async () => answer(true));
    settle();
    expect(tab()).toMatchObject({ language: 'yaml', content: 'newer: 1\n' });
  });

  it('does not ask when nothing is lost', async () => {
    open({ language: 'yaml', content: 'a: 1\n' });
    await pick('JSON');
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
    ['Diff text without its own language', { language: 'yaml', content: 'a: 1', diffContentLeft: 'b: 1', diffContent: '{ c' }],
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
    await pick('YAML');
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
    type('{"first":2}');
    await pick('YAML');
    act(() => store.set(setActiveStructuredTab(store.data as AppData, 'b')));
    settle();
    const [a, b] = (store.data as AppData).utilityStructuredTabs!;
    expect(a).toMatchObject({ id: 'a', language: 'yaml', content: 'first: 2\n' });
    expect(b).toMatchObject({ id: 'b', language: 'json', content: '{\n  "second": 1\n}\n' });
    expect(text()).toBe(b!.content);
  });

  it('a question still open when the tab changes converts neither tab', async () => {
    let answer: (ok: boolean) => void = () => {};
    confirmMock.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    open({ language: 'yaml', content: 'a: 1 # c\n' });
    await pick('JSON');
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
      const buttons = language === 'json' ? [/^Pretty-print/, /^Compact/, /^Escape as JSON/] : [/^Format YAML/];
      for (const button of buttons) await click(button);
      await pick(language === 'json' ? 'YAML' : 'JSON');
      settle();
      expect(text()).toBe(content);
      expect(tab()).toMatchObject({ language, content });
      cleanup();
    }
  });
});

describe('any order of actions', () => {
  setUpEditorTests();
  // Seeded, so a failure repeats: the message names the walk and the steps that led to it.
  const random = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const written = (language: string, n: number) => (language === 'json' ? `{"k${n}":[${n}]}` : `k${n}:\n  - ${n}\n`);
  const fits = (language: string, value: string) => {
    if (language === 'yaml') return !value.trimStart().startsWith('{');
    try {
      JSON.parse(value);
      return true;
    } catch {
      return false;
    }
  };

  it.each(Array.from({ length: 12 }, (_, i) => i + 1))('screen, saved text and language agree (walk %i)', async (seed) => {
    const next = random(seed * 7919);
    const steps: string[] = [];
    open(seed % 2 ? {} : { content: '{"start":0}' });
    const inDiff = () => tab().mode === 'diff';
    const language = () => (inDiff() ? (tab().diffLanguage ?? tab().language) : tab().language);
    for (let n = 1; n <= 22; n++) {
      const side = inDiff() && next() < 0.5 ? 1 : 0;
      const roll = next();
      if (roll < 0.25) {
        steps.push(`type ${side}`);
        if (!views()[side]!.state.readOnly) type(written(language(), n), side);
      } else if (roll < 0.45) {
        const target = language() === 'json' ? 'YAML' : 'JSON';
        steps.push(`switch ${target}`);
        await pick(target);
      } else if (roll < 0.65) {
        steps.push(`undo ${side}`);
        press('z', side);
      } else if (roll < 0.72) {
        steps.push(`redo ${side}`);
        press('y', side);
      } else if (roll < 0.79) {
        steps.push('format');
        await click(/^(Pretty-print|Format YAML|Format both)/);
      } else if (roll < 0.87) {
        steps.push('mode');
        fireEvent.click(screen.getByRole('tab', { name: inDiff() ? 'Edit' : 'Diff' }));
      } else if (roll < 0.94 && inDiff()) {
        steps.push('align');
        await click('Align keys');
      } else {
        const field = inDiff() ? (side ? 'diffContent' : 'diffContentLeft') : 'content';
        settle();
        steps.push(`outside ${field}`);
        act(() => store.set(patchStructuredTab(store.data as AppData, 'a', { [field]: written(language(), n + 100) })));
      }
      if (next() < 0.6) {
        settle();
        const where = steps.join(', ');
        const saved = inDiff() ? [tab().diffContentLeft!, tab().diffContent!] : [tab().content];
        if (!views()[0]!.state.readOnly) expect(saved.map((_, i) => text(i)), where).toEqual(saved);
        expect(chosen(), where).toBe(language().toUpperCase());
        expect(fits(tab().language, tab().content), `${where} → ${tab().language}: ${tab().content}`).toBe(true);
        for (const value of [tab().diffContentLeft, tab().diffContent]) {
          if (value !== undefined) expect(fits(tab().diffLanguage ?? tab().language, value), `${where} → ${value}`).toBe(true);
        }
      }
    }
  }, 20_000);
});

describe('Diff: a change from another device right after a language switch', () => {
  setUpEditorTests();
  const outside = (patch: Partial<UtilityStructuredTab>) =>
    act(() => store.set(patchStructuredTab(store.data as AppData, 'a', patch)));

  it('is shown, and typing then keeps it, when the switch left the text as it was', async () => {
    open({ content: 'x: 1\n', mode: 'diff', diffContentLeft: 'a: 1\n', diffContent: 'b: 2\n' });
    await pick('YAML');
    settle();
    expect(tab().diffLanguage).toBe('yaml');

    outside({ diffContentLeft: 'a: 1\nremote: true\n', diffContent: 'b: 2\nremote: true\n' });
    settle();
    expect([text(0), text(1)]).toEqual(['a: 1\nremote: true\n', 'b: 2\nremote: true\n']);

    act(() => views()[0]!.dispatch({ changes: { from: 0, insert: 'z: 0\n' } }));
    act(() => views()[1]!.dispatch({ changes: { from: 0, insert: 'z: 0\n' } }));
    settle();
    expect(tab().diffContentLeft).toBe('z: 0\na: 1\nremote: true\n');
    expect(tab().diffContent).toBe('z: 0\nb: 2\nremote: true\n');
  });

  it('is shown when a real conversion changed only the other side', async () => {
    open({ content: '{"x":1}', mode: 'diff', diffContentLeft: '42\n', diffContent: '{"b":2}' });
    await pick('YAML');
    settle();
    expect(tab().diffContent).toBe('b: 2\n');

    outside({ diffContentLeft: 'remote: 1\n' });
    settle();
    expect(text(0)).toBe('remote: 1\n');
  });
});
