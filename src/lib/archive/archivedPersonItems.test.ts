import { describe, expect, it } from 'vitest';
import type { AppData, Item } from '../../core/model';
import { collectAgendaEntries } from '../agendaEntries';
import { distinctCategoriesForTeam } from '../categories';
import { collectActivityRecords } from '../todoActivityReport';
import { summarizeTeamMembers } from '../teamMemberSummary';
import { collectPersonContext } from '../ai/personContext';
import { retrieve } from '../ai/retrieve';
import { collectFutureReminderSlots } from '../reminderDelivery/collectReminderSlots';
import { collectReferencedAttachmentIds } from '../richTextAttachmentIndex';
import { serializeRichDoc } from '../richText';

const T = '2026-05-01T00:00:00.000Z';
const NOW = Date.parse('2026-05-31T12:00:00.000Z');
const FUTURE = '2026-05-31T14:00:00.000Z';

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id,
  personId: 'p1',
  kind: 'task',
  title: id,
  body: '',
  done: false,
  createdAt: T,
  updatedAt: T,
  ...over,
});

const data = (items: Item[]): AppData =>
  ({
    version: 3,
    teams: [{ id: 't1', name: 'Eng', createdAt: T }],
    people: [{ id: 'p1', teamId: 't1', name: 'Alex', createdAt: T }],
    items,
    notifiedReminderIds: [],
    todoGroups: [],
    todoItems: [],
    notes: [],
    utilityDocumentTabs: [],
  }) as unknown as AppData;

const visible = item('visible', { category: 'Keep', dueAt: FUTURE, remindAt: FUTURE });
const hidden = item('hidden', {
  category: 'Hidden',
  dueAt: FUTURE,
  remindAt: FUTURE,
  title: 'zanzibar secret',
  archived: true,
  archivedAt: T,
});
const both = () => data([visible, hidden]);

describe('archived team items are ignored by the consumers', () => {
  it('agenda', () => {
    const keys = collectAgendaEntries(both(), { now: new Date(NOW) }).map((e) => e.key);
    expect(keys.some((k) => k.includes('hidden'))).toBe(false);
    expect(keys.some((k) => k.includes('visible'))).toBe(true);
  });

  it('categories', () => {
    expect(distinctCategoriesForTeam(both(), 't1')).toEqual(['Keep']);
  });

  it('activity report records', () => {
    const records = collectActivityRecords(both(), { source: 'team' });
    expect(records.map((r) => r.id)).toEqual(['visible']);
  });

  it('team member summary counts', () => {
    const open = (d: AppData) => summarizeTeamMembers(d, 't1', NOW).reduce((n, m) => n + m.openTasks, 0);
    expect(open(both())).toBe(open(data([visible])));
  });

  it('person context for AI', () => {
    const c = collectPersonContext(both(), 'p1', { now: new Date(NOW), weeks: 8 });
    expect(c.entries.map((e) => e.title)).toEqual(['visible']);
  });

  it('AI retrieval', () => {
    expect(retrieve(both(), 'zanzibar', { includePeople: true } as never)).toEqual([]);
    const unarchived = data([{ ...hidden, archived: undefined, archivedAt: undefined }]);
    expect(retrieve(unarchived, 'zanzibar', { includePeople: true } as never).length).toBeGreaterThan(0);
  });

  it('reminders: archived items do not notify, and remindAt is kept for restore', () => {
    const d = both();
    expect(collectFutureReminderSlots(d, NOW).map((s) => s.itemId)).toEqual(['visible']);
    expect(d.items.find((i) => i.id === 'hidden')?.remindAt).toBe(FUTURE);
  });
});

describe('attachment index stays unfiltered', () => {
  it('still references images in an archived item body', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: { attachmentId: 'note-abc-111111111111', src: 'cadence-attachment://note-abc-111111111111' },
        },
      ],
    };
    const archivedWithImage = item('img', {
      archived: true,
      archivedAt: T,
      body: serializeRichDoc(doc),
      bodyFormat: 'prosemirror',
    });
    expect(collectReferencedAttachmentIds(data([archivedWithImage]))).toContain('note-abc-111111111111');
  });
});
