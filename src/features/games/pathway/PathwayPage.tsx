import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useAccount } from '../../../providers/AccountContext';
import { PATHWAY_INFO } from '../GameExamples';
import { GameFrame } from '../GameFrame';
import { GameSegmented, GameStat, GameStats, GameTimer, bestLabel } from '../GameParts';
import { readGameSlot, writeGameSlot } from '../gamesStorage';
import { formatElapsed, useElapsedClock } from '../useElapsed';
import { useSaveOnLeave } from '../useSaveOnLeave';
import {
  EMPTY_SLOT_PATHWAY,
  extendPath,
  generatePuzzle,
  isSolved,
  parseSlotPathway,
  type Cell,
  type PathwayPuzzle,
  type PathwaySize,
  type SlotPathway,
} from './engine';
import { BOXED_IN_MESSAGE, deadEndMessage, explainRejection, isBoxedIn, nextNumber, progressLine } from './guidance';
import { t } from '../../../lib/i18n';

const SIZES: readonly { id: PathwaySize; label: string }[] = [
  { id: 5, label: '5×5' },
  { id: 6, label: '6×6' },
  { id: 7, label: '7×7' },
];

const ARROW: Readonly<Record<string, Cell>> = {
  ArrowUp: { r: -1, c: 0 },
  ArrowDown: { r: 1, c: 0 },
  ArrowLeft: { r: 0, c: -1 },
  ArrowRight: { r: 0, c: 1 },
};

const rng = () => Math.random();
const sameCell = (a: Cell, b: Cell) => a.r === b.r && a.c === b.c;

/** How long a refused step's reason (and the shake marker on its cell) stays up. */
const REJECT_MS = 4000;

type Rejection = { text: string; cell: Cell | null; id: number };

type View = {
  puzzle: PathwayPuzzle;
  path: readonly Cell[];
  /** Set once the puzzle is solved: the final time, which stops the clock. */
  solvedMs: number | null;
  notice: string;
};

function solvedNotice(ms: number, newBest: boolean): string {
  return newBest
    ? t('Solved in {time}. New best time.', { time: formatElapsed(ms) })
    : t('Solved in {time}.', { time: formatElapsed(ms) });
}

function initialState(userId: string, size: PathwaySize): { view: View; elapsedMs: number } {
  const current = readGameSlot(userId, 'pathway', parseSlotPathway, EMPTY_SLOT_PATHWAY)[size].current;
  if (current === null) return { view: { puzzle: generatePuzzle(size, rng), path: [], solvedMs: null, notice: '' }, elapsedMs: 0 };
  const solved = isSolved(current.puzzle, current.path);
  return {
    view: {
      puzzle: current.puzzle,
      path: current.path,
      solvedMs: solved ? current.elapsedMs : null,
      notice: solved ? solvedNotice(current.elapsedMs, false) : '',
    },
    elapsedMs: current.elapsedMs,
  };
}

/** Colour of the path at a position along it, mixed in the browser from the two palette ends. */
function pathColour(share: number): string {
  const pct = Math.round(Math.min(1, Math.max(0, share)) * 100);
  return `color-mix(in oklch, var(--games-pathway-a) ${100 - pct}%, var(--games-pathway-b) ${pct}%)`;
}

function PathwayBoard({ userId, size, onSize }: { userId: string; size: PathwaySize; onSize: (s: PathwaySize) => void }) {
  const startRef = useRef<{ view: View; elapsedMs: number } | null>(null);
  if (startRef.current === null) startRef.current = initialState(userId, size);
  const [view, setView] = useState<View>(startRef.current.view);
  const viewRef = useRef(view);
  viewRef.current = view;
  // The clock starts with the first cell placed on a fresh puzzle; a restored one with time on it just runs.
  const [started, setStarted] = useState(() => startRef.current !== null && (startRef.current.elapsedMs > 0 || startRef.current.view.path.length > 0));
  const { ms, read, reset } = useElapsedClock(view.solvedMs === null && started, startRef.current.elapsedMs);
  const frameRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // Set by End game: the cleared game must not be written back by the save-on-leave on unmount.
  const abandonedRef = useRef(false);
  const [reject, setReject] = useState<Rejection | null>(null);
  const rejectId = useRef(0);
  const dragging = useRef(false);
  const lastDragCell = useRef<Cell | null>(null);

  const [stats, setStats] = useState(() => readGameSlot(userId, 'pathway', parseSlotPathway, EMPTY_SLOT_PATHWAY)[size]);

  useEffect(() => {
    frameRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (reject === null) return undefined;
    const timer = window.setTimeout(() => setReject(null), REJECT_MS);
    return () => window.clearTimeout(timer);
  }, [reject]);

  /** Says why a step was refused, on screen and to screen readers, and shakes the cell it was aimed at. */
  const refuse = useCallback((text: string, cell: Cell | null) => {
    rejectId.current += 1;
    setReject({ text, cell, id: rejectId.current });
  }, []);

  /** Read-modify-write of this size's entry only. */
  const saveEntry = useCallback(
    (patch: Partial<SlotPathway[PathwaySize]>) => {
      const slot = readGameSlot(userId, 'pathway', parseSlotPathway, EMPTY_SLOT_PATHWAY);
      const entry = { ...slot[size], ...patch };
      writeGameSlot(userId, 'pathway', { ...slot, [size]: entry } satisfies SlotPathway);
      setStats({ solved: entry.solved, bestMs: entry.bestMs, current: entry.current });
    },
    [userId, size],
  );

  const snapshot = useCallback(() => {
    if (abandonedRef.current) return;
    const v = viewRef.current;
    saveEntry({ current: { puzzle: v.puzzle, path: v.path, elapsedMs: v.solvedMs ?? read() } });
  }, [saveEntry, read]);
  useSaveOnLeave(snapshot, view.solvedMs === null && started);

  const apply = useCallback(
    (next: readonly Cell[]) => {
      const v = viewRef.current;
      if (v.solvedMs !== null || next === v.path) return;
      setReject(null);
      if (next.length > 0) setStarted(true);
      if (isSolved(v.puzzle, next)) {
        const ms = read();
        const entry = readGameSlot(userId, 'pathway', parseSlotPathway, EMPTY_SLOT_PATHWAY)[size];
        const newBest = entry.bestMs === null || ms < entry.bestMs;
        saveEntry({
          solved: entry.solved + 1,
          bestMs: newBest ? ms : entry.bestMs,
          current: { puzzle: v.puzzle, path: next, elapsedMs: ms },
        });
        const nextView: View = { ...v, path: next, solvedMs: ms, notice: solvedNotice(ms, newBest) };
        viewRef.current = nextView;
        setView(nextView);
        return;
      }
      const nextView: View = { ...v, path: next };
      viewRef.current = nextView;
      setView(nextView);
      saveEntry({ current: { puzzle: v.puzzle, path: next, elapsedMs: read() } });
    },
    [read, saveEntry, size, userId],
  );

  /** One step of drawing towards `cell`: extend, truncate, or bridge a corner the pointer cut across. */
  const stepTo = useCallback(
    (cell: Cell, drag = false) => {
      const { puzzle, path, solvedMs } = viewRef.current;
      if (solvedMs !== null) return;
      const head = path[path.length - 1];
      const direct = extendPath(puzzle, path, cell);
      if (direct !== path) {
        apply(direct);
        return;
      }
      if (head !== undefined && Math.abs(head.r - cell.r) === 1 && Math.abs(head.c - cell.c) === 1) {
        for (const mid of [
          { r: head.r, c: cell.c },
          { r: cell.r, c: head.c },
        ]) {
          if (path.some((p) => sameCell(p, mid))) continue;
          const first = extendPath(puzzle, path, mid);
          if (first === path) continue;
          const second = extendPath(puzzle, first, cell);
          if (second !== first) {
            apply(second);
            return;
          }
        }
      }
      const why = explainRejection(puzzle, path, cell, { drag });
      if (why !== null) refuse(why, cell);
    },
    [apply, refuse],
  );

  const cellFromPoint = (x: number, y: number): Cell | null => {
    // The board can lean in 3D, so ask the browser which cell is under the point. The rectangle
    // maths below is exact only for a flat board; it stays as the fallback where hit testing is
    // not available. A null hit means the point is outside the viewport (a captured stroke that
    // left the window): no cell is painted under it, so none is returned.
    const grid = gridRef.current;
    if (grid && typeof document.elementFromPoint === 'function') {
      const cellEl = document.elementFromPoint(x, y)?.closest('.pw__cell');
      if (!cellEl || cellEl.parentElement !== grid) return null;
      const i = Array.prototype.indexOf.call(grid.children, cellEl);
      return i >= 0 && i < size * size ? { r: Math.floor(i / size), c: i % size } : null;
    }
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const c = Math.floor(((x - rect.left) / rect.width) * size);
    const r = Math.floor(((y - rect.top) / rect.height) * size);
    return r >= 0 && r < size && c >= 0 && c < size ? { r, c } : null;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // A press on a real control inside the board frame (Next puzzle) is a click, not a stroke.
    // Capturing it would retarget the click to the frame and the button would never fire.
    if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) return;
    const cell = cellFromPoint(e.clientX, e.clientY);
    if (!cell) return;
    frameRef.current?.focus({ preventScroll: true });
    dragging.current = true;
    lastDragCell.current = cell;
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* a stroke that leaves the board is then simply not tracked */
      }
    }
    stepTo(cell);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const cell = cellFromPoint(e.clientX, e.clientY);
    if (!cell || (lastDragCell.current && sameCell(lastDragCell.current, cell))) return;
    lastDragCell.current = cell;
    stepTo(cell, true);
  };

  const endDrag = () => {
    dragging.current = false;
    lastDragCell.current = null;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
    const { puzzle, path } = viewRef.current;
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (path.length > 0) apply(path.slice(0, -1));
      return;
    }
    if (!Object.hasOwn(ARROW, e.key)) return;
    e.preventDefault();
    if (viewRef.current.solvedMs !== null) return;
    if (path.length === 0) {
      const one = puzzle.numbers.find((n) => n.n === 1);
      if (one) apply(extendPath(puzzle, path, one));
      return;
    }
    const head = path[path.length - 1];
    const d = ARROW[e.key];
    const target: Cell = { r: head.r + d.r, c: head.c + d.c };
    if (path.length >= 2 && sameCell(target, path[path.length - 2])) {
      apply(path.slice(0, -1));
      return;
    }
    // Pointing at an older cell of the path would cut it short by several steps; only a click does that.
    const next = path.some((p) => sameCell(p, target)) ? path : extendPath(puzzle, path, target);
    if (next !== path) {
      apply(next);
      return;
    }
    const why = explainRejection(puzzle, path, target, { into: 'older' });
    // Off the board there is no cell to shake, so the cell the step started from takes it.
    if (why !== null) refuse(why, target.r >= 0 && target.r < size && target.c >= 0 && target.c < size ? target : head);
  };

  const endGame = useCallback(() => {
    abandonedRef.current = true;
    saveEntry({ current: null });
  }, [saveEntry]);

  const newGame = useCallback(() => {
    const puzzle = generatePuzzle(size, rng);
    const next: View = { puzzle, path: [], solvedMs: null, notice: '' };
    viewRef.current = next;
    setView(next);
    reset(0);
    setStarted(false);
    setReject(null);
    saveEntry({ current: { puzzle, path: [], elapsedMs: 0 } });
    frameRef.current?.focus({ preventScroll: true });
  }, [reset, saveEntry, size]);

  const { puzzle, path } = view;
  const head = path[path.length - 1];
  const onPathAt = new Map(path.map((p, i) => [p.r * size + p.c, i]));
  const topReached = path.reduce((top, p) => Math.max(top, puzzle.numbers.find((n) => sameCell(n, p))?.n ?? 0), 0);
  const total = size * size;
  const solved = view.solvedMs !== null;
  const centre = (p: Cell) => [p.c + 0.5, p.r + 0.5] as const;

  // What the player needs to know now: why a step was refused, else that the head has no way on,
  // else that every number is reached with cells still empty, else the solved line. The frame shows
  // it and reads it out; none of these change from one step to the next, so moves are not announced.
  const next = solved ? null : nextNumber(puzzle, path);
  const deadEnd = solved ? null : deadEndMessage(puzzle, path);
  const boxedIn = !solved && isBoxedIn(puzzle, path) ? BOXED_IN_MESSAGE : null;
  const message = reject?.text ?? boxedIn ?? deadEnd ?? view.notice;
  const warn = reject !== null || deadEnd !== null || boxedIn !== null;

  const status = (
    <GameStats>
      <GameTimer ms={view.solvedMs ?? ms} />
      <GameStat label={t('Solved')}>{stats.solved}</GameStat>
      <GameStat label={t('Best')}>{bestLabel(stats.bestMs)}</GameStat>
    </GameStats>
  );

  return (
    <GameFrame
      title="Pathway"
      game="pathway"
      onNewGame={newGame}
      status={status}
      announcement={message}
      announcementTone={warn ? 'warn' : 'info'}
      help={t(
        'Draw from 1 by click, drag or arrow keys. Backspace or a click on an earlier cell undoes. Cover every cell, numbers in order.',
      )}
      info={PATHWAY_INFO}
      onEndGame={endGame}
      keyTarget={() => frameRef.current}
      endNeedsConfirm={view.solvedMs === null && view.path.length > 0}
      controls={
        <GameSegmented
          label={t('Board size')}
          options={SIZES.map((s) => ({ id: s.id, label: s.label }))}
          value={size}
          onChange={onSize}
        />
      }
    >
      <div className="pw">
        <p className="pw__progress">
          {next !== null ? (
            <span className="pw__progress-disc" aria-hidden>
              {next}
            </span>
          ) : null}
          <span>{solved ? t('Path complete') : progressLine(puzzle, path)}</span>
        </p>
        <div
          ref={frameRef}
          className="pw__board"
          style={{ '--n': size } as CSSProperties}
          data-solved={solved ? 'true' : undefined}
          tabIndex={0}
          role="group"
          aria-label={t(
            'Pathway board. Start at 1 and draw one path through every cell, passing the numbers in order. Use the arrow keys to extend the path and Backspace to undo a step. Clicking an earlier cell of the path also undoes.',
          )}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div ref={gridRef} className="pw__grid">
            {Array.from({ length: total }, (_, i) => {
              const r = Math.floor(i / size);
              const c = i % size;
              const n = puzzle.numbers.find((x) => x.r === r && x.c === c)?.n;
              const at = onPathAt.get(i);
              const isHead = head !== undefined && head.r === r && head.c === c;
              const rejected = reject !== null && reject.cell !== null && reject.cell.r === r && reject.cell.c === c;
              const label = [
                t('Row {row}, column {column}', { row: r + 1, column: c + 1 }),
                n !== undefined ? t('number {n}', { n }) : null,
                at !== undefined ? t('on path') : null,
                isHead ? t('current position') : null,
              ]
                .filter((x): x is string => x !== null)
                .join(', ');
              return (
                <div
                  // A new key on a refused cell restarts its shake, however often it is refused.
                  key={rejected ? `${i}:${reject.id}` : i}
                  className="pw__cell"
                  role="button"
                  tabIndex={-1}
                  aria-label={label}
                  data-on-path={at !== undefined ? 'true' : undefined}
                  data-head={isHead ? 'true' : undefined}
                  data-open={deadEnd !== null && at === undefined ? 'true' : undefined}
                  data-rejected={rejected ? 'true' : undefined}
                  style={{ '--i': at ?? 0 } as CSSProperties}
                  onClick={() => stepTo({ r, c })}
                >
                  {n !== undefined ? (
                    <span
                      className="pw__disc"
                      data-reached={n <= topReached ? 'true' : undefined}
                      data-next={n === next ? 'true' : undefined}
                      style={{ '--t': (n - 1) / Math.max(1, puzzle.numbers.length - 1) } as CSSProperties}
                      aria-hidden
                    >
                      {n}
                    </span>
                  ) : null}
                </div>
              );
            })}
            <svg className="pw__svg" viewBox={`0 0 ${size} ${size}`} aria-hidden focusable="false">
              {path.length === 1 ? (
                <circle className="pw__dot" cx={centre(path[0])[0]} cy={centre(path[0])[1]} r="0.15" style={{ fill: pathColour(0) }} />
              ) : null}
              {path.slice(1).map((p, i) => {
                const [x1, y1] = centre(path[i]);
                const [x2, y2] = centre(p);
                return (
                  <g key={i}>
                    {/* The groove the cable lies in, then the cable, then the light along its top. */}
                    <line className="pw__case" pathLength="1" x1={x1} y1={y1} x2={x2} y2={y2} />
                    <line className="pw__seg" pathLength="1" x1={x1} y1={y1} x2={x2} y2={y2} style={{ stroke: pathColour((i + 1) / (total - 1)) }} />
                    <line className="pw__gloss" pathLength="1" x1={x1} y1={y1} x2={x2} y2={y2} />
                  </g>
                );
              })}
              {head ? (
                <g className="pw__head" style={{ transform: `translate(${head.c + 0.5}px, ${head.r + 0.5}px)` }}>
                  <circle className="pw__halo" r="0.4" style={{ fill: pathColour((path.length - 1) / (total - 1)) }} />
                  <circle className="pw__knob" r="0.2" />
                </g>
              ) : null}
            </svg>
          </div>
          {solved ? (
            <div className="pw__solved">
              <span className="pw__solved-text">{t('Solved in {time}', { time: formatElapsed(view.solvedMs ?? 0) })}</span>
              <button type="button" className="games-btn games-btn--primary" onClick={newGame}>
                {t('Next puzzle')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </GameFrame>
  );
}

/** The first size, in display order, holding an unsolved puzzle with at least one move; else 5x5. */
function openingSize(userId: string): PathwaySize {
  const slot = readGameSlot(userId, 'pathway', parseSlotPathway, EMPTY_SLOT_PATHWAY);
  for (const { id } of SIZES) {
    const current = slot[id].current;
    if (current !== null && current.path.length > 0 && !isSolved(current.puzzle, current.path)) return id;
  }
  return 5;
}

export function PathwayPage() {
  const { user } = useAccount();
  const userId = user?.id ?? '';
  // Decided once per account when the page opens, so later saves never move the player to another size.
  const opened = useRef<{ userId: string; size: PathwaySize } | null>(null);
  if (opened.current === null || opened.current.userId !== userId) opened.current = { userId, size: openingSize(userId) };
  const [picked, setPicked] = useState<{ userId: string; size: PathwaySize } | null>(null);
  const size = picked !== null && picked.userId === userId ? picked.size : opened.current.size;
  const setSize = (s: PathwaySize) => setPicked({ userId, size: s });
  // Another account, or another size, mounts its own board with its own saved game.
  return <PathwayBoard key={`${userId}:${size}`} userId={userId} size={size} onSize={setSize} />;
}
