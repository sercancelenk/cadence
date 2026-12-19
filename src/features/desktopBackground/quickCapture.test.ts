import { describe, expect, it, vi } from 'vitest';
import { addNote as addNoteFn, addTodoItem as addTodoItemFn, patchNote as patchNoteFn } from '../../actions';
import { normalizeData, type AppData, type TodoGroup } from '../../model';
import { QUICK_ADD_LAST_LIST_KEY, pickQuickAddGroupId } from '../../lib/quickAddTarget';
import { RICH_TEXT_TASK_TITLE_MAX } from '../../lib/richTextSelectionTask';
import { plainTextToBodyFields } from './quickCaptureBody';
import {
  QUICK_CAPTURE_TEXT_MAX,
  applyQuickCapture,
  createCaptureLedger,
  parseQuickCaptureRequest,
  quickCaptureNoteFields,
  quickCaptureRequestId,
  quickCaptureTaskArgs,
  workspaceHasQuickCapture,
  type QuickCaptureDeps,
} from './quickCapture';

const T = '2026-01-01T00:00:00.000Z';

function workspace(): AppData {
  const d = normalizeData(null);
  return {
    ...d,
    todoGroups: [
      { id: 'g-archived', name: 'Old', sortOrder: 0, archived: true, createdAt: T },
      { id: 'g-work', name: 'Work', sortOrder: 2, createdAt: T },
      { id: 'g-home', name: 'Home', sortOrder: 1, createdAt: T },
    ],
    todoItems: [
      { id: 't-old', groupId: 'g-home', title: 'Existing task', status: 'todo', done: false, createdAt: T, updatedAt: T },
    ],
    notes: [{ id: 'n-old', title: 'Existing', body: 'kept body', locked: false, pinned: false, createdAt: T, updatedAt: T }],
  };
}

/** Deps backed by the real AppData actions, like AppDataContext's `update`. */
function harness(start: AppData = workspace(), opts: { blocked?: boolean; stored?: string | null } = {}) {
  let data = start;
  let seq = 0;
  const deps: QuickCaptureDeps = {
    addNote: () => {
      const id = `new-${(seq += 1)}`;
      if (!opts.blocked) data = addNoteFn(data, id);
      return id;
    },
    patchNote: (id, patch) => {
      if (opts.blocked) return false;
      data = patchNoteFn(data, id, patch);
      return true;
    },
    addTodoItem: (groupId, title, extras) => {
      if (opts.blocked) return false;
      data = addTodoItemFn(data, groupId, title, extras);
      return true;
    },
    getLatestSnapshot: () => data,
    isPersistBlocked: () => opts.blocked === true,
    readStoredGroupId: () => opts.stored ?? null,
    toBodyFields: plainTextToBodyFields,
  };
  return { deps, get: () => data };
}

describe('parseQuickCaptureRequest', () => {
  it('accepts a well-formed request and rejects anything else', () => {
    expect(parseQuickCaptureRequest({ requestId: 'r1', captureId: 'capture-c1', mode: 'note', text: 'hi' })).toEqual({
      requestId: 'r1',
      captureId: 'capture-c1',
      mode: 'note',
      text: 'hi',
    });
    expect(parseQuickCaptureRequest({ requestId: 'r1', captureId: 'capture-c1', mode: 'event', text: 'hi' })).toBeNull();
    expect(parseQuickCaptureRequest({ requestId: '', captureId: 'capture-c1', mode: 'note', text: 'hi' })).toBeNull();
    expect(parseQuickCaptureRequest({ requestId: 'r1', mode: 'note', text: 'hi' })).toBeNull();
    expect(parseQuickCaptureRequest({ requestId: 'r1', captureId: 'capture-c1', mode: 'task', text: 7 })).toBeNull();
    expect(
      parseQuickCaptureRequest({
        requestId: 'r1',
        captureId: 'capture-c1',
        mode: 'task',
        text: 'x'.repeat(QUICK_CAPTURE_TEXT_MAX + 1),
      }),
    ).toBeNull();
    expect(parseQuickCaptureRequest(null)).toBeNull();
  });

  it('still finds the request id to answer a malformed request', () => {
    expect(quickCaptureRequestId({ requestId: 'r9', mode: 'nope' })).toBe('r9');
    expect(quickCaptureRequestId({ mode: 'note' })).toBeNull();
  });
});

describe('createCaptureLedger', () => {
  it('creates a capture id once: a repeat after success answers ok without creating', async () => {
    const ledger = createCaptureLedger();
    const create = vi.fn(async () => ({ ok: true as const }));
    await expect(ledger.run('capture-c1', create)).resolves.toEqual({ ok: true });
    await expect(ledger.run('capture-c1', create)).resolves.toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('a repeat while the first attempt runs shares its outcome', async () => {
    const ledger = createCaptureLedger();
    let finish: (v: { ok: true }) => void = () => undefined;
    const create = vi.fn(() => new Promise<{ ok: true }>((resolve) => (finish = resolve)));
    const first = ledger.run('capture-c1', create);
    const second = ledger.run('capture-c1', create);
    finish({ ok: true });
    await expect(first).resolves.toEqual({ ok: true });
    await expect(second).resolves.toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('forgets a failed attempt so the retry creates, and keeps ids apart', async () => {
    const ledger = createCaptureLedger();
    const failing = vi.fn(async () => ({ ok: false as const, error: 'not-writable' as const }));
    await expect(ledger.run('capture-c1', failing)).resolves.toEqual({ ok: false, error: 'not-writable' });
    const create = vi.fn(async () => ({ ok: true as const }));
    await ledger.run('capture-c1', create);
    await ledger.run('c2', create);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('turns a throwing create into failed, and remembers only the most recent ids', async () => {
    const ledger = createCaptureLedger(2);
    await expect(
      ledger.run('boom', async () => {
        throw new Error('x');
      }),
    ).resolves.toEqual({ ok: false, error: 'failed' });
    const create = vi.fn(async () => ({ ok: true as const }));
    await ledger.run('a', create);
    await ledger.run('b', create);
    await ledger.run('c', create);
    await ledger.run('a', create); // 'a' was dropped to keep two
    expect(create).toHaveBeenCalledTimes(4);
  });
});

describe('quickCaptureNoteFields', () => {
  it('stores the text as the body and its first line as the title, like Quick add', () => {
    const f = quickCaptureNoteFields('Groceries\r\nmilk\neggs', plainTextToBodyFields)!;
    expect(f.title).toBe('Groceries');
    expect(f.bodyFormat).toBe('prosemirror');
    expect(f.bodyPlainText).toContain('milk');
    expect(f.bodyPlainText).toContain('eggs');
    expect(JSON.parse(f.body).type).toBe('doc');
  });

  it('is null for blank text', () => {
    expect(quickCaptureNoteFields('  \n\t', plainTextToBodyFields)).toBeNull();
  });
});

describe('quickCaptureTaskArgs', () => {
  it('uses the first non-empty line as the title and the rest as the description', () => {
    const a = quickCaptureTaskArgs('\n  Call   the bank \nask about fees\nand the card', plainTextToBodyFields)!;
    expect(a.title).toBe('Call the bank');
    expect(a.extras?.bodyFormat).toBe('prosemirror');
    expect(a.extras?.bodyPlainText).toContain('ask about fees');
    expect(a.extras?.bodyPlainText).not.toContain('Call the bank');
  });

  it('has no description for a one-line task', () => {
    expect(quickCaptureTaskArgs('Pay rent', plainTextToBodyFields)).toEqual({ title: 'Pay rent', extras: undefined });
  });

  it('keeps the whole text as the description when the first line is cut for the title', () => {
    const long = `${'word '.repeat(60)}end`;
    const a = quickCaptureTaskArgs(long, plainTextToBodyFields)!;
    expect(a.title.length).toBeLessThanOrEqual(RICH_TEXT_TASK_TITLE_MAX);
    expect(a.extras?.bodyPlainText).toContain('end');
  });

  it('is null for blank text', () => {
    expect(quickCaptureTaskArgs(' \n ', plainTextToBodyFields)).toBeNull();
  });
});

describe('pickQuickAddGroupId', () => {
  const groups: TodoGroup[] = workspace().todoGroups;
  it('uses the remembered active list, else the first active list by order, else any list', () => {
    expect(QUICK_ADD_LAST_LIST_KEY).toBe('cadence.quickadd.lastList');
    expect(pickQuickAddGroupId(groups, 'g-work')).toBe('g-work');
    expect(pickQuickAddGroupId(groups, 'g-archived')).toBe('g-home');
    expect(pickQuickAddGroupId(groups, null)).toBe('g-home');
    expect(pickQuickAddGroupId([groups[0]!], null)).toBe('g-archived');
    expect(pickQuickAddGroupId([], 'g-work')).toBe('');
  });
});

describe('applyQuickCapture', () => {
  it('adds one new note and leaves every existing note and task as it was', () => {
    const before = workspace();
    const h = harness(before);
    expect(applyQuickCapture({ mode: 'note', text: 'Idea\nmore', captureId: 'capture-cap-1' }, h.deps)).toEqual({ ok: true });
    const after = h.get();
    expect(after.notes).toHaveLength(2);
    expect(after.notes.find((n) => n.id === 'n-old')).toEqual(before.notes[0]);
    expect(after.todoItems).toEqual(before.todoItems);
    const created = after.notes.find((n) => n.id !== 'n-old')!;
    expect(created).toMatchObject({
      title: 'Idea',
      locked: false,
      pinned: false,
      bodyFormat: 'prosemirror',
      quickCaptureId: 'capture-cap-1',
    });
    expect(created.bodyPlainText).toContain('more');
  });

  it('adds one new task to the Quick add list and leaves the rest as it was', () => {
    const before = workspace();
    const h = harness(before, { stored: 'g-work' });
    expect(applyQuickCapture({ mode: 'task', text: 'Book flights\nfor May', captureId: 'capture-cap-1' }, h.deps)).toEqual({ ok: true });
    const after = h.get();
    expect(after.notes).toEqual(before.notes);
    expect(after.todoItems.find((t) => t.id === 't-old')).toEqual(before.todoItems[0]);
    const created = after.todoItems.find((t) => t.id !== 't-old')!;
    expect(created).toMatchObject({
      groupId: 'g-work',
      title: 'Book flights',
      status: 'todo',
      done: false,
      quickCaptureId: 'capture-cap-1',
    });
    expect(created.bodyPlainText).toContain('for May');
  });

  it('creates nothing when the workspace is write-protected', () => {
    const before = workspace();
    const h = harness(before, { blocked: true });
    expect(applyQuickCapture({ mode: 'note', text: 'x', captureId: 'capture-cap-1' }, h.deps)).toEqual({ ok: false, error: 'not-writable' });
    expect(applyQuickCapture({ mode: 'task', text: 'x', captureId: 'capture-cap-1' }, h.deps)).toEqual({ ok: false, error: 'not-writable' });
    expect(h.get()).toBe(before);
  });

  it('refuses blank text and a workspace with no list', () => {
    const before = { ...workspace(), todoGroups: [] };
    const h = harness(before);
    expect(applyQuickCapture({ mode: 'note', text: '   ', captureId: 'capture-cap-1' }, h.deps)).toEqual({ ok: false, error: 'empty' });
    expect(applyQuickCapture({ mode: 'task', text: 'Task', captureId: 'capture-cap-1' }, h.deps)).toEqual({ ok: false, error: 'no-list' });
    expect(h.get()).toBe(before);
  });
});

/**
 * A main window reload while a capture is in flight: main answers 'unconfirmed', the quick capture window
 * retries with the same captureId, and the new document's in-memory ledger is empty. The marker stored on
 * the created item decides; the fresh ledger alone would create it a second time.
 */
describe('quick capture retry across a main window reload', () => {
  async function retryAfterReload(saved: AppData, mode: 'note' | 'task') {
    const h = harness(saved, { stored: 'g-work' });
    const ledger = createCaptureLedger(); // the reloaded document's ledger: empty
    const outcome = await ledger.run('capture-cap-1', async () =>
      applyQuickCapture({ mode, text: 'Idea\nmore', captureId: 'capture-cap-1' }, h.deps),
    );
    return { outcome, after: h.get() };
  }

  it('answers ok and creates nothing when the note the first attempt created was saved', async () => {
    const first = harness(workspace());
    expect(applyQuickCapture({ mode: 'note', text: 'Idea\nmore', captureId: 'capture-cap-1' }, first.deps)).toEqual({ ok: true });
    // What the reloaded document loads from disk: the saved workspace, through the real parser.
    const saved = normalizeData(JSON.parse(JSON.stringify(first.get())));
    expect(saved.notes.filter((n) => n.quickCaptureId === 'capture-cap-1')).toHaveLength(1);
    const { outcome, after } = await retryAfterReload(saved, 'note');
    expect(outcome).toEqual({ ok: true });
    expect(after).toBe(saved);
  });

  it('answers ok and creates nothing when the task the first attempt created was saved', async () => {
    const first = harness(workspace(), { stored: 'g-work' });
    expect(applyQuickCapture({ mode: 'task', text: 'Idea\nmore', captureId: 'capture-cap-1' }, first.deps)).toEqual({ ok: true });
    const saved = normalizeData(JSON.parse(JSON.stringify(first.get())));
    const { outcome, after } = await retryAfterReload(saved, 'task');
    expect(outcome).toEqual({ ok: true });
    expect(after).toBe(saved);
    expect(after.todoItems.filter((t) => t.quickCaptureId === 'capture-cap-1')).toHaveLength(1);
  });

  it('creates it when the reload lost the unsaved item (no marker on disk), so nothing is swallowed', async () => {
    const saved = workspace(); // the first attempt's item never reached disk
    for (const mode of ['note', 'task'] as const) {
      const { outcome, after } = await retryAfterReload(saved, mode);
      expect(outcome).toEqual({ ok: true });
      const created = mode === 'note'
        ? after.notes.filter((n) => n.quickCaptureId === 'capture-cap-1')
        : after.todoItems.filter((t) => t.quickCaptureId === 'capture-cap-1');
      expect(created).toHaveLength(1);
    }
  });

  it('a different capture is not taken for one already created', () => {
    const first = harness(workspace());
    applyQuickCapture({ mode: 'note', text: 'One', captureId: 'capture-cap-1' }, first.deps);
    expect(applyQuickCapture({ mode: 'note', text: 'One', captureId: 'capture-cap-2' }, first.deps)).toEqual({ ok: true });
    expect(first.get().notes.filter((n) => n.quickCaptureId)).toHaveLength(2);
  });

  it('a write-protected workspace still refuses, even when the marker is there', () => {
    const first = harness(workspace());
    applyQuickCapture({ mode: 'note', text: 'One', captureId: 'capture-cap-1' }, first.deps);
    const blocked = harness(first.get(), { blocked: true });
    expect(applyQuickCapture({ mode: 'note', text: 'One', captureId: 'capture-cap-1' }, blocked.deps)).toEqual({
      ok: false,
      error: 'not-writable',
    });
  });

  it('workspaceHasQuickCapture ignores an empty id and items without a marker', () => {
    const d = workspace();
    expect(workspaceHasQuickCapture(d, '')).toBe(false);
    expect(workspaceHasQuickCapture(d, 'capture-cap-1')).toBe(false);
    expect(workspaceHasQuickCapture({ notes: d.notes }, 'capture-cap-1')).toBe(false);
  });
});

/** In-app creation paths do not get the marker: only quick capture writes it. */
describe('normal Quick add / note / task creation is unchanged', () => {
  it('addTodoItem without a capture id writes no quickCaptureId key', () => {
    const after = addTodoItemFn(workspace(), 'g-work', 'Plain', { body: 'b', bodyFormat: 'markdown' });
    const created = after.todoItems.find((t) => t.title === 'Plain')!;
    expect('quickCaptureId' in created).toBe(false);
  });

  it('addNote + patchNote without a capture id writes no quickCaptureId key', () => {
    let d = addNoteFn(workspace(), 'n-plain');
    d = patchNoteFn(d, 'n-plain', { title: 'T', body: 'B' });
    expect('quickCaptureId' in d.notes.find((n) => n.id === 'n-plain')!).toBe(false);
  });

  it('a saved workspace without markers round-trips with the same bytes', () => {
    const d = workspace();
    const once = JSON.stringify(normalizeData(JSON.parse(JSON.stringify(d))));
    const twice = JSON.stringify(normalizeData(JSON.parse(once)));
    expect(twice).toBe(once);
    expect(once).not.toContain('quickCaptureId');
  });
});
