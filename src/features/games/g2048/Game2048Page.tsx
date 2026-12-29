import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useAccount } from '../../../providers/AccountContext';
import { INFO_2048 } from '../GameExamples';
import { GameFrame } from '../GameFrame';
import { GameStats } from '../GameParts';
import { readGameSlot, writeGameSlot } from '../gamesStorage';
import {
  EMPTY_SLOT_2048,
  canMove,
  move,
  newGame,
  parseSlot2048,
  type Direction,
  type Slot2048,
  type State2048,
} from './engine';
import { applyMove, tilesFromBoard, type Tile } from './tiles';
import { displayLocale, t, tc } from '../../../lib/i18n';

const SWIPE_MIN_PX = 24;
/** How long an absorbed tile stays under its merge cell so the slide can finish. */
const GONE_MS = 140;

const KEY_DIRECTION: Readonly<Record<string, Direction>> = {
  arrowleft: 'left',
  arrowright: 'right',
  arrowup: 'up',
  arrowdown: 'down',
  a: 'left',
  d: 'right',
  w: 'up',
  s: 'down',
};

const rng = () => Math.random();

type View = {
  game: State2048;
  tiles: Tile[];
  gone: Tile[];
  best: number;
  /** Points gained by the last move, shown briefly beside the score. */
  gain: number;
  move: number;
  notice: string;
};

function noticeFor(game: State2048): string {
  const score = game.score.toLocaleString(displayLocale());
  if (game.won && game.over) return t('You reached 2048. Game over. Final score {score}.', { score });
  if (game.won) return t('You reached 2048.');
  if (game.over) return t('Game over. Final score {score}.', { score });
  return '';
}

function initialView(userId: string): { view: View; nextId: number } {
  const slot = readGameSlot(userId, '2048', parseSlot2048, EMPTY_SLOT_2048);
  const base = slot.current ?? newGame(rng);
  // The stored `over` flag is re-derived: the board is the truth.
  const game: State2048 = { ...base, over: !canMove(base.board) };
  const { tiles, nextId } = tilesFromBoard(game.board, 1);
  return { view: { game, tiles, gone: [], best: Math.max(slot.best, game.score), gain: 0, move: 0, notice: noticeFor(game) }, nextId };
}

function renderOrder(view: View): { tile: Tile; ghost: boolean }[] {
  return [
    ...view.gone.map((tile) => ({ tile, ghost: true })),
    ...view.tiles.map((tile) => ({ tile, ghost: false })),
  ].sort((a, b) => a.tile.id - b.tile.id);
}

function tileDigits(value: number): number {
  return String(value).length;
}

function TileView({ tile, ghost = false }: { tile: Tile; ghost?: boolean }) {
  const cls = ['games-tile'];
  if (ghost) cls.push('games-tile--ghost');
  return (
    <div
      className={cls.join(' ')}
      data-v={tile.value >= 4096 ? 'big' : tile.value}
      data-digits={tileDigits(tile.value)}
      style={{ '--r': tile.row, '--c': tile.col } as CSSProperties}
      role={ghost ? 'presentation' : 'img'}
      aria-hidden={ghost ? true : undefined}
      aria-label={ghost ? undefined : t('{value}, row {row}, column {column}', { value: tile.value, row: tile.row + 1, column: tile.col + 1 })}
    >
      <span
        key={`${tile.id}-${tile.value}`}
        className={`games-tile__face${tile.spawned ? ' games-tile__face--spawn' : ''}${tile.merged ? ' games-tile__face--merge' : ''}`}
      >
        {tile.value}
      </span>
    </div>
  );
}

function Board2048({ userId }: { userId: string }) {
  const startRef = useRef<{ view: View; nextId: number } | null>(null);
  if (startRef.current === null) startRef.current = initialView(userId);
  const idRef = useRef(startRef.current.nextId);
  const [view, setView] = useState<View>(startRef.current.view);
  // The latest view, so two key presses in one frame both see the board the first one produced.
  const viewRef = useRef(view);
  viewRef.current = view;
  const boardRef = useRef<HTMLDivElement>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    boardRef.current?.focus({ preventScroll: true });
  }, []);

  // Absorbed tiles are only needed while the slide runs.
  useEffect(() => {
    if (view.gone.length === 0) return undefined;
    const timer = window.setTimeout(() => setView((v) => (v.gone.length ? { ...v, gone: [] } : v)), GONE_MS);
    return () => window.clearTimeout(timer);
  }, [view.gone]);

  const commit = useCallback(
    (next: View) => {
      viewRef.current = next;
      setView(next);
      const slot: Slot2048 = { best: next.best, current: next.game };
      writeGameSlot(userId, '2048', slot);
    },
    [userId],
  );

  const perform = useCallback(
    (dir: Direction) => {
      const v = viewRef.current;
      if (v.game.over) return;
      const next = move(v.game, dir, rng);
      if (next === v.game) return;
      const applied = applyMove(v.tiles, next.board, dir, idRef.current);
      idRef.current = applied.nextId;
      const reachedNow = !v.game.won && next.won;
      commit({
        game: next,
        tiles: applied.tiles,
        gone: applied.gone,
        best: Math.max(v.best, next.score),
        gain: next.score - v.game.score,
        move: v.move + 1,
        notice: reachedNow || next.over ? noticeFor(next) : v.notice,
      });
    },
    [commit],
  );

  const startNewGame = useCallback(() => {
    const game = newGame(rng);
    const { tiles, nextId } = tilesFromBoard(game.board, idRef.current);
    idRef.current = nextId;
    commit({ game, tiles, gone: [], best: viewRef.current.best, gain: 0, move: 0, notice: '' });
    boardRef.current?.focus({ preventScroll: true });
  }, [commit]);

  /** Drops the game in progress; the best score keeps the highest reached, this game's included. */
  const endGame = () => {
    const v = viewRef.current;
    writeGameSlot(userId, '2048', { best: Math.max(v.best, v.game.score), current: null } satisfies Slot2048);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
    const dir = Object.hasOwn(KEY_DIRECTION, e.key.toLowerCase()) ? KEY_DIRECTION[e.key.toLowerCase()] : undefined;
    if (!dir) return;
    e.preventDefault();
    perform(dir);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // A press on a control inside the board (the game-over "Try again") is a click, not a swipe.
    // Capturing it would retarget the click to the board and the button would never fire.
    if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) return;
    swipeStart.current = { x: e.clientX, y: e.clientY };
    boardRef.current?.focus({ preventScroll: true });
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* a swipe that leaves the board is then simply not tracked */
      }
    }
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN_PX) return;
    if (Math.abs(dx) >= Math.abs(dy)) perform(dx < 0 ? 'left' : 'right');
    else perform(dy < 0 ? 'up' : 'down');
  };

  const hasMoves = !view.game.over && (view.move > 0 || view.game.score > 0 || view.game.board.flat().filter((v) => v !== 0).length > 2);

  const status = (
    <GameStats>
      <div className="games-stat">
        <span className="games-stat__label">{t('Score')}</span>
        <span className="games-stat__value">{view.game.score.toLocaleString(displayLocale())}</span>
        {view.gain > 0 ? (
          <span key={view.move} className="g2048__gain" aria-hidden>
            +{view.gain.toLocaleString(displayLocale())}
          </span>
        ) : null}
      </div>
      <div className="games-stat games-stat--accent">
        <span className="games-stat__label">{t('Best')}</span>
        <span className="games-stat__value">{view.best.toLocaleString(displayLocale())}</span>
      </div>
    </GameStats>
  );

  return (
    <GameFrame
      title="2048"
      game="2048"
      onNewGame={startNewGame}
      status={status}
      announcement={view.notice}
      info={INFO_2048}
      onEndGame={endGame}
      endNeedsConfirm={hasMoves}
      keyTarget={() => boardRef.current}
      help={t('Arrow keys or W A S D to move. Swipe on touch. Equal tiles merge.')}
    >
      <div className="g2048">
        <div
          ref={boardRef}
          className="g2048__board"
          tabIndex={0}
          role="group"
          aria-label={t('2048 board. Use the arrow keys or W, A, S, D to slide the tiles, or swipe.')}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            swipeStart.current = null;
          }}
        >
          <div className="g2048__cells" aria-hidden>
            {Array.from({ length: 16 }, (_, i) => (
              <span key={i} className="g2048__cell" />
            ))}
          </div>
          <div className="g2048__tiles">
            {/*
              One list keyed by tile id and ordered by id: an absorbed tile keeps the DOM node it had
              before the move, so it slides to the merge cell instead of popping out, and existing
              nodes are never reordered (a moved node would skip its transition).
            */}
            {renderOrder(view).map(({ tile, ghost }) => (
              <TileView key={tile.id} tile={tile} ghost={ghost} />
            ))}
          </div>
          {view.game.over ? (
            <div className="g2048__over">
              <p className="g2048__over-title">{t('No moves left')}</p>
              <button type="button" className="games-btn games-btn--primary" onClick={startNewGame}>
                {tc('game', 'Try again')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </GameFrame>
  );
}

export function Game2048Page() {
  const { user } = useAccount();
  const userId = user?.id ?? '';
  // Another account on the same device starts from its own saved game.
  return <Board2048 key={userId} userId={userId} />;
}
