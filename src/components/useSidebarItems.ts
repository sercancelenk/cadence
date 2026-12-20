import { useMemo, useSyncExternalStore } from 'react';
import { useFeatures } from '../lib/features';
import type { SidebarDestination } from './sidebarDestinations';
import {
  parseSidebarItemOverrides,
  readSidebarItemsRaw,
  sidebarDestinationsFor,
  subscribeSidebarItems,
  type SidebarItemOverrides,
} from './sidebarPrefs';

/** The user's stored sidebar choices, live: a change in Settings (or another window) re-renders at once. */
export function useSidebarItemOverrides(userId: string): SidebarItemOverrides {
  const raw = useSyncExternalStore(
    subscribeSidebarItems,
    () => readSidebarItemsRaw(userId),
    () => null,
  );
  return useMemo(() => parseSidebarItemOverrides(raw), [raw]);
}

/**
 * The rows of the desktop sidebar for `userId`: the fixed four plus the optional rows the user keeps,
 * after the Games flag. The lite mobile-web drawer does not use this; it keeps its own full list.
 */
export function useSidebarItems(userId: string): SidebarDestination[] {
  const { features } = useFeatures();
  const overrides = useSidebarItemOverrides(userId);
  return useMemo(
    () => sidebarDestinationsFor({ mobileWeb: false, gamesEnabled: features.games, overrides }),
    [features.games, overrides],
  );
}
