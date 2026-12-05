# Games: integrated frame and 3D key-cap boards

Date: 2026-12-05. Status: accepted by the owner after on-screen iterations. Scope: `src/features/games/` only.

## Intent

The owner wanted the game boards to stop looking like flat panels: a board should hang in the air, have
depth, and feel like an object. A second goal came up while looking at it: the game card looked like a
separate app inside Cadence (bigger type, bigger buttons, lilac card, large gaps) and should read as a
page of the app.

## Goals

- Sudoku and Pathway boards are keyboards: every cell is a separate key cap on a dark plate, seen from
  an angle, lit from one direction. The owner's reference was a photo of a metal keyboard; its form and
  light were taken, its gold colour was not.
- Keys at rest sit low. A key in play stands tall: cells on the Pathway path; in Sudoku the selected
  cell and cells holding the player's own digit. A key dips while pressed. The lit key is the Pathway
  head and the Sudoku selection.
- The board floats: resting lean, slow float, entrance turn, ground shadow, a small lean and moving
  light that follow the mouse. The lean holds still while a mouse button is down.
- Sudoku colour says what a key holds: empty keys plain, givens on a cool grey-blue key, the player's
  digits on a key washed with the entry colour. Boxes are separated by wider gaps; the alternating box
  tint is gone.
- 2048 belongs to the same visual family and viewpoint.
- The game card is neutral (app panel colour and radius) with a two-line header: title and buttons,
  then selector and stats. A mouse gets app-sized buttons; touch keeps 44px targets. The message line
  reserves one line, not two.

## Non-goals

- No free 360 degree rotation by hand, no canvas or WebGL, no new dependencies.
- No change to game rules, engines, scores or storage (`gamesStorage.ts`).
- The gold colour of the reference.

## Anti-goals

- A state that can no longer be told apart, or only by colour where it was not before (conflict
  stripes and corner mark, dashed open cells, head outline, rejected ring, focus ring, solved wave).
- A click or drag that lands on a different cell than the one painted under the pointer.
- Motion under `prefers-reduced-motion: reduce`.

## Constraints found on the way

- `perspective` only reaches the direct children of the element that sets it. Set on the stage while
  the board was nested deeper, the board was painted almost without perspective but hit-tested with
  it; clicks near the top corners missed the painted key by about 16px. Perspective is therefore set
  on the board's direct parent.
- Pathway found the cell under the pointer from the grid's bounding rectangle, which a leaning board
  skews. It now asks the browser (`document.elementFromPoint`) and keeps the rectangle maths as the
  fallback where hit testing is not available.
- A white highlight and a lilac halo vanish on a pale lilac card. Making the card neutral solved that
  and the integration goal at once.
- 34 degrees is the resting lean: 30 still read flat, 38 shrank the top row of a 9x9 Sudoku too much.

## Approaches considered

1. Shadows on flat cells (first trial): cheap, but cells read as stickers. Rejected by the owner.
2. Sunken cells with raised cells drawn by shadow only: closer, still flat tiles; "right direction,
   not there yet".
3. Real key geometry per cell (top face, wider skirt, front wall), one light direction, a plate that
   shows in the gaps, and a true viewing angle. Chosen: it is what makes the reference read as 3D.

A grid floor ("room") under the board was tried first and dropped: it looked amateur and added noise.

## Left to the builder

Exact heights, radii and shadow values; how 2048 tiles express the key language while keeping the tile
colours, glow and slide/merge/spawn animations; folding the override blocks into the base rules.

## Verification

`npm run typecheck`, `npx vitest run`, `npx playwright test e2e/games-layout.spec.ts` (updated for the
new geometry), pointer-accuracy checks on the final geometry, screenshots in both themes.
