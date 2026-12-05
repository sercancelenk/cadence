import type { GameInfoContent } from './GameInfo';

/** Tiny decorative illustrations for the how-to-play dialogs. The rules text carries the meaning. */

const PW_PATH: readonly (readonly [number, number])[] = [
  [0, 0], [1, 0], [2, 0],
  [2, 1], [1, 1], [0, 1],
  [0, 2], [1, 2], [2, 2],
];
const PW_DISCS: readonly (readonly [number, number, number])[] = [
  [0, 0, 1],
  [2, 1, 2],
  [0, 2, 3],
  [2, 2, 4],
];

function PathwayExample() {
  return (
    <svg className="games-ex games-ex--pathway" viewBox="0 0 3 3" role="img" aria-label="A path from 1 through 2 and 3 to 4 covering all nine cells of a 3 by 3 board" focusable="false">
      <defs>
        <linearGradient id="games-ex-pw" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--games-pathway-a)' }} />
          <stop offset="1" style={{ stopColor: 'var(--games-pathway-b)' }} />
        </linearGradient>
      </defs>
      {Array.from({ length: 9 }, (_, i) => (
        <rect key={i} className="games-ex__cell" x={(i % 3) + 0.05} y={Math.floor(i / 3) + 0.05} width="0.9" height="0.9" rx="0.2" />
      ))}
      <polyline className="games-ex__path" points={PW_PATH.map(([c, r]) => `${c + 0.5},${r + 0.5}`).join(' ')} />
      {PW_DISCS.map(([c, r, n]) => (
        <g key={n}>
          <circle className="games-ex__disc" cx={c + 0.5} cy={r + 0.5} r="0.3" />
          <text className="games-ex__digit" x={c + 0.5} y={r + 0.5} dy="0.11">
            {n}
          </text>
        </g>
      ))}
    </svg>
  );
}

const SU_ROWS: readonly (readonly number[])[] = [
  [1, 2, 3],
  [3, 0, 2],
  [2, 3, 1],
];

function SudokuExample() {
  return (
    <div className="games-ex games-ex--sudoku" role="img" aria-label="A 3 by 3 example where the empty cell must be 1, because its row and column already hold 2 and 3">
      {SU_ROWS.flatMap((row, r) =>
        row.map((v, c) => (
          <span key={`${r}${c}`} className={`games-ex__su${v === 0 ? ' games-ex__su--entry' : ''}`} aria-hidden>
            {v === 0 ? 1 : v}
          </span>
        )),
      )}
    </div>
  );
}

function Example2048() {
  return (
    <div className="games-ex games-ex--2048" role="img" aria-label="Two tiles of 2 slide together and merge into one tile of 4">
      <span className="games-tile games-ex__tile" data-v="2" aria-hidden>2</span>
      <span className="games-ex__plus" aria-hidden>+</span>
      <span className="games-tile games-ex__tile" data-v="2" aria-hidden>2</span>
      <span className="games-ex__plus" aria-hidden>=</span>
      <span className="games-tile games-ex__tile" data-v="4" aria-hidden>4</span>
    </div>
  );
}

export const PATHWAY_INFO: GameInfoContent = {
  rules: [
    'Start on the number 1 and draw one path through the numbers in order: 1, 2, 3 and on.',
    'Move up, down, left or right, one cell at a time. Diagonals do not count.',
    'The path must cover every cell exactly once and cannot cross itself. Reaching the last number is not enough: every cell has to be filled.',
    'The line above the board shows the next number and how many cells are left. A refused step says why, for example "Reach 3 before 4".',
    'Click or drag to draw, arrow keys to extend. Backspace or a click on an earlier cell of the path undoes steps, back to that cell.',
    'End game leaves this puzzle and returns to Games. Your solved count and best time stay.',
  ],
  example: <PathwayExample />,
};

export const SUDOKU_INFO: GameInfoContent = {
  rules: [
    'Fill every cell so each row, column and box holds each digit once.',
    'Bold digits are fixed. The digits you enter appear in colour.',
    'Notes writes small pencil marks for digits you are unsure about.',
    'A clash is flagged with a wavy underline and a ! mark.',
    'End game leaves this puzzle and returns to Games. Your solved count and best time stay.',
  ],
  example: <SudokuExample />,
};

export const INFO_2048: GameInfoContent = {
  rules: [
    'Slide every tile with the arrow keys or W A S D, or swipe on touch.',
    'Two tiles with the same number merge into one with their sum.',
    'A new tile appears after every move.',
    'Reach the 2048 tile. The game ends when no move is left.',
    'End game leaves this game and returns to Games. Your best score stays.',
  ],
  example: <Example2048 />,
};
