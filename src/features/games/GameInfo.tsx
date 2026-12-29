import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { pushDismissLayer } from './dismissStack';
import { t } from '../../lib/i18n';

export { focusWithinOrNowhere } from './dismissStack';

export type GameInfoContent = {
  /** Three or four short lines. */
  rules: readonly string[];
  /** A tiny illustration; decorative, the rules carry the meaning. */
  example?: ReactNode;
};

/**
 * The "i" button next to a game's title and the small how-to-play dialog it opens.
 * Opens with Enter or Space (it is a real button), closes with Escape, the Close button or a press
 * outside, and returns focus to the button. While open, focus sits inside the dialog, so the board's
 * own key handlers never see a key press.
 */
export function GameInfo({ game, content }: { game: string; content: GameInfoContent }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogId = useId();

  const close = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    closeRef.current?.focus({ preventScroll: true });
    const popLayer = pushDismissLayer({
      root: () => rootRef.current,
      dismiss: (restoreFocus) => close(restoreFocus),
      focusInside: () => closeRef.current?.focus({ preventScroll: true }),
    });
    const onPress = (e: Event) => {
      if (e.target instanceof Node && rootRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => {
      popLayer();
      document.removeEventListener('pointerdown', onPress, true);
    };
  }, [open]);

  return (
    <div className="games-info" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="games-info__btn"
        aria-label={t('How to play')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={() => (open ? close(true) : setOpen(true))}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden focusable="false">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 11v5.5" />
          <circle cx="12" cy="7.6" r="0.6" fill="currentColor" />
        </svg>
      </button>
      {open ? (
        <div
          id={dialogId}
          className="games-info__panel"
          role="dialog"
          aria-label={t('How to play {game}', { game })}
          onKeyDown={(e) => {
            // One focusable control: keep focus in the dialog rather than letting Tab leave it.
            if (e.key === 'Tab') {
              e.preventDefault();
              closeRef.current?.focus();
            }
          }}
        >
          <h2 className="games-info__title">{t('How to play')}</h2>
          <ul className="games-info__rules">
            {content.rules.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {content.example ? <div className="games-info__example">{content.example}</div> : null}
          <button ref={closeRef} type="button" className="games-btn games-btn--ghost games-info__close" onClick={() => close(true)}>
            {t('Close')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
