import { useRef, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IcChevronLeft, IcRefresh } from '../../components/icons';
import { PATH_GAMES } from '../../lib/routes';
import { GameEnd } from './GameEnd';
import { GameInfo, type GameInfoContent } from './GameInfo';
import { useBoardKeyFallback } from './useBoardKeyFallback';
import { useStageTilt } from './useStageTilt';
import './games.css';
import { t } from '../../lib/i18n';

export type GameKind = 'sudoku' | 'pathway' | '2048';

type Props = {
  title: string;
  onNewGame: () => void;
  /** Which game this is; picks the surface's tint. */
  game?: GameKind;
  /** Visible, non-live summary (timer, solved, best / score, best): one aligned strip in the top bar. */
  status?: ReactNode;
  /** Size / difficulty selectors and similar, in the top bar. */
  controls?: ReactNode;
  /** One short sentence for screen readers and sighted users alike: a win, game over, a milestone, a refused step. */
  announcement?: string;
  /** "warn" paints the announcement as something to fix; the default is a plain message. */
  announcementTone?: 'info' | 'warn';
  /** How-to-play content; adds the "i" button next to the title. */
  info?: GameInfoContent;
  /** Abandons this game (the page clears its saved game); the frame then goes back to the Games hub. */
  onEndGame?: () => void;
  /** True when ending would throw moves away, so the button asks first. */
  endNeedsConfirm?: boolean;
  /** Secondary actions under the board (Clear, Notes). */
  actions?: ReactNode;
  /** The one-line help text under the board. */
  help?: ReactNode;
  /**
   * The element that handles the game's arrow keys (the board, or the selected cell). When a click leaves
   * focus on the page or a bare part of the card, an arrow press moves focus there and is replayed on it.
   */
  keyTarget?: () => HTMLElement | null;
  children: ReactNode;
};

/**
 * The one surface every game plays on: a rounded, softly tinted card with a top bar (title, info,
 * selector, New game, End game, stats), the board in the middle and secondary actions plus a help
 * line at the bottom. A polite live region sits between the bar and the board.
 */
export function GameFrame({
  title,
  onNewGame,
  game,
  status,
  controls,
  announcement,
  announcementTone = 'info',
  info,
  onEndGame,
  endNeedsConfirm = false,
  actions,
  help,
  keyTarget,
  children,
}: Props) {
  const navigate = useNavigate();
  const surfaceRef = useRef<HTMLElement>(null);
  useBoardKeyFallback(surfaceRef, keyTarget);
  const stageRef = useRef<HTMLDivElement>(null);
  useStageTilt(surfaceRef, stageRef);
  return (
    <div className="page games games-frame">
      <div className="games-frame__bar">
        <Link to={PATH_GAMES} className="games-frame__back">
          <IcChevronLeft size={16} />
          <span>{t('Games')}</span>
        </Link>
      </div>
      <section ref={surfaceRef} className="games-surface" data-game={game}>
        <header className="games-surface__top">
          <div className="games-surface__row">
            <div className="games-frame__heading">
              <h1 className="games-frame__title">{title}</h1>
              {info ? <GameInfo game={title} content={info} /> : null}
            </div>
            <div className="games-frame__btns">
              <button type="button" className="games-btn games-btn--primary games-frame__new" onClick={onNewGame}>
                <IcRefresh size={14} />
                {t('New game')}
              </button>
              {onEndGame ? (
                <GameEnd
                  needsConfirm={endNeedsConfirm}
                  onEnd={() => {
                    onEndGame();
                    navigate(PATH_GAMES);
                  }}
                />
              ) : null}
            </div>
          </div>
          {controls || status ? (
            <div className="games-surface__row games-surface__row--meta">
              {controls}
              {status}
            </div>
          ) : null}
        </header>
        <p className="games-frame__notice" role="status" aria-live="polite" data-tone={announcementTone}>
          {announcement ?? ''}
        </p>
        <div ref={stageRef} className="games-surface__stage">
          {children}
        </div>
        {actions || help ? (
          <footer className="games-surface__foot">
            {actions ? <div className="games-surface__actions">{actions}</div> : null}
            {help ? <p className="games-surface__help">{help}</p> : null}
          </footer>
        ) : null}
      </section>
    </div>
  );
}
