import { useCallback, useEffect, useState } from 'react';

const LS_NAV_COLLAPSED = 'cadence.sidebar.collapsed.v1';

export function navPreferenceKey(userId: string) {
  return `${LS_NAV_COLLAPSED}:${userId}`;
}

/** The user's explicit choice: true = icon-only rail, false = full sidebar, null = never chose. */
function readPreference(userId: string): boolean | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(navPreferenceKey(userId));
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

/**
 * Whether the user picked the collapsed or the full sidebar, remembered per user on this device.
 * Until they choose, `null` lets the window width decide. A device-only convenience: nothing here
 * touches workspace data, and unreadable or unwritable storage just means "no choice".
 */
export function useNavPreference(userId: string): [boolean | null, (collapsed: boolean) => void] {
  const [preference, setPreference] = useState<boolean | null>(() => readPreference(userId));

  useEffect(() => {
    setPreference(readPreference(userId));
  }, [userId]);

  const choose = useCallback(
    (collapsed: boolean) => {
      setPreference(collapsed);
      if (!userId) return;
      try {
        localStorage.setItem(navPreferenceKey(userId), String(collapsed));
      } catch {
        /* ignore */
      }
    },
    [userId],
  );

  return [preference, choose];
}
