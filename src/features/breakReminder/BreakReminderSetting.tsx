import { useId } from 'react';
import { useFeatures } from '../../lib/features';
import { useAccount } from '../../providers/AccountContext';
import { INTERVAL_CHOICES, setBreakReminderEnabled, setBreakReminderInterval } from './breakReminderPrefs';
import { useBreakReminderPrefs } from './useBreakReminder';
import './breakReminder.css';

type Props = {
  /** Wraps the row in its own card, for pages that have no card around it (the Games hub). */
  framed?: boolean;
  /** A rule above the row, for when it follows other controls inside a card (Settings). */
  divided?: boolean;
};

/**
 * The on/off switch and interval choice for the break reminder. Reads and writes the same per-user
 * preference wherever it is shown, and does not exist when the games feature is off.
 */
export function BreakReminderSetting({ framed = false, divided = false }: Props) {
  const { user } = useAccount();
  const { features, loading } = useFeatures();
  const userId = user?.id ?? '';
  const prefs = useBreakReminderPrefs(userId);
  const hintId = useId();
  if (!userId || loading || !features.games) return null;

  const row = (
    <div className={`break-setting${divided ? ' break-setting--divided' : ''}`}>
      <div className="break-setting__text">
        <span className="break-setting__label">Break reminder</span>
        <p className="break-setting__hint muted small" id={hintId}>
          A gentle nudge after a long stretch of work, with a shortcut to Games. Off until you switch it on. This device only.
        </p>
      </div>
      <div className="break-setting__controls">
        <label className="break-setting__switch">
          <input
            type="checkbox"
            role="switch"
            aria-label="Break reminder"
            aria-describedby={hintId}
            checked={prefs.enabled}
            onChange={(e) => setBreakReminderEnabled(userId, e.target.checked)}
          />
          <span aria-hidden>{prefs.enabled ? 'On' : 'Off'}</span>
        </label>
        <div className="seg" role="group" aria-label="Remind me after">
          {INTERVAL_CHOICES.map((min) => (
            <button
              key={min}
              type="button"
              className={`seg__btn${prefs.intervalMin === min ? ' seg__btn--on' : ''}`}
              aria-pressed={prefs.intervalMin === min}
              disabled={!prefs.enabled}
              onClick={() => setBreakReminderInterval(userId, min)}
            >
              {min} min
            </button>
          ))}
        </div>
      </div>
    </div>
  );
  return framed ? <section className="card break-setting__hub" aria-label="Break reminder">{row}</section> : row;
}
