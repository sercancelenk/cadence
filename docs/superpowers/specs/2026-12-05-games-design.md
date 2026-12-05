# Games (break-time puzzles) — design

Status: approved by the owner on 2026-12-05, including the feature-flag defaults and the calls marked
"architect's call" / "architect's proposal" below.

## Owner decisions after approval (2026-12-05, during implementation)

These supersede the matching lines further down.

- **End game button** on all three games: abandons only the current size/variant's in-progress game
  and returns to the Games hub. `solved` and best time are untouched; 2048 keeps `best` including the
  abandoned game's score. Inline confirm when the game has at least one move. No solution reveal.
- **Info button** per game: a small popover with the rules and a tiny example.
- **Shared game surface**: each game page renders in its own rounded card with a top bar (title, info,
  size/difficulty, New game, End game, stats strip), the board, and a footer for secondary actions.
- **Sudoku layout**: digit keys in a vertical column left of the board (row under the board when
  narrow), Clear and Notes under the board, colourful modern board.
- **Pathway guidance**: live "Next: N · M cells left" line, a visible and announced reason for every
  refused step, empty-cell highlight when the highest number is reached early. Still no hint and no
  solution reveal. Difficulty (number of numbered cells) stays as built.
- **Timers** start on the first move of a fresh puzzle; a restored puzzle keeps running on open.
- **Opening variant**: pages open on the first size/variant with an in-progress puzzle that has at
  least one move, else 5x5 / Mini.
- **Slot parsing** is forgiving per variant: a corrupt in-progress game nulls only that game; scores
  and other variants survive.
- **Visuals**: vivid, modern palette per game in `--games-*` custom properties, fully rounded buttons.
- **Break reminder** (accepted as a separate, later feature): an opt-in, default-off reminder to take
  a break may be added. This relaxes the "no notifications, no reminders" non-goal below for that one
  opt-in feature only; nothing prompts the user unless they switched it on.
- **Menu placement** will change in the shell redesign that follows (Games moves to a top-bar button).

## Intent

A Cadence user with a few free minutes can clear their head with a small game without leaving the app.
The owner's words: "boş zamanı olursa, kafa dağıtmak için oyun oynasın".

This is a break feature, not a retention feature. That is why the engagement mechanics of the
LinkedIn games (one puzzle per day, streaks, leaderboards) are deliberately absent.

## Goals

- Three games, playable offline, generated on the device: **2048**, **Pathway** (path-drawing puzzle in
  the style of LinkedIn Zip), **Sudoku**.
- One menu entry, "Games", opening a hub page with one card per game.
- Open any time, play as much as you want, leave mid-game and find it where you left it.
- Scores are kept per user on this device.
- Zero contact with workspace data (notes, todos, people, planning), backups, sync, import/export.

## Non-goals

- Tetris or any falling-block game (dropped by the owner: trademark / trade-dress risk).
- Daily puzzle, streaks, leaderboards, sharing, badges, notifications, reminders, sounds.
- Scores in the workspace file, in backups, or synced between devices (owner decision: scores stay on
  the device; a backup does not carry them).
- Hints, auto-solver UI, undo in 2048.
- The lite mobile-web navigation (`mobileWeb: false`).
- New npm dependencies.

## Anti-goals (would make it a failure even if it works)

- Anything that makes the workspace save path, backup or load path behave differently.
- The game calling attention to itself in a work tool: badges on the menu item, prompts to play,
  "you haven't played today".
- A game that cannot be abandoned instantly without loss or guilt.

## Constraints

- Local-first, offline, no backend, no telemetry.
- Trust invariant: `AGENTS.md`, `.cursor/rules/zero-data-loss.mdc`. The games feature must not import
  from `src/core/model`, `AppDataContext` or any persistence/backup module.
- Strict TypeScript, no `any`. English identifiers and UI copy (the app's UI is English).
- Names: do not use "Zip", "Queens" or other LinkedIn game names in UI, routes or code. "2048" and
  "Sudoku" are used as plain names. "Pathway" is a working name the owner may change.
- 2048: write our own code and visuals; do not copy the original project's source or tile artwork
  (its code is MIT, but we take no code from it).

## Approaches considered

Placement:

| Option | Trade-off | Outcome |
|---|---|---|
| A. One "Games" menu item + hub page | One menu row; games are two clicks away | **Chosen** (owner delegated placement) |
| B. A "Games" sidebar group with one item per game | Menu grows from 13 to 16 rows; games too prominent in a work tool | Rejected |
| C. No menu item; entry in the account menu / footer | Menu unchanged; nobody finds it | Rejected |

Score storage:

| Option | Trade-off | Outcome |
|---|---|---|
| Per-user `localStorage` | No schema change, no backup/compat surface; scores do not travel with a backup | **Chosen** by the owner |
| Workspace file / backup | Scores travel; touches schema, backup format, compat fixtures for a game score | Rejected |
| No storage | Simplest; loses best score and in-progress game | Rejected (owner wants scores kept) |

## Design

### Navigation and routes

- Route constants in `src/lib/routes.ts`: `PATH_GAMES = '/games'`, `PATH_GAMES_2048 = '/games/2048'`,
  `PATH_GAMES_PATHWAY = '/games/pathway'`, `PATH_GAMES_SUDOKU = '/games/sudoku'`.
- Routes registered in `src/App.tsx` inside the existing `<Layout />` block, the same way
  `utilities/tools` nests its pages.
- New `SidebarDestinationId` `'games'` in `src/components/sidebarDestinations.ts`
  (`mobileWeb: false`, `matches` = under `/games`). Rendered as the last item of the existing
  "Utilities" sidebar group in `src/components/AppSidebar.tsx` (after "Others"); that group's
  `containsActive` must also cover `/games`. No badge. Architect's call: reuse the Utilities group
  rather than add a fourth group for one row.
- The quick-access strip derives from the same destination list, so a frequently visited Games page
  can appear there like any other destination. Accepted.
- Hub page: one card per game with name, one-line description, and the stored best result. Each game
  page has a back link to the hub, a "New game" action and its size/difficulty selector.

### Feature flag

Cadence has runtime feature gating (`src/lib/features.tsx`: presets `personal`, `work-standard`,
`work-strict`, plus an IT-managed `policy.json`). A company may not want games on managed laptops.

- Add `games: boolean` to `Features`.
- User-chosen preset, no policy file (architect's proposal, owner to confirm): `personal` on,
  `work-standard` on, `work-strict` off.
- IT-managed install (a `policy.json` is active, or the enterprise distribution) — architect's
  proposal, owner to confirm: games are **off unless the policy explicitly sets
  `features.games: true`**, whatever the policy's preset. Reason: `resolveFeatures`
  (`src/lib/features.tsx:297`) falls back to `work-standard` for a policy without a preset, so
  following the preset would switch games on across existing managed fleets on upgrade without IT
  doing anything.
- A `policy.json` written before this change has no `games` key. It must keep parsing and keep every
  other flag exactly as today (never throw, never drop other flags).
- The policy schema lives in two places and both change: `electron/main.cjs` (the policy loader builds
  the renderer payload from a fixed list of keys, around lines 4879-4912, so an unlisted `games` key is
  dropped) and `parsePolicy` / `resolveFeatures` in `src/lib/features.tsx`. Admin docs to update:
  `docs/ENTERPRISE.md`, `docs/DEPLOYMENT-AND-POLICY.md`.
- No per-user Games toggle in Settings in this version (architect's call: the profile is the only
  switch; a user who does not want games ignores one menu row). Can be added later without a format
  change.
- When off: no menu item, and `/games/*` redirects to Home.

### Storage

- One key per user: `cadence.games.v1:<userId>` (same convention as
  `cadence.sidebar.collapsedGroups.v1:<userId>` in `src/components/useSidebarGroups.ts`).
- Value: one JSON object with a slot per game: best results and in-progress games.
- In-progress state is kept **per variant** (architect's call): one for 2048, one per Pathway size,
  one per Sudoku size/difficulty. Switching size or difficulty never discards a puzzle in progress.
  "New game" replaces only the current variant's game, and only by that explicit action.
- Read defensively: missing, unreadable or malformed data (whole object or one game's slot) means
  defaults for that part; never throw; a write failure is ignored. A corrupt slot for one game must not
  reset the others.
- Written on each move (the payload is a few hundred bytes).
- Not read or written by anything outside `src/features/games`.

### Code layout

`src/features/games/` with, per game, a **pure engine module** (no React, no DOM, RNG passed in as a
function so tests are deterministic) and a React board component. Shared: hub page, storage module,
a small page frame (title, back link, new-game button, result line).

### 2048

- 4x4 board. Moves by arrow keys and WASD, and by pointer swipe/drag on the board.
- Standard rules: tiles slide as far as possible; two equal tiles merge once per move; after a move
  that changed the board a new tile spawns in a random empty cell (2 with 90%, 4 with 10%); a game
  starts with two tiles.
- Score = sum of merged tile values. Best score stored.
- Reaching 2048 shows a non-blocking "You reached 2048" line; play continues. Game over when no move
  changes the board.
- In-progress board and score restored on return.

### Pathway

Rules verified against LinkedIn's description of Zip: draw one continuous path that visits every cell
exactly once and passes the numbered cells in ascending order. No walls in the first version.

- Sizes 5x5, 6x6, 7x7.
- Generation: build a random Hamiltonian path on the grid, then number cells along it (first cell = 1,
  last cell = highest number, the rest spread along the path; count scales with size). A puzzle
  therefore always has a solution. Uniqueness is not required: any path meeting the rule wins.
- Generation must be time-bounded (retry with a fresh seed; fall back to a serpentine-derived path if
  the bound is hit) so the UI never hangs.
- Input: start at 1; extend by dragging across orthogonally adjacent cells, by clicking the next
  adjacent cell, or with arrow keys; dragging/clicking back along the path shortens it.
- Solved when every cell is covered and the numbers were met in order. Stored: puzzles solved and best
  time per size. In-progress puzzle and path restored on return.

### Sudoku

- Two sizes: Mini 6x6 (2x3 boxes) and Classic 9x9 (3x3 boxes). Classic has Easy / Medium / Hard,
  differing by number of given cells. Architect's call: both sizes, because a 6x6 fits a short break
  and a 9x9 is what most people mean by "sudoku"; one generator parameterised by box size covers both.
- Generation: fill a complete valid grid by randomised backtracking, then remove givens while a
  solver confirms the solution stays unique. Removal is attempt-bounded so generation time is bounded;
  the builder picks the given-count targets per difficulty and measures generation time
  (budget: under 200 ms typical, never blocking the UI for more than 1 s).
- Input: select a cell with pointer or arrow keys; digits by keyboard or an on-screen digit row;
  Backspace/Delete clears; a "Notes" toggle writes pencil marks instead of a value. Given cells are
  not editable.
- Rule conflicts (same digit in a row, column or box) are highlighted. The solution is not revealed.
- Solved when the grid is full with no conflicts. Stored: puzzles solved and best time per
  size/difficulty. In-progress grid, notes and elapsed time restored on return.

### Timer

Pathway and Sudoku show a small elapsed time that runs only while the game page is visible and the
puzzle is unsolved. No countdown, no penalty.

### Accessibility and look

- All three games fully playable by keyboard; visible focus; `aria-live` announcement for win / game
  over / score milestones; board cells have accessible names.
- Uses existing theme tokens (light and dark); honours `prefers-reduced-motion`.
- Works at the app's narrow desktop width (sidebar rail under 1000px).

## Delivery slices

Each slice is independently shippable and removable.

1. Feature flag, routes, sidebar item, hub page, storage module, **2048**.
2. **Pathway**.
3. **Sudoku**.

Gates per slice: `npm run typecheck`, `npx vitest run`, `npx vitest run electron/compat` (slice 1
changes the feature/policy schema), code review; data-safety review on slice 1 (policy parsing,
per-user storage, proof that workspace persistence is untouched). Engines get unit tests with a seeded
RNG (move/merge rules, win/lose detection, generator always yields a solvable puzzle, sudoku
uniqueness).

## Left to the builder

- File names inside `src/features/games`, component breakdown, CSS.
- Icon and tone for the menu item; card visuals; tile colours.
- Exact shape of the stored JSON.
- Number of numbered cells per Pathway size; given-count targets per Sudoku difficulty.
- Whether to add a short "Games" entry to `docs/USER-GUIDE.md` (recommended).

## To verify during implementation (not verified at design time)

- That no renderer-side export path enumerates `localStorage` keys wholesale (the Electron main
  process does not read `localStorage` for backups; the renderer export was not checked).
- How `resolveFeatures` treats a policy file with a missing key today.
- Whether any account-removal path clears `cadence.*` keys and should include the games key.
