/**
 * The desktop app's answer to "could this account still be opened if the password were forgotten?"
 * (electron/wayBack.cjs), and when to bring it up. The web app does not encrypt its data, so it has no such risk
 * and none of these calls.
 */
import { STORAGE_PREFIX } from './appBranding';

export type WayBack = {
  atRisk: boolean;
  codes: 'saved' | 'unconfirmed' | 'none';
  /** The newest readable copy outside the app that Cadence knows of, whatever its age. */
  lastCopyAt: string | null;
};

const SNOOZE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const snoozeKey = (userId: string) => `${STORAGE_PREFIX}.wayback.snoozedUntil.${userId}`;

export function wayBackSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.cadence?.accountWayBack === 'function';
}

/** null when it cannot be told; never throws, so a reminder can never get in the way of anything. */
export async function readWayBack(): Promise<WayBack | null> {
  try {
    const r = await window.cadence?.accountWayBack?.();
    return r?.ok ? { atRisk: r.atRisk === true, codes: r.codes ?? 'none', lastCopyAt: r.lastCopyAt ?? null } : null;
  } catch {
    return null;
  }
}

export function wayBackSnoozed(userId: string, now = Date.now()): boolean {
  try {
    const until = Number(localStorage.getItem(snoozeKey(userId)));
    // A date further away than one snooze can only come from a changed clock.
    return until > now && until <= now + SNOOZE_DAYS * DAY_MS;
  } catch {
    return false;
  }
}

export function snoozeWayBack(userId: string, now = Date.now()): void {
  try {
    localStorage.setItem(snoozeKey(userId), String(now + SNOOZE_DAYS * DAY_MS));
  } catch {
    /* no storage: it comes back next time */
  }
}

/** The welcome tour's "I saved these codes" for the codes made at sign-up. */
export function reportRecoveryCodesSaved(): void {
  void window.cadence?.accountRecoveryCodesSaved?.().catch(() => undefined);
}
