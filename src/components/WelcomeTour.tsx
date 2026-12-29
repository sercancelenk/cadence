/**
 * Welcome tour — a 3-step "you just signed up, here's what Cadence is"
 * walkthrough that ONLY shows on the very first authenticated load
 * per account. After it's dismissed (any of the three exit paths) we
 * stamp `cadence.tour.completed.v1=<accountId>` and never show it
 * again on this device.
 *
 * Why this exists:
 *   The app is genuinely complex (teams, todos, notes, AI assistant).
 *   Without a tour, new users land on an empty workspace and bounce.
 *   Three short cards in a row are enough to set expectations and point
 *   at optional setup (AI key, backups) without being annoying.
 *
 * Hard constraints:
 *   - Must NOT block first-paint. It mounts after `AppData.ready` and
 *     decides "should I show" from localStorage synchronously.
 *   - New sign-ups stash recovery codes in sessionStorage; the tour
 *     injects a mandatory "save your codes" step before the rest can be
 *     skipped. If the tour is suppressed (returning device) but codes
 *     are still pending, only the recovery step is shown.
 *   - Must be theme-aware. Reuses existing `.btn`, `.card`, and
 *     `.surface` tokens (no inline colours).
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAccount } from '../AccountContext';
import { RecoveryCodesPanel } from './RecoveryCodesPanel';
import { useMobileWeb } from '../lib/runtime';
import {
  clearPendingRecoveryCodes,
  readPendingRecoveryCodes,
} from '../lib/pendingRecoveryCodes';
import { reportRecoveryCodesSaved } from '../lib/wayBack';
import { PRESET_LABELS, useFeatures, type PresetName } from '../lib/features';
import { t, tx } from '../lib/i18n';

const COMPLETED_KEY = 'cadence.tour.completed.v1';

function readCompletedAccountIds(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(COMPLETED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function markCompleted(accountId: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const ids = readCompletedAccountIds();
  if (ids.includes(accountId)) return;
  try {
    window.localStorage.setItem(COMPLETED_KEY, JSON.stringify([...ids, accountId]));
  } catch {
    /* QuotaExceededError on private mode — fine, we just show the tour again */
  }
}

export function WelcomeTour() {
  const { user } = useAccount();
  const { managed, hasUserPreset, setPreset, features } = useFeatures();
  // On the phone companion surface we show a deliberately shorter tour:
  // the mandatory recovery step (if any) plus a single "what is this"
  // card. Deeper setup belongs on the desktop host.
  const mobileWeb = useMobileWeb();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [chosenPreset, setChosenPreset] = useState<PresetName | null>(null);
  const [pendingRecovery, setPendingRecovery] = useState<string[] | null>(() => readPendingRecoveryCodes());
  const [recoveryAcknowledged, setRecoveryAcknowledged] = useState(false);
  // The recovery step is consumed once the user advances past it, but we must
  // keep it in the `steps` array for the rest of the tour. Removing it mid-flow
  // shifts every subsequent index and pushes `step` out of bounds — which threw
  // "Cannot read properties of undefined" right after sign-up. Track completion
  // with a flag instead of mutating `pendingRecovery`.
  const [recoveryDone, setRecoveryDone] = useState(false);
  // Choosing a preset flips `hasUserPreset` to true, which would otherwise drop
  // the profile step from `steps` on the next render (another index shift). Snap
  // the value when the tour opens so the step list length stays stable.
  const initialHasUserPresetRef = useRef<boolean | null>(null);

  // Decide ONCE on mount whether this run should show the tour. We
  // recompute only when the account changes (e.g. user signs out
  // and signs back in).
  const shouldShowTour = useMemo(() => {
    if (!user) return false;
    // If the user already picked an "App profile" preset on this device
    // (e.g. they completed an earlier tour and just signed up under a
    // new account) we still want to show the welcome cards, but the
    // policy/preset step itself becomes informational instead of a
    // forced choice.
    return !readCompletedAccountIds().includes(user.id);
  }, [user]);

  const shouldOpen = shouldShowTour || !!pendingRecovery;

  useEffect(() => {
    if (shouldOpen) setOpen(true);
  }, [shouldOpen]);

  useEffect(() => {
    setPendingRecovery(readPendingRecoveryCodes());
    setRecoveryAcknowledged(false);
    setRecoveryDone(false);
    setStep(0);
    initialHasUserPresetRef.current = null;
  }, [user?.id]);

  if (!open || !user) return null;

  // Lazily freeze whether the profile step is needed (see ref declaration).
  if (initialHasUserPresetRef.current === null) {
    initialHasUserPresetRef.current = hasUserPreset;
  }

  const dismiss = () => {
    setOpen(false);
    if (shouldShowTour) markCompleted(user.id);
  };

  type Step = {
    title: string;
    body: ReactNode;
    /** Step-specific override for the "advance" button label. */
    nextLabel?: string;
    /** Whether the Next button is allowed to proceed (e.g. preset chosen). */
    nextEnabled?: boolean;
    /** Recovery step — must be completed before Skip / dismiss. */
    isRecovery?: boolean;
  };

  // Three-step tour, with an EXTRA first step injected when the user
  // hasn't yet chosen a preset and isn't on a managed device. That step
  // is the single source of truth for "where will you use Cadence?".
  const steps: Step[] = [];

  const needsProfileStep = !managed && !initialHasUserPresetRef.current && shouldShowTour;

  if (needsProfileStep) {
    steps.push({
      title: t('Where will you use Cadence?'),
      body: (
        <>
          <p>
            {t(
              'Pick the profile that matches your situation. Cadence ships with three sensible defaults; you can change this any time from Settings → App profile.',
            )}
          </p>
          <div className="welcome-tour__presets">
            {(['personal', 'work-standard', 'work-strict'] as PresetName[]).map((p) => {
              const label = PRESET_LABELS[p];
              const isSelected = chosenPreset === p;
              return (
                <button
                  key={p}
                  type="button"
                  className={`welcome-tour__preset${isSelected ? ' welcome-tour__preset--selected' : ''}`}
                  onClick={() => {
                    setChosenPreset(p);
                    setPreset(p);
                  }}
                  aria-pressed={isSelected}
                >
                  <span className="welcome-tour__preset-title">{label.title}</span>
                  <span className="welcome-tour__preset-desc">{label.description}</span>
                </button>
              );
            })}
          </div>
        </>
      ),
      nextEnabled: chosenPreset !== null,
    });
  } else if (managed && shouldShowTour) {
    steps.push({
      title: t('Welcome to Cadence'),
      body: (
        <>
          <p>
            {tx(
              "<b>This device is managed by your organization.</b> Sync, AI, export and update settings have been pre-configured for you — you don't need to set anything up. Anything that doesn't appear in Settings has been disabled by your administrator.",
              { b: (c) => <strong>{c}</strong> },
            )}
          </p>
          <p className="muted small">
            {t(
              'See Settings → App profile for the full list of enabled features and the policy file governing this device.',
            )}
          </p>
        </>
      ),
    });
  }

  if (pendingRecovery) {
    steps.push({
      title: t('Save your recovery codes'),
      isRecovery: true,
      body: (
        <>
          <p>
            {tx(
              'Your account is set up with <b>recovery codes</b> — like a crypto wallet seed phrase. They are the only way to reset your password on this device without a backup export.',
              { b: (c) => <strong>{c}</strong> },
            )}
          </p>
          <RecoveryCodesPanel
            embedded
            codes={pendingRecovery}
            onAcknowledgedChange={setRecoveryAcknowledged}
          />
        </>
      ),
      nextEnabled: recoveryAcknowledged,
      nextLabel: t('I saved them — continue'),
    });
  }

  if (shouldShowTour) {
  steps.push({
    title: needsProfileStep ? t("Here's what Cadence is") : t('Welcome to Cadence'),
    body: (
      <>
        <p>
          {t(
            'Cadence is a local-first workspace for managing teams, notes, and to-dos. Everything you create lives on your device by default — nothing leaves it unless you choose.',
          )}
        </p>
        <ul className="welcome-tour__bullets">
          <li>{tx('<b>To-dos</b> with reminders, schedules, and status tracking.', { b: (c) => <strong>{c}</strong> })}</li>
          <li>{tx('<b>Notes</b> with optional passphrase-protected encryption.', { b: (c) => <strong>{c}</strong> })}</li>
          <li>
            {mobileWeb
              ? tx('<b>Agenda</b> and quick capture — your desktop stays the full workspace.', {
                  b: (c) => <strong>{c}</strong>,
                })
              : tx('<b>Teams</b>, people, agendas, and analytics.', { b: (c) => <strong>{c}</strong> })}
          </li>
        </ul>
      </>
    ),
  });

  if (!mobileWeb) {
  steps.push({
    title: t('A couple of next steps (all optional)'),
    body: (
      <>
        <p>{t("You can start using Cadence right now without configuring anything. When you're ready:")}</p>
        <ul className="welcome-tour__bullets">
          <li>
            {tx(
              'Use <link>Settings → Data & backup</link> to export or merge a portable backup when you want to move data between devices.',
              { link: (c) => <Link to="/settings">{c}</Link> },
            )}
          </li>
          {features.ai ? (
            <li>{t('Connect AI in Settings → AI Assistant if you want help with your notes and tasks.')}</li>
          ) : null}
          <li>
            {tx('See <link>Settings → App profile</link> to review which features are enabled on this device.', {
              link: (c) => <Link to="/settings">{c}</Link>,
            })}
          </li>
          <li>
            {tx('Read the <link>user guide</link> for backups and recovery codes.', {
              link: (c) => <Link to="/guide">{c}</Link>,
            })}
          </li>
        </ul>
      </>
    ),
  });
  } // !mobileWeb

  } // shouldShowTour

  // Defensive: if the step list ever shrinks below `step` (e.g. a future
  // conditional step), don't crash — just close instead of dereferencing
  // `undefined`.
  const cur = steps[step];
  if (!cur) return null;
  const isLast = step === steps.length - 1;
  const nextAllowed = cur.nextEnabled !== false;
  const hasOutstandingRecovery = !!pendingRecovery && !recoveryDone;
  const canSkip = !cur.isRecovery && !hasOutstandingRecovery;

  const advance = () => {
    if (cur.isRecovery) {
      reportRecoveryCodesSaved();
      clearPendingRecoveryCodes();
      setRecoveryDone(true);
      setRecoveryAcknowledged(false);
    }
    setStep((s) => s + 1);
  };

  const finish = () => {
    if (cur.isRecovery) {
      reportRecoveryCodesSaved();
      clearPendingRecoveryCodes();
      setRecoveryDone(true);
    }
    dismiss();
  };

  return (
    <div className="welcome-tour__backdrop" role="dialog" aria-modal="true" aria-labelledby="welcome-tour-title">
      <div className={`welcome-tour__card surface${cur.isRecovery ? ' welcome-tour__card--recovery' : ''}`}>
        <div className="welcome-tour__progress">
          {steps.map((_, i) => (
            <span
              key={i}
              className={`welcome-tour__dot ${i === step ? 'welcome-tour__dot--active' : ''}`}
              aria-hidden="true"
            />
          ))}
        </div>
        <h2 id="welcome-tour-title" className="welcome-tour__title">
          {cur.title}
        </h2>
        <div className="welcome-tour__body">{cur.body}</div>
        <div className="welcome-tour__actions">
          {canSkip ? (
            <button type="button" className="app-modal__btn-cancel" onClick={dismiss}>
              {t('Skip')}
            </button>
          ) : (
            <span />
          )}
          {!isLast ? (
            <button
              type="button"
              className="app-modal__btn-confirm"
              disabled={!nextAllowed}
              onClick={advance}
            >
              {cur.nextLabel ?? t('Next')}
            </button>
          ) : (
            <button
              type="button"
              className="app-modal__btn-confirm"
              disabled={!nextAllowed}
              onClick={finish}
            >
              {t('Get started')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
