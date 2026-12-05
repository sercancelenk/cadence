/**
 * Per-user storage for the games feature. One localStorage object per user holds a slot per game
 * (best results and the game in progress). This is a per-viewer convenience only: it never touches
 * workspace data, a failed read means defaults, and a failed write is ignored.
 */

export type GameId = '2048' | 'pathway' | 'sudoku';

const KEY_PREFIX = 'cadence.games.v1';

export function gamesKey(userId: string): string {
  return `${KEY_PREFIX}:${userId}`;
}

/** The stored root object, or an empty one when missing, unreadable or not a plain object. */
function readRoot(userId: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(gamesKey(userId));
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Returns `parse(slot)`; `fallback` when userId is empty, storage throws, JSON is malformed, the slot is missing or `parse` returns null. Never throws. */
export function readGameSlot<T>(userId: string, game: GameId, parse: (raw: unknown) => T | null, fallback: T): T {
  if (!userId) return fallback;
  try {
    const root = readRoot(userId);
    if (!Object.prototype.hasOwnProperty.call(root, game)) return fallback;
    const parsed = parse(root[game]);
    return parsed === null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

/** Read-modify-write of the one object; other games' slots are preserved byte-for-value. No-op when userId is empty. Swallows storage errors. */
export function writeGameSlot<T>(userId: string, game: GameId, value: T): void {
  if (!userId) return;
  try {
    const root = readRoot(userId);
    root[game] = value;
    localStorage.setItem(gamesKey(userId), JSON.stringify(root));
  } catch {
    /* ignore: the game keeps working in memory */
  }
}
