import type { ReactNode } from 'react';
import { formatElapsed } from './useElapsed';
import { t } from '../../lib/i18n';

type SegmentedOption<T extends string | number> = { id: T; label: string; ariaLabel?: string };

/** Size / difficulty selector. Reuses the app's `.seg` look; each option is a toggle button. */
export function GameSegmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="games-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`games-seg__btn${o.id === value ? ' games-seg__btn--on' : ''}`}
          aria-pressed={o.id === value}
          aria-label={o.ariaLabel}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The elapsed time, as one cell of the stats strip. */
export function GameTimer({ ms }: { ms: number }) {
  return (
    <div className="games-stat games-stat--timer">
      {t('Time')}{' '}
      <span role="timer" aria-label={t('Elapsed time')} className="games-stat__time">
        {formatElapsed(ms)}
      </span>
    </div>
  );
}

/** A "Label value" cell of the stats strip. */
export function GameStat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="games-stat">
      {label} <strong>{children}</strong>
    </div>
  );
}

/** The stats strip: timer, solved, best (or score, best) as one aligned row of cells. */
export function GameStats({ children }: { children: ReactNode }) {
  return <div className="games-stats">{children}</div>;
}

/** Time of the best result, or an en dash. */
export function bestLabel(bestMs: number | null): string {
  return bestMs === null ? '–' : formatElapsed(bestMs);
}
