import { filterFocusTodayItems } from '../../lib/planningMatrix';
import type { TodoItem } from '../../model';
import type { TrayFocusItem } from '../../vite-env';

/** The menu bar menu lists at most this many Today focus tasks (owner decision K8). */
export const TRAY_FOCUS_MAX = 5;

/**
 * The first Today focus tasks, in the same order the Planning strip and Home show them
 * (`filterFocusTodayItems` keeps the workspace order). Only ids, titles and the done flag leave
 * the renderer; main trims and cuts titles again before showing them.
 */
export function buildTrayFocusSummary(todoItems: readonly TodoItem[]): TrayFocusItem[] {
  return filterFocusTodayItems([...todoItems])
    .slice(0, TRAY_FOCUS_MAX)
    .map((item) => ({ id: item.id, title: item.title, done: item.status === 'done' }));
}

/** Stable key used to skip sending a summary main already has. */
export function trayFocusSummaryKey(items: readonly TrayFocusItem[]): string {
  return JSON.stringify(items.map((i) => [i.id, i.title, i.done]));
}
