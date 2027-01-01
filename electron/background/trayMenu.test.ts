import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

type MenuItem = {
  label?: string;
  type?: 'separator';
  enabled?: boolean;
  click?: () => void;
  accelerator?: string;
  registerAccelerator?: boolean;
  submenu?: MenuItem[];
};
type State = {
  signedIn: boolean;
  contentAllowed: boolean;
  showFocusInMenu: boolean;
  focusItems: { id: string; title: string; done: boolean }[];
  accelerators?: { quickNote?: string; newTask?: string; toggleCadence?: string; toggleStickies?: string };
  stickies?: { supported: boolean; visible: boolean; pinnedCount: number; items: { noteId: string; title: string }[] };
};
type Handler = (action: string, payload?: { itemId: string }) => void;
const { TRAY_ACTIONS, buildTrayMenuTemplate, buildLinuxTrayMenuTemplate } = require('./trayMenu.cjs') as {
  TRAY_ACTIONS: Record<string, string>;
  buildTrayMenuTemplate: (state: State, onAction: Handler) => MenuItem[];
  buildLinuxTrayMenuTemplate: (onAction: Handler) => MenuItem[];
};

const labels = (items: MenuItem[]) => items.map((i) => (i.type === 'separator' ? '---' : i.label));
const focus = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, done: i === 1 }));
const secretTitles = ['Task 0', '✓ Task 1', 'Task 2'];

describe('agent access in the menu', () => {
  const base = { signedIn: true, contentAllowed: true, showFocusInMenu: false, focusItems: [] };
  const menu = (agentAccess?: { on: boolean; paused: boolean }, over = {}) =>
    labels(buildTrayMenuTemplate({ ...base, ...over, agentAccess } as State, () => undefined)).filter((l) => l?.includes('agent'));

  it('pauses and resumes while it is on, and is absent otherwise', () => {
    expect(menu({ on: true, paused: false })).toEqual(['Pause agent access']);
    expect(menu({ on: true, paused: true })).toEqual(['Resume agent access']);
    expect(menu({ on: false, paused: false })).toEqual([]);
    expect(menu(undefined)).toEqual([]);
    expect(menu({ on: true, paused: false }, { contentAllowed: false })).toEqual([]);
  });
});

describe('buildTrayMenuTemplate', () => {
  it('locked: no content, only a disabled notice, Open and Quit', () => {
    const items = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: false, showFocusInMenu: true, focusItems: focus(3) },
      () => undefined,
    );
    expect(labels(items)).toEqual(['Cadence is locked', 'Open Cadence', '---', 'Quit Cadence']);
    expect(items[0].enabled).toBe(false);
    for (const title of secretTitles) expect(labels(items)).not.toContain(title);
  });

  it('locked with an assistant waiting: says so, and nothing of the question', () => {
    const state = { signedIn: true, contentAllowed: false, showFocusInMenu: true, focusItems: focus(3), agentAccess: { on: true, paused: false, waiting: true } };
    const items = buildTrayMenuTemplate(state, () => undefined);
    expect(labels(items)).toEqual(['Cadence is locked', 'An assistant is waiting for you to unlock', 'Open Cadence', '---', 'Quit Cadence']);
    expect(items[1].enabled).toBe(false);
    expect(labels(buildTrayMenuTemplate({ ...state, signedIn: false }, () => undefined))).toEqual(['Signed out', 'Open Cadence', '---', 'Quit Cadence']);
  });

  it('signed out: no content', () => {
    const items = buildTrayMenuTemplate(
      { signedIn: false, contentAllowed: false, showFocusInMenu: true, focusItems: focus(3) },
      () => undefined,
    );
    expect(labels(items)).toEqual(['Signed out', 'Open Cadence', '---', 'Quit Cadence']);
    expect(items[0].enabled).toBe(false);
  });

  it('signed out wins even if content were somehow allowed', () => {
    const items = buildTrayMenuTemplate(
      { signedIn: false, contentAllowed: true, showFocusInMenu: true, focusItems: focus(2) },
      () => undefined,
    );
    expect(labels(items)[0]).toBe('Signed out');
    expect(labels(items)).not.toContain('Task 0');
  });

  it('unlocked with focus on: at most 5 items, done items marked, then Open Planning', () => {
    const onAction = vi.fn();
    const items = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: true, showFocusInMenu: true, focusItems: focus(7) },
      onAction,
    );
    expect(labels(items)).toEqual([
      'Quick note…',
      'New task…',
      '---',
      "Today's focus",
      'Task 0',
      '✓ Task 1',
      'Task 2',
      'Task 3',
      'Task 4',
      'Open Planning',
      '---',
      'Open Cadence',
      'Settings…',
      '---',
      'Quit Cadence',
    ]);
    expect(items[3].enabled).toBe(false);
    items[5].click?.();
    expect(onAction).toHaveBeenLastCalledWith(TRAY_ACTIONS.OPEN_FOCUS_ITEM, { itemId: 't1' });
  });

  it('unlocked with focus off or no items: no focus section', () => {
    const expected = ['Quick note…', 'New task…', '---', 'Open Cadence', 'Settings…', '---', 'Quit Cadence'];
    const off = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: true, showFocusInMenu: false, focusItems: focus(3) },
      () => undefined,
    );
    expect(labels(off)).toEqual(expected);
    const empty = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: true, showFocusInMenu: true, focusItems: [] },
      () => undefined,
    );
    expect(labels(empty)).toEqual(expected);
  });

  it('names an untitled focus item', () => {
    const items = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: true, showFocusInMenu: true, focusItems: [{ id: 'a', title: '', done: false }] },
      () => undefined,
    );
    expect(labels(items)).toContain('Untitled task');
  });

  it('wires each action', () => {
    const onAction = vi.fn();
    const items = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: true, showFocusInMenu: false, focusItems: [] },
      onAction,
    );
    for (const item of items) item.click?.();
    expect(onAction.mock.calls.map((c) => c[0])).toEqual([
      TRAY_ACTIONS.QUICK_NOTE,
      TRAY_ACTIONS.NEW_TASK,
      TRAY_ACTIONS.OPEN_APP,
      TRAY_ACTIONS.OPEN_SETTINGS,
      TRAY_ACTIONS.QUIT,
    ]);
  });
});

describe('buildTrayMenuTemplate shortcut keys', () => {
  const accelerators = {
    quickNote: 'Control+Alt+Command+N',
    newTask: 'Control+Alt+Command+T',
    toggleCadence: 'Control+Alt+Command+C',
  };
  const keysOf = (items: MenuItem[]) =>
    Object.fromEntries(items.filter((i) => i.accelerator).map((i) => [i.label, [i.accelerator, i.registerAccelerator]]));

  it('shows registered global shortcuts beside their items, display only', () => {
    const items = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: true, showFocusInMenu: false, focusItems: [], accelerators },
      () => undefined,
    );
    expect(keysOf(items)).toEqual({
      'Quick note…': ['Control+Alt+Command+N', false],
      'New task…': ['Control+Alt+Command+T', false],
      'Open Cadence': ['Control+Alt+Command+C', false],
    });
  });

  it('locked menu shows only the Open Cadence keys', () => {
    const items = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: false, showFocusInMenu: false, focusItems: [], accelerators },
      () => undefined,
    );
    expect(keysOf(items)).toEqual({ 'Open Cadence': ['Control+Alt+Command+C', false] });
  });

  it('no keys when none are registered', () => {
    const items = buildTrayMenuTemplate(
      { signedIn: true, contentAllowed: true, showFocusInMenu: false, focusItems: [], accelerators: { quickNote: undefined } },
      () => undefined,
    );
    expect(keysOf(items)).toEqual({});
  });
});

describe('Sticky notes submenu', () => {
  const open = { signedIn: true, contentAllowed: true, showFocusInMenu: false, focusItems: [] };
  const sub = (items: MenuItem[]) => items.find((i) => i.label === 'Sticky notes')?.submenu;

  it('absent when not supported or not given', () => {
    expect(sub(buildTrayMenuTemplate(open, () => undefined))).toBeUndefined();
    expect(
      sub(buildTrayMenuTemplate({ ...open, stickies: { supported: false, visible: false, pinnedCount: 0, items: [] } }, () => undefined)),
    ).toBeUndefined();
  });

  it('never in the locked menu, even if sticky state was passed', () => {
    const items = buildTrayMenuTemplate(
      { ...open, contentAllowed: false, stickies: { supported: true, visible: true, pinnedCount: 1, items: [{ noteId: 'n1', title: 'Secret' }] } },
      () => undefined,
    );
    expect(sub(items)).toBeUndefined();
    expect(JSON.stringify(items)).not.toContain('Secret');
  });

  it('Hide all / Show all with the registered keys, then the pinned titles', () => {
    const onAction = vi.fn();
    const items = buildTrayMenuTemplate(
      {
        ...open,
        accelerators: { toggleStickies: 'Control+Alt+Command+S' },
        stickies: { supported: true, visible: true, pinnedCount: 2, items: [{ noteId: 'n1', title: 'Groceries' }, { noteId: 'n2', title: '' }] },
      },
      onAction,
    );
    expect(labels(items)).toEqual([
      'Quick note…',
      'New task…',
      '---',
      'Sticky notes',
      '---',
      'Open Cadence',
      'Settings…',
      '---',
      'Quit Cadence',
    ]);
    const s = sub(items)!;
    expect(labels(s)).toEqual(['Hide all', '---', 'Groceries', 'Untitled note']);
    expect(s[0]).toMatchObject({ accelerator: 'Control+Alt+Command+S', registerAccelerator: false });
    s[0].click?.();
    s[2].click?.();
    expect(onAction.mock.calls).toEqual([[TRAY_ACTIONS.TOGGLE_STICKIES, undefined], [TRAY_ACTIONS.FOCUS_STICKY, { itemId: 'n1' }]]);
    const hidden = sub(buildTrayMenuTemplate({ ...open, stickies: { supported: true, visible: false, pinnedCount: 2, items: [] } }, () => undefined))!;
    expect(labels(hidden)).toEqual(['Show all']);
    expect(hidden[0].accelerator).toBeUndefined();
  });

  it('nothing pinned: a disabled note', () => {
    const s = sub(buildTrayMenuTemplate({ ...open, stickies: { supported: true, visible: false, pinnedCount: 0, items: [] } }, () => undefined))!;
    expect(s).toEqual([{ label: 'No notes pinned', enabled: false }]);
  });
});

describe('buildLinuxTrayMenuTemplate', () => {
  it('is the unchanged Linux menu', () => {
    const onAction = vi.fn();
    const items = buildLinuxTrayMenuTemplate(onAction);
    expect(labels(items)).toEqual(['Show Cadence', '---', 'Quit Cadence']);
    items[0].click?.();
    items[2].click?.();
    expect(onAction.mock.calls.map((c) => c[0])).toEqual([TRAY_ACTIONS.OPEN_APP, TRAY_ACTIONS.QUIT]);
  });
});
