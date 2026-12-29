import { useEffect, useId, useRef, useState } from 'react';
import { pushDismissLayer } from './dismissStack';
import { t } from '../../lib/i18n';

/**
 * The quiet "End game" pill. With something to lose, the first press swaps it for an inline
 * confirm ("End this game?", "End game", "Keep playing"); without, it ends at once. Escape or
 * "Keep playing" cancels. Focus moves into the confirm, so the board's own key handlers never see a key.
 */
export function GameEnd({ needsConfirm, onEnd }: { needsConfirm: boolean; onEnd: () => void }) {
  const [asking, setAsking] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const questionId = useId();

  // The trigger is re-created when the confirm closes; focus it once it is back.
  const refocus = useRef(false);
  const close = (restoreFocus: boolean) => {
    refocus.current = restoreFocus;
    setAsking(false);
  };
  const cancel = () => close(true);

  useEffect(() => {
    if (asking || !refocus.current) return;
    refocus.current = false;
    triggerRef.current?.focus();
  }, [asking]);

  useEffect(() => {
    if (!asking) return undefined;
    keepRef.current?.focus({ preventScroll: true });
    return pushDismissLayer({
      root: () => groupRef.current,
      dismiss: close,
      focusInside: () => keepRef.current?.focus({ preventScroll: true }),
    });
  }, [asking]);

  if (asking) {
    return (
      <div ref={groupRef} className="games-end" role="group" aria-labelledby={questionId}>
        <span id={questionId} className="games-end__q">
          {t('End this game?')}
        </span>
        <button type="button" className="games-btn games-btn--danger" onClick={onEnd}>
          {t('End game')}
        </button>
        <button ref={keepRef} type="button" className="games-btn games-btn--ghost" onClick={cancel}>
          {t('Keep playing')}
        </button>
      </div>
    );
  }
  return (
    <button ref={triggerRef} type="button" className="games-btn games-btn--quiet" onClick={() => (needsConfirm ? setAsking(true) : onEnd())}>
      {t('End game')}
    </button>
  );
}
