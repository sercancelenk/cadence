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
    expect(parseQuickCaptureRequest({ requestId: 'r1', captureId: 'c1', mode: 'note', text: 'hi' })).toEqual({
      requestId: 'r1',
      captureId: 'c1',
      mode: 'note',
      text: 'hi',
    });
    expect(parseQuickCaptureRequest({ requestId: 'r1', captureId: 'c1', mode: 'event', text: 'hi' })).toBeNull();
    expect(parseQuickCaptureRequest({ requestId: '', captureId: 'c1', mode: 'note', text: 'hi' })).toBeNull();
    expect(parseQuickCaptureRequest({ requestId: 'r1', mode: 'note', text: 'hi' })).toBeNull();
    expect(parseQuickCaptureRequest({ requestId: 'r1', captureId: 'c1', mode: 'task', text: 7 })).toBeNull();
    expect(
      parseQuickCaptureRequest({
        requestId: 'r1',
        captureId: 'c1',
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
    await expect(ledger.run('c1', create)).resolves.toEqual({ ok: true });
    await expect(ledger.run('c1', create)).resolves.toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('a repeat while the first attempt runs shares its outcome', async () => {
    const ledger = createCaptureLedger();
    let finish: (v: { ok: true }) => void = () => undefined;
    const create = vi.fn(() => new Promise<{ ok: true }>((resolve) => (finish = resolve)));
    const first = ledger.run('c1', create);
    const second = ledger.run('c1', create);
    finish({ ok: true });
    await expect(first).resolves.toEqual({ ok: true });
    await expect(second).resolves.toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('forgets a failed attempt so the retry creates, and keeps ids apart', async () => {
    const ledger = createCaptureLedger();
    const failing = vi.fn(async () => ({ ok: false as const, error: 'not-writable' as const }));
    await expect(ledger.run('c1', failing)).resolves.toEqual({ ok: false, error: 'not-writable' });
    const create = vi.fn(async () => ({ ok: true as const }));
    await ledger.run('c1', create);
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
    expect(applyQuickCapture({ mode: 'note', text: 'Idea\nmore' }, h.deps)).toEqual({ ok: true });
    const after = h.get();
    expect(after.notes).toHaveLength(2);
    expect(after.notes.find((n) => n.id === 'n-old')).toEqual(before.notes[0]);
    expect(after.todoItems).toEqual(before.todoItems);
    const created = after.notes.find((n) => n.id !== 'n-old')!;
    expect(created).toMatchObject({ title: 'Idea', locked: false, pinned: false, bodyFormat: 'prosemirror' });
    expect(created.bodyPlainText).toContain('more');
  });

  it('adds one new task to the Quick add list and leaves the rest as it was', () => {
    const before = workspace();
    const h = harness(before, { stored: 'g-work' });
    expect(applyQuickCapture({ mode: 'task', text: 'Book flights\nfor May' }, h.deps)).toEqual({ ok: true });
    const after = h.get();
    expect(after.notes).toEqual(before.notes);
    expect(after.todoItems.find((t) => t.id === 't-old')).toEqual(before.todoItems[0]);
    const created = after.todoItems.find((t) => t.id !== 't-old')!;
    expect(created).toMatchObject({ groupId: 'g-work', title: 'Book flights', status: 'todo', done: false });
    expect(created.bodyPlainText).toContain('for May');
  });

  it('creates nothing when the workspace is write-protected', () => {
    const before = workspace();
    const h = harness(before, { blocked: true });
    expect(applyQuickCapture({ mode: 'note', text: 'x' }, h.deps)).toEqual({ ok: false, error: 'not-writable' });
    expect(applyQuickCapture({ mode: 'task', text: 'x' }, h.deps)).toEqual({ ok: false, error: 'not-writable' });
    expect(h.get()).toBe(before);
  });

  it('refuses blank text and a workspace with no list', () => {
    const before = { ...workspace(), todoGroups: [] };
    const h = harness(before);
    expect(applyQuickCapture({ mode: 'note', text: '   ' }, h.deps)).toEqual({ ok: false, error: 'empty' });
    expect(applyQuickCapture({ mode: 'task', text: 'Task' }, h.deps)).toEqual({ ok: false, error: 'no-list' });
    expect(h.get()).toBe(before);
  });
});
