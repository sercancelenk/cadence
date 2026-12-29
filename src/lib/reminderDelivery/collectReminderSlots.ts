import type { AppData } from '../../core/model';
import { t } from '../i18n';
import { isReminderSlotNotified, reminderNotifyKey } from '../reminderNotify';
import { teamPersonWorkspacePath, withItemFocus } from '../teamPaths';
import type { ReminderSlot } from './types';

function isTodoOpen(status: string | undefined): boolean {
  return status !== 'done' && status !== 'cancelled';
}

/** Future reminder slots for OS / service-worker scheduling. */
export function collectFutureReminderSlots(appData: AppData, nowMs = Date.now()): ReminderSlot[] {
  const notified = appData.notifiedReminderIds;
  const peopleById = new Map(appData.people.map((p) => [p.id, p]));
  const teamsById = new Map(appData.teams.map((team) => [team.id, team]));
  const todoGroupsById = new Map(appData.todoGroups.map((g) => [g.id, g]));
  const out: ReminderSlot[] = [];

  for (const todo of appData.todoItems) {
    if (todo.archived === true || !todo.remindAt || !isTodoOpen(todo.status)) continue;
    const ts = Date.parse(todo.remindAt);
    if (Number.isNaN(ts) || ts <= nowMs) continue;
    if (isReminderSlotNotified(notified, todo.id, todo.remindAt)) continue;
    const group = todoGroupsById.get(todo.groupId);
    const label = group?.name || t('Todo');
    out.push({
      slotKey: reminderNotifyKey(todo.id, todo.remindAt),
      itemId: todo.id,
      source: 'todo',
      remindAt: todo.remindAt,
      title: t('Todo reminder'),
      body: `${label}: ${todo.title?.trim() || t('(untitled)')}`,
      repeat: todo.remindRepeat,
      deepLinkPath: `/todos?focus=${encodeURIComponent(todo.id)}`,
    });
  }

  for (const it of appData.items) {
    if (!it.remindAt || it.done || it.archived === true) continue;
    const ts = Date.parse(it.remindAt);
    if (Number.isNaN(ts) || ts <= nowMs) continue;
    if (isReminderSlotNotified(notified, it.id, it.remindAt)) continue;
    const person = peopleById.get(it.personId);
    const team = person ? teamsById.get(person.teamId) : undefined;
    const label = [team?.name, person?.name].filter(Boolean).join(' · ') || t('Item');
    const kindTitle = it.kind === 'task' ? t('Task reminder') : t('Reminder');
    const deepLinkPath =
      person && person.teamId
        ? withItemFocus(teamPersonWorkspacePath(person.teamId, person), it.id)
        : null;
    out.push({
      slotKey: reminderNotifyKey(it.id, it.remindAt),
      itemId: it.id,
      source: 'team-item',
      remindAt: it.remindAt,
      title: kindTitle,
      body: `${label}: ${it.title?.trim() || t('(untitled)')}`,
      repeat: it.remindRepeat,
      deepLinkPath,
    });
  }

  out.sort((a, b) => Date.parse(a.remindAt) - Date.parse(b.remindAt));
  return out;
}
