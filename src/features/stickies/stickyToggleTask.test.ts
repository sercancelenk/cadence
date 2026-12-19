import { describe, expect, it, vi } from 'vitest';
import { serializeRichDoc, type RichTextDoc } from '../../lib/richText';
import { normalizeData } from '../../core/model';
import { patchNote } from '../../core/actions';
import type { AppData, Note } from '../../model';
import {
  applyStickyToggle,
  onlyTaskCheckedDiffers,
  parseStickyToggleRequest,
  stickyToggleRequestId,
  toggleTaskInProseMirrorBody,
  type StickyToggleDeps,
} from './stickyToggleTask';

const t = (text: string, marks?: RichTextDoc['marks']): RichTextDoc => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const para = (...content: RichTextDoc[]): RichTextDoc => ({ type: 'paragraph', content });
const taskItem = (checked: boolean, ...content: RichTextDoc[]): RichTextDoc => ({ type: 'taskItem', attrs: { checked }, content });

/**
 * A stored body shaped like what the editor saves (marks, a link, a date chip, an image with an
 * attachment id, nested tasks, a table, a code block), with a key order JSON.stringify keeps.
 */
const richDoc: RichTextDoc = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [t('Trip')] },
    para(
      t('Pack '),
      t('light', [{ type: 'bold' }]),
      t(' — see '),
      t('list', [{ type: 'link', attrs: { href: 'https://example.com', target: '_blank', rel: 'noopener', class: null } }]),
      { type: 'dateChip', attrs: { iso: '2026-12-24', label: 'Dec 24' } },
    ),
    {
      type: 'taskList',
      content: [
        taskItem(false, para(t('passport'))),
        taskItem(true, para(t('tickets')), { type: 'taskList', content: [taskItem(false, para(t('seat')))] }),
        taskItem(false, para(t('charger '), t('usb-c', [{ type: 'code' }]))),
      ],
    },
    { type: 'image', attrs: { src: 'cadence-attachment://a1', alt: 'map', title: null, attachmentId: 'a1', width: 320 } },
    {
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [para(t('a'))] }] },
        { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: [120] }, content: [para(t('1.50'))] }] },
      ],
    },
    { type: 'codeBlock', attrs: { language: 'ts' }, content: [t('const n = 1e3;')] },
  ],
};
const body = serializeRichDoc(richDoc);

function makeNote(over: Partial<Note> = {}): Note {
  return {
    id: 'n1',
    title: 'Trip',
    body,
    bodyFormat: 'prosemirror',
    bodyPlainText: 'Trip …',
    locked: false,
    pinned: true,
    groupId: undefined,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    ...over,
  };
}

function workspace(notes: Note[]): AppData {
  return { ...normalizeData(null), notes };
}

/** Deps backed by the real `patchNote` action on an in-memory workspace. */
function depsFor(data: { current: AppData }, overrides: Partial<StickyToggleDeps> = {}): StickyToggleDeps {
  return {
    getLatestSnapshot: () => data.current,
    isPersistBlocked: () => false,
    patchNoteBody: (id, nextBody) => {
      data.current = patchNote(data.current, id, { body: nextBody });
      return true;
    },
    ...overrides,
  };
}

describe('toggleTaskInProseMirrorBody', () => {
  it('changes exactly one checked attribute and nothing else in the body JSON', () => {
    const result = toggleTaskInProseMirrorBody(body, 2, true);
    expect(result.ok && result.changed).toBe(true);
    if (!result.ok || !result.changed) return;

    // The task count is the same and only task 2 ("seat") flipped.
    const before = JSON.parse(body) as RichTextDoc;
    const after = JSON.parse(result.body) as RichTextDoc;
    // Put the old value back on the new tree: the two trees are then identical.
    const walk = (n: RichTextDoc, out: RichTextDoc[]) => {
      if (n.type === 'taskItem') out.push(n);
      for (const c of n.content ?? []) walk(c, out);
      return out;
    };
    const beforeTasks = walk(before, []);
    const afterTasks = walk(after, []);
    expect(afterTasks.map((t) => t.attrs?.checked)).toEqual([false, true, true, false]);
    expect(beforeTasks.map((t) => t.attrs?.checked)).toEqual([false, true, false, false]);
    afterTasks[2]!.attrs = { ...afterTasks[2]!.attrs, checked: false };
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).toBe(body);

    // At string level: the stored JSON differs only in that one value.
    // Task 2 ("seat") holds the second `"checked":false` of the stored string (task 1 is checked).
    const at = [...body.matchAll(/"checked":false/g)][1]!.index!;
    expect(result.body).toBe(`${body.slice(0, at)}"checked":true${body.slice(at + '"checked":false'.length)}`);
  });

  it('is a no-op when the task already has that state', () => {
    expect(toggleTaskInProseMirrorBody(body, 1, true)).toEqual({ ok: true, changed: false });
  });

  it('refuses a task number that is not there as stale, and a non-ProseMirror body as invalid', () => {
    expect(toggleTaskInProseMirrorBody(body, 4, true)).toEqual({ ok: false, error: 'stale' });
    expect(toggleTaskInProseMirrorBody('- [ ] a', 0, true)).toEqual({ ok: false, error: 'invalid' });
  });

  it('onlyTaskCheckedDiffers rejects any other change', () => {
    const other = body.replace('passport', 'passports');
    expect(onlyTaskCheckedDiffers(body, other, 0, false)).toBe(false);
    const ok = toggleTaskInProseMirrorBody(body, 0, true);
    if (!ok.ok || !ok.changed) throw new Error('expected a change');
    expect(onlyTaskCheckedDiffers(body, ok.body, 0, true)).toBe(true);
    expect(onlyTaskCheckedDiffers(body, ok.body, 1, true)).toBe(false);
  });
});

describe('applyStickyToggle', () => {
  const base = { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: '2026-12-19T10:00:00.000Z' };

  it('saves through patchNote and leaves every other note field as it was', () => {
    const other = makeNote({ id: 'n2', title: 'Other', body: '' });
    const data = { current: workspace([makeNote(), other]) };
    const before = data.current.notes[0]!;
    expect(applyStickyToggle(base, depsFor(data))).toEqual({ ok: true });
    const after = data.current.notes[0]!;
    const { body: bodyBefore, updatedAt: _u1, ...restBefore } = before;
    const { body: bodyAfter, updatedAt: _u2, ...restAfter } = after;
    expect(restAfter).toEqual(restBefore);
    expect(onlyTaskCheckedDiffers(bodyBefore, bodyAfter, 0, true)).toBe(true);
    expect(after.updatedAt >= before.updatedAt).toBe(true);
    expect(data.current.notes[1]).toBe(other);
  });

  it('refuses a stale revision and writes nothing', () => {
    const data = { current: workspace([makeNote()]) };
    const patch = vi.fn(() => true);
    const outcome = applyStickyToggle({ ...base, baseRevision: '2026-12-18T00:00:00.000Z' }, depsFor(data, { patchNoteBody: patch }));
    expect(outcome).toEqual({ ok: false, error: 'stale' });
    expect(patch).not.toHaveBeenCalled();
  });

  it('never touches a locked note, an archived note, a missing note or a markdown note', () => {
    const patch = vi.fn(() => true);
    const run = (n: Note, req = base) =>
      applyStickyToggle(req, depsFor({ current: workspace([n]) }, { patchNoteBody: patch }));
    expect(run(makeNote({ locked: true, body: '' }))).toEqual({ ok: false, error: 'locked' });
    expect(run(makeNote({ archived: true }))).toEqual({ ok: false, error: 'not-found' });
    expect(run(makeNote({ id: 'other' }))).toEqual({ ok: false, error: 'not-found' });
    expect(run(makeNote({ body: '- [ ] a', bodyFormat: 'markdown' }))).toEqual({ ok: false, error: 'invalid' });
    expect(patch).not.toHaveBeenCalled();
  });

  it('refuses while saving is blocked, and reports a save that did not happen', () => {
    const data = { current: workspace([makeNote()]) };
    expect(applyStickyToggle(base, depsFor(data, { isPersistBlocked: () => true }))).toEqual({ ok: false, error: 'unavailable' });
    expect(applyStickyToggle(base, depsFor(data, { patchNoteBody: () => false }))).toEqual({ ok: false, error: 'failed' });
  });
});

describe('parseStickyToggleRequest', () => {
  const good = { requestId: 'r1', noteId: 'n1', taskIndex: 3, checked: false, baseRevision: '2026-12-19T10:00:00.000Z' };

  it('accepts a well-formed request', () => {
    expect(parseStickyToggleRequest(good)).toEqual(good);
  });

  it('rejects malformed fields but still finds the request id to answer', () => {
    for (const bad of [
      { ...good, taskIndex: -1 },
      { ...good, taskIndex: 1.5 },
      { ...good, taskIndex: 10000 },
      { ...good, checked: 'yes' },
      { ...good, noteId: '' },
      { ...good, baseRevision: 42 },
      { ...good, requestId: 'x'.repeat(101) },
    ]) {
      expect(parseStickyToggleRequest(bad)).toBeNull();
    }
    expect(stickyToggleRequestId({ requestId: 'r9', noteId: 5 })).toBe('r9');
    expect(stickyToggleRequestId(null)).toBeNull();
  });
});
