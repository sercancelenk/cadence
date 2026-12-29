import { t, tc } from '../../../lib/i18n';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useAccount } from "../../../providers/AccountContext";
import { IcCheck, IcPencil, IcX } from "../../../components/icons";
import { SUDOKU_INFO } from "../GameExamples";
import { GameFrame } from "../GameFrame";
import { GameSegmented, GameStat, GameStats, GameTimer, bestLabel } from "../GameParts";
import { readGameSlot, writeGameSlot } from "../gamesStorage";
import { formatElapsed, useElapsedClock } from "../useElapsed";
import { useSaveOnLeave } from "../useSaveOnLeave";
import {
  EMPTY_SLOT_SUDOKU,
  conflicts,
  generateSudoku,
  isSolved,
  parseSlotSudoku,
  shapeOf,
  type SlotSudoku,
  type SudokuPuzzle,
  type SudokuVariant,
} from "./engine";

const VARIANTS: readonly { id: SudokuVariant; label: string }[] = [
  { id: "mini", label: t("Mini") },
  { id: "easy", label: t("Easy") },
  { id: "medium", label: t("Medium") },
  { id: "hard", label: t("Hard") },
];

const ARROW: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

const rng = () => Math.random();

type Grid = {
  puzzle: SudokuPuzzle;
  values: readonly number[];
  notes: readonly (readonly number[])[];
};
type View = {
  /** Null while the puzzle is being generated. */
  grid: Grid | null;
  /** Set once solved: the final time, which stops the clock. */
  solvedMs: number | null;
  notice: string;
};

function solvedNotice(ms: number, newBest: boolean): string {
  return newBest
    ? t("Solved in {time}. New best time.", { time: formatElapsed(ms) })
    : t("Solved in {time}.", { time: formatElapsed(ms) });
}

function initialState(
  userId: string,
  variant: SudokuVariant,
): { view: View; elapsedMs: number } {
  const current = readGameSlot(
    userId,
    "sudoku",
    parseSlotSudoku,
    EMPTY_SLOT_SUDOKU,
  )[variant].current;
  if (current === null)
    return { view: { grid: null, solvedMs: null, notice: "" }, elapsedMs: 0 };
  const solved = isSolved(shapeOf(variant), current.values);
  return {
    view: {
      grid: {
        puzzle: current.puzzle,
        values: current.values,
        notes: current.notes,
      },
      solvedMs: solved ? current.elapsedMs : null,
      notice: solved ? solvedNotice(current.elapsedMs, false) : "",
    },
    elapsedMs: current.elapsedMs,
  };
}

function cellLabel(
  r: number,
  c: number,
  value: number,
  given: boolean,
  notes: readonly number[],
  conflict: boolean,
): string {
  const parts = [t("Row {row}, column {column}", { row: r + 1, column: c + 1 })];
  if (value === 0) {
    parts.push(t("empty"));
    if (notes.length > 0) parts.push(t("notes {digits}", { digits: notes.join(", ") }));
  } else {
    parts.push(String(value));
    if (given) parts.push(t("given"));
  }
  if (conflict) parts.push(t("conflict"));
  return parts.join(", ");
}

function SudokuBoard({
  userId,
  variant,
  onVariant,
}: {
  userId: string;
  variant: SudokuVariant;
  onVariant: (v: SudokuVariant) => void;
}) {
  const shape = shapeOf(variant);
  const { size, boxRows, boxCols } = shape;
  const startRef = useRef<{ view: View; elapsedMs: number } | null>(null);
  if (startRef.current === null)
    startRef.current = initialState(userId, variant);
  const [view, setView] = useState<View>(startRef.current.view);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [selected, setSelectedState] = useState<number | null>(null);
  const selectedRef = useRef<number | null>(null);
  const [notesMode, setNotesMode] = useState(false);
  // Set by End game: the cleared game must not be written back by the save-on-leave on unmount.
  const abandonedRef = useRef(false);
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // The clock starts with the first value or note on a fresh puzzle; a restored one with time on it just runs.
  const [started, setStarted] = useState(() => {
    const first = startRef.current;
    if (first === null) return false;
    const g = first.view.grid;
    return (
      first.elapsedMs > 0 ||
      (g !== null &&
        (g.values.some((v, i) => v !== g.puzzle.givens[i]) ||
          g.notes.some((n) => n.length > 0)))
    );
  });
  const running = view.grid !== null && view.solvedMs === null && started;
  const { ms, read, reset } = useElapsedClock(
    running,
    startRef.current.elapsedMs,
  );
  const [stats, setStats] = useState(
    () =>
      readGameSlot(userId, "sudoku", parseSlotSudoku, EMPTY_SLOT_SUDOKU)[
        variant
      ],
  );

  const setSelected = (i: number | null) => {
    selectedRef.current = i;
    setSelectedState(i);
  };

  /** Read-modify-write of this variant's entry only. */
  const saveEntry = useCallback(
    (patch: Partial<SlotSudoku[SudokuVariant]>) => {
      const slot = readGameSlot(
        userId,
        "sudoku",
        parseSlotSudoku,
        EMPTY_SLOT_SUDOKU,
      );
      const entry = { ...slot[variant], ...patch };
      writeGameSlot(userId, "sudoku", {
        ...slot,
        [variant]: entry,
      } satisfies SlotSudoku);
      setStats({
        solved: entry.solved,
        bestMs: entry.bestMs,
        current: entry.current,
      });
    },
    [userId, variant],
  );

  const snapshot = useCallback(() => {
    if (abandonedRef.current) return;
    const v = viewRef.current;
    if (v.grid === null) return;
    saveEntry({ current: { ...v.grid, elapsedMs: v.solvedMs ?? read() } });
  }, [saveEntry, read]);
  useSaveOnLeave(snapshot, running);

  // Generation runs after the first paint so the frame never waits for it.
  useEffect(() => {
    if (view.grid !== null) return undefined;
    const timer = window.setTimeout(() => {
      if (abandonedRef.current) return;
      const puzzle = generateSudoku(variant, rng);
      const grid: Grid = {
        puzzle,
        values: puzzle.givens,
        notes: puzzle.givens.map(() => []),
      };
      const next: View = { grid, solvedMs: null, notice: "" };
      viewRef.current = next;
      setView(next);
      saveEntry({ current: { ...grid, elapsedMs: 0 } });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [view.grid, variant, saveEntry]);

  const commit = (grid: Grid) => {
    const v = viewRef.current;
    setStarted(true);
    if (isSolved(shape, grid.values)) {
      const total = read();
      const entry = readGameSlot(
        userId,
        "sudoku",
        parseSlotSudoku,
        EMPTY_SLOT_SUDOKU,
      )[variant];
      const newBest = entry.bestMs === null || total < entry.bestMs;
      saveEntry({
        solved: entry.solved + 1,
        bestMs: newBest ? total : entry.bestMs,
        current: { ...grid, elapsedMs: total },
      });
      const next: View = {
        grid,
        solvedMs: total,
        notice: solvedNotice(total, newBest),
      };
      viewRef.current = next;
      setView(next);
      return;
    }
    const next: View = { ...v, grid };
    viewRef.current = next;
    setView(next);
    saveEntry({ current: { ...grid, elapsedMs: read() } });
  };

  const editable = () => {
    const v = viewRef.current;
    const sel = selectedRef.current;
    if (
      v.grid === null ||
      v.solvedMs !== null ||
      sel === null ||
      v.grid.puzzle.givens[sel] !== 0
    )
      return null;
    return { grid: v.grid, sel };
  };

  const enterDigit = (d: number) => {
    const target = editable();
    if (target === null || d < 1 || d > size) return;
    const { grid, sel } = target;
    if (notesMode) {
      if (grid.values[sel] !== 0) return;
      const has = grid.notes[sel].includes(d);
      const marks = has
        ? grid.notes[sel].filter((x) => x !== d)
        : [...grid.notes[sel], d].sort((a, b) => a - b);
      commit({
        ...grid,
        notes: grid.notes.map((n, i) => (i === sel ? marks : n)),
      });
      return;
    }
    commit({
      ...grid,
      values: grid.values.map((x, i) => (i === sel ? d : x)),
      notes: grid.notes.map((n, i) => (i === sel ? [] : n)),
    });
  };

  const clearCell = () => {
    const target = editable();
    if (target === null) return;
    const { grid, sel } = target;
    if (grid.values[sel] !== 0) {
      commit({
        ...grid,
        values: grid.values.map((x, i) => (i === sel ? 0 : x)),
      });
    } else if (grid.notes[sel].length > 0) {
      commit({
        ...grid,
        notes: grid.notes.map((n, i) => (i === sel ? [] : n)),
      });
    }
  };

  const focusCell = (i: number) => {
    setSelected(i);
    cellRefs.current[i]?.focus({ preventScroll: true });
  };

  /**
   * A pointer press on the pad, Clear or Notes moves focus onto that button, and typed digits would
   * then go nowhere (the key handler lives on the board). Put focus back on the selected cell. A press
   * from the keyboard (click detail 0) stays where it is, so keyboard users are not pulled away.
   */
  const refocusCell = (e: MouseEvent) => {
    if (e.detail === 0) return;
    const sel = selectedRef.current;
    if (sel !== null) cellRefs.current[sel]?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
    if (Object.hasOwn(ARROW, e.key)) {
      e.preventDefault();
      const from = selectedRef.current ?? 0;
      const [dr, dc] = ARROW[e.key];
      const r = Math.floor(from / size) + dr;
      const c = (from % size) + dc;
      if (r >= 0 && r < size && c >= 0 && c < size) focusCell(r * size + c);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
      e.preventDefault();
      clearCell();
      return;
    }
    if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      enterDigit(Number(e.key));
    }
  };

  const endGame = () => {
    abandonedRef.current = true;
    saveEntry({ current: null });
  };

  const newGame = () => {
    const next: View = { grid: null, solvedMs: null, notice: "" };
    viewRef.current = next;
    setView(next);
    setSelected(null);
    reset(0);
    setStarted(false);
    // Drop the replaced puzzle now: until the new one is generated and stored, a reload or a
    // route change must not bring the old one back.
    saveEntry({ current: null });
  };

  const { grid } = view;
  const values = grid?.values ?? [];
  const clashes = grid ? conflicts(shape, grid.values) : new Set<number>();
  const selValue = selected !== null ? (values[selected] ?? 0) : 0;
  const boxOf = (r: number, c: number) =>
    Math.floor(r / boxRows) * (size / boxCols) + Math.floor(c / boxCols);
  const selRow = selected !== null ? Math.floor(selected / size) : -1;
  const selCol = selected !== null ? selected % size : -1;
  const selBox = selected !== null ? boxOf(selRow, selCol) : -1;
  const solved = view.solvedMs !== null;
  const hasMoves = grid !== null && view.solvedMs === null && (grid.values.some((v, i) => v !== grid.puzzle.givens[i]) || grid.notes.some((n) => n.length > 0));
  const digitCount = (d: number) =>
    values.reduce((n, v) => (v === d ? n + 1 : n), 0);

  const status = (
    <GameStats>
      <GameTimer ms={view.solvedMs ?? ms} />
      <GameStat label={t("Solved")}>{stats.solved}</GameStat>
      <GameStat label={t("Best")}>{bestLabel(stats.bestMs)}</GameStat>
    </GameStats>
  );

  return (
    <GameFrame
      title="Sudoku"
      game="sudoku"
      onNewGame={newGame}
      status={status}
      announcement={view.notice}
      info={SUDOKU_INFO}
      onEndGame={endGame}
      endNeedsConfirm={hasMoves}
      // With no selection the board's handler starts from cell 0, so the fallback does too.
      keyTarget={() => cellRefs.current[selectedRef.current ?? 0] ?? null}
      actions={
        <>
          <button
            type="button"
            className="games-btn games-btn--ghost"
            aria-label={t("Clear cell")}
            disabled={solved || grid === null}
            onClick={(e) => {
              clearCell();
              refocusCell(e);
            }}
          >
            <IcX size={14} />
            {t("Clear")}
          </button>
          <button
            type="button"
            className="games-btn games-btn--toggle"
            aria-label={tc("sudoku", "Notes")}
            aria-pressed={notesMode}
            disabled={solved || grid === null}
            onClick={(e) => {
              setNotesMode((on) => !on);
              refocusCell(e);
            }}
          >
            <IcPencil size={14} />
            {tc("sudoku", "Notes")}
            <span className="games-btn__state" aria-hidden>
              {notesMode ? t("On") : t("Off")}
            </span>
          </button>
        </>
      }
      help={t("Select a cell, then type a digit or use the keys. Each row, column and box holds every digit once.")}
      controls={
        <GameSegmented
          label={t("Difficulty")}
          options={VARIANTS}
          value={variant}
          onChange={onVariant}
        />
      }
    >
      <div className="su">
        <div className="su__play" style={{ "--n": size } as CSSProperties}>
          <div
            className="su__board"
            role="group"
            aria-label={t("Sudoku board. Select a cell, then type a digit. Arrow keys move, Backspace clears.")}
            aria-busy={grid === null}
            data-solved={solved ? "true" : undefined}
            style={
              {
                "--n": size,
                "--rows": boxRows,
                "--cols": boxCols,
                "--bxn": size / boxCols,
                "--byn": size / boxRows,
              } as CSSProperties
            }
            onKeyDown={onKeyDown}
          >
            <div className="su__grid">
              {Array.from({ length: size * size }, (_, i) => {
                const r = Math.floor(i / size);
                const c = i % size;
                if (grid === null)
                  return (
                    <div
                      key={i}
                      className="su__cell su__cell--skeleton"
                      aria-hidden
                    />
                  );
                const value = grid.values[i];
                const given = grid.puzzle.givens[i] !== 0;
                const notes = grid.notes[i];
                const conflict = clashes.has(i);
                const isSel = selected === i;
                const cls = ["su__cell"];
                if (given) cls.push("su__cell--given");
                if (isSel) cls.push("su__cell--selected");
                else if (
                  selected !== null &&
                  (r === selRow || c === selCol || boxOf(r, c) === selBox)
                )
                  cls.push("su__cell--peer");
                if (selValue !== 0 && value === selValue && !isSel)
                  cls.push("su__cell--same");
                if (conflict) cls.push("su__cell--conflict");
                if ((Math.floor(r / boxRows) + Math.floor(c / boxCols)) % 2 === 1)
                  cls.push("su__cell--alt");
                if (c < size - 1 && (c + 1) % boxCols === 0)
                  cls.push("su__cell--box-right");
                if (r < size - 1 && (r + 1) % boxRows === 0)
                  cls.push("su__cell--box-bottom");
                if (c === size - 1) cls.push("su__cell--edge-right");
                if (r === size - 1) cls.push("su__cell--edge-bottom");
                return (
                  <button
                    key={i}
                    ref={(el) => {
                      cellRefs.current[i] = el;
                    }}
                    type="button"
                    className={cls.join(" ")}
                    tabIndex={isSel || (selected === null && i === 0) ? 0 : -1}
                    aria-label={cellLabel(r, c, value, given, notes, conflict)}
                    aria-current={isSel ? "true" : undefined}
                    style={
                      {
                        "--wave": r + c,
                        "--bx": Math.floor(c / boxCols),
                        "--by": Math.floor(r / boxRows),
                      } as CSSProperties
                    }
                    onFocus={() => setSelected(i)}
                    onClick={() => setSelected(i)}
                  >
                    {value !== 0 ? (
                      <span className="su__val">{value}</span>
                    ) : notes.length > 0 ? (
                      <span className="su__notes" aria-hidden>
                        {notes.map((d) => (
                          <span
                            key={d}
                            style={{
                              gridColumn: ((d - 1) % 3) + 1,
                              gridRow: Math.floor((d - 1) / 3) + 1,
                            }}
                          >
                            {d}
                          </span>
                        ))}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="su__pad" role="group" aria-label={t("Digits")}>
            {Array.from({ length: size }, (_, k) => k + 1).map((d) => {
              const left = Math.max(0, size - digitCount(d));
              return (
                <button
                  key={d}
                  type="button"
                  className="su__key"
                  aria-label={
                    left === 0 ? t("{digit}, complete", { digit: d }) : t("{digit}, {left} left", { digit: d, left })
                  }
                  data-done={left === 0 ? "true" : undefined}
                  disabled={solved || grid === null}
                  onClick={(e) => {
                    enterDigit(d);
                    refocusCell(e);
                  }}
                >
                  <span className="su__key-digit" aria-hidden>
                    {d}
                  </span>
                  <span className="su__key-left" aria-hidden>
                    {left === 0 ? <IcCheck size={11} /> : left}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {solved ? (
          <div className="su__solved">
            <span className="su__solved-badge" aria-hidden>
              <IcCheck size={18} />
            </span>
            <span className="su__solved-text">
              {t("Solved in {time}", { time: formatElapsed(view.solvedMs ?? 0) })}
            </span>
            <button
              type="button"
              className="games-btn games-btn--primary"
              onClick={newGame}
            >
              {t("Next puzzle")}
            </button>
          </div>
        ) : null}
      </div>
    </GameFrame>
  );
}

/** The first variant, in display order, with an unsolved puzzle holding an entered value or a note; else Mini. */
function openingVariant(userId: string): SudokuVariant {
  const slot = readGameSlot(
    userId,
    "sudoku",
    parseSlotSudoku,
    EMPTY_SLOT_SUDOKU,
  );
  for (const { id } of VARIANTS) {
    const cur = slot[id].current;
    if (cur === null || isSolved(shapeOf(id), cur.values)) continue;
    if (
      cur.values.some((v, i) => v !== cur.puzzle.givens[i]) ||
      cur.notes.some((n) => n.length > 0)
    )
      return id;
  }
  return "mini";
}

export function SudokuPage() {
  const { user } = useAccount();
  const userId = user?.id ?? "";
  // Decided once per account when the page opens, so later saves never move the player to another variant.
  const opened = useRef<{ userId: string; variant: SudokuVariant } | null>(
    null,
  );
  if (opened.current === null || opened.current.userId !== userId)
    opened.current = { userId, variant: openingVariant(userId) };
  const [picked, setPicked] = useState<{
    userId: string;
    variant: SudokuVariant;
  } | null>(null);
  const variant =
    picked !== null && picked.userId === userId
      ? picked.variant
      : opened.current.variant;
  const setVariant = (v: SudokuVariant) => setPicked({ userId, variant: v });
  // Another account, or another variant, mounts its own board with its own saved game.
  return (
    <SudokuBoard
      key={`${userId}:${variant}`}
      userId={userId}
      variant={variant}
      onVariant={setVariant}
    />
  );
}
