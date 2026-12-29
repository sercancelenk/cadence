import { Link } from 'react-router-dom';
import { useAccount } from '../../providers/AccountContext';
import { PATH_GAMES_2048, PATH_GAMES_PATHWAY, PATH_GAMES_SUDOKU } from '../../lib/routes';
import { EMPTY_SLOT_2048, parseSlot2048 } from './g2048/engine';
import { EMPTY_SLOT_PATHWAY, parseSlotPathway } from './pathway/engine';
import { EMPTY_SLOT_SUDOKU, parseSlotSudoku } from './sudoku/engine';
import { readGameSlot, type GameId } from './gamesStorage';
import { BreakReminderSetting } from '../breakReminder/BreakReminderSetting';
import { formatElapsed } from './useElapsed';
import './games.css';
import { displayLocale, t, tx } from '../../lib/i18n';

type GameCard = { id: GameId; to: string; name: string; blurb: string; available: boolean };

const CARDS: readonly GameCard[] = [
  { id: '2048', to: PATH_GAMES_2048, name: '2048', blurb: t('Slide and merge tiles to reach 2048. Arrow keys, WASD or swipe.'), available: true },
  { id: 'pathway', to: PATH_GAMES_PATHWAY, name: 'Pathway', blurb: t('Draw one path through every cell, passing the numbers in order.'), available: true },
  { id: 'sudoku', to: PATH_GAMES_SUDOKU, name: 'Sudoku', blurb: t('Fill the grid so every row, column and box holds each digit once.'), available: true },
];

function CardArt({ id }: { id: GameId }) {
  if (id === '2048') {
    return (
      <div className="games-art games-art--2048" aria-hidden>
        {[2, 8, 32, 128].map((v) => (
          <span key={v} className="games-tile games-tile--mini" data-v={v}>
            {v}
          </span>
        ))}
      </div>
    );
  }
  if (id === 'pathway') {
    return (
      <svg className="games-art games-art--pathway" viewBox="0 0 120 80" aria-hidden>
        
        <path d="M14 14H60V40H20V66H100V30H106" fill="none" stroke="rgba(255,255,255,0.92)" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="14" cy="14" r="9" fill="#fff" stroke="var(--games-pathway-a)" strokeWidth="4" />
        <circle cx="106" cy="30" r="9" fill="#fff" stroke="var(--games-pathway-b)" strokeWidth="4" />
      </svg>
    );
  }
  return (
    <div className="games-art games-art--sudoku" aria-hidden>
      {['5', '', '3', '', '7', '', '1', '', '9'].map((d, i) => (
        <span key={i} className={`games-art__cell${d ? ' games-art__cell--given' : ''}`}>
          {d}
        </span>
      ))}
    </div>
  );
}

type Progress = { solved: number; fastestMs: number | null };

/** Total solved puzzles and the fastest best time across every size or difficulty of one game. */
function summarize(entries: readonly { solved: number; bestMs: number | null }[]): Progress {
  let solved = 0;
  let fastestMs: number | null = null;
  for (const e of entries) {
    solved += e.solved;
    if (e.bestMs !== null && (fastestMs === null || e.bestMs < fastestMs)) fastestMs = e.bestMs;
  }
  return { solved, fastestMs };
}

function PuzzleMeta({ progress }: { progress: Progress }) {
  if (progress.solved === 0) return <span className="games-card__none">{t('Not solved yet')}</span>;
  return (
    <>
      <span>{tx('Solved <b>{n}</b>', { b: (c) => <strong>{c}</strong>, n: progress.solved })}</span>
      {progress.fastestMs !== null ? (
        <span>{tx('Fastest <b>{time}</b>', { b: (c) => <strong>{c}</strong>, time: formatElapsed(progress.fastestMs) })}</span>
      ) : null}
    </>
  );
}

export function GamesHubPage() {
  const { user } = useAccount();
  const userId = user?.id ?? '';
  const best2048 = readGameSlot(userId, '2048', parseSlot2048, EMPTY_SLOT_2048).best;
  const pathway = summarize(Object.values(readGameSlot(userId, 'pathway', parseSlotPathway, EMPTY_SLOT_PATHWAY)));
  const sudoku = summarize(Object.values(readGameSlot(userId, 'sudoku', parseSlotSudoku, EMPTY_SLOT_SUDOKU)));

  return (
    <div className="page games games-hub">
      <header className="page-head games-hub__head">
        <h1>{t('Games')}</h1>
        <p className="muted">{t('A few minutes away from the work. Everything stays on this device.')}</p>
      </header>
      <BreakReminderSetting framed />
      <ul className="games-hub__grid">
        {CARDS.map((c) => {
          const body = (
            <>
              <CardArt id={c.id} />
              <div className="games-card__body">
                <h2 className="games-card__name">{c.name}</h2>
                <p className="games-card__blurb">{c.blurb}</p>
                <p className="games-card__meta">
                  {c.available ? (
                    c.id === '2048' ? (
                      <span>
                        {tx('Best score: <b>{score}</b>', {
                          b: (c) => <strong>{c}</strong>,
                          score: best2048.toLocaleString(displayLocale()),
                        })}
                      </span>
                    ) : (
                      <PuzzleMeta progress={c.id === 'pathway' ? pathway : sudoku} />
                    )
                  ) : (
                    <span className="games-card__soon">{t('Coming soon')}</span>
                  )}
                </p>
              </div>
            </>
          );
          return (
            <li key={c.id} className="games-hub__item">
              {c.available ? (
                <Link to={c.to} className="games-card games-card--link" data-game={c.id}>
                  {body}
                </Link>
              ) : (
                <div className="games-card games-card--soon" data-game={c.id} aria-disabled="true">
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
