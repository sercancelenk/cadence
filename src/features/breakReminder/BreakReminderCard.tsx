import { useEffect, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFeatures } from '../../lib/features';
import { t } from '../../lib/i18n';
import { PATH_GAMES } from '../../lib/routes';
import { useAccount } from '../../providers/AccountContext';
import { setBreakReminderEnabled } from './breakReminderPrefs';
import { timingFromTestBuild, useBreakReminder, type ReminderTiming } from './useBreakReminder';
import './breakReminder.css';

/** The card goes away by itself after this long. */
export const AUTO_DISMISS_MS = 30_000;

const BUILD_TIMING: ReminderTiming = timingFromTestBuild(import.meta.env.VITE_BREAK_REMINDER_TEST_MS);

type Props = { timing?: ReminderTiming };

/**
 * The break reminder layer: mounted once in the app shell. A small non-modal card, announced
 * politely, that never takes focus. Renders nothing unless the user switched reminders on and the
 * games feature is available.
 */
export function BreakReminderCard({ timing = BUILD_TIMING }: Props) {
  const { user } = useAccount();
  const { features, loading } = useFeatures();
  const userId = user?.id ?? '';
  const { visible, dismiss } = useBreakReminder({ userId, gamesOn: !loading && features.games, timing });
  const navigate = useNavigate();

  useEffect(() => {
    if (!visible) return undefined;
    const id = window.setTimeout(dismiss, AUTO_DISMISS_MS);
    return () => window.clearTimeout(id);
  }, [visible, dismiss]);

  if (!visible) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // Only reached while focus is inside the card, so Escape elsewhere is never taken.
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    dismiss();
  };

  return (
    <div className="break-reminder" role="status" aria-live="polite" onKeyDown={onKeyDown}>
      <p className="break-reminder__text">{t('You have been at it for a while. Time for a short break?')}</p>
      <div className="break-reminder__actions">
        <button
          type="button"
          className="btn btn--primary btn--small"
          onClick={() => {
            dismiss();
            navigate(PATH_GAMES);
          }}
        >
          {t('Play a game')}
        </button>
        <button type="button" className="btn btn--ghost btn--small" onClick={dismiss}>
          {t('Not now')}
        </button>
        <button
          type="button"
          className="break-reminder__off"
          onClick={() => {
            setBreakReminderEnabled(userId, false);
            dismiss();
          }}
        >
          {t('Turn off reminders')}
        </button>
      </div>
    </div>
  );
}
