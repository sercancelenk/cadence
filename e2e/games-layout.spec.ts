import { test, expect, type Page } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

const TOLERANCE = 0.5;
const WIDTHS: readonly { width: number; height: number }[] = [
  { width: 1280, height: 800 },
  { width: 900, height: 700 },
  // The smallest window Electron allows (minWidth / minHeight in electron/main.cjs).
  { width: 880, height: 560 },
];

type Box = { left: number; top: number; width: number; height: number };
const centre = (b: Box) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });

async function openGame(page: Page, game: string) {
  await page.goto(route(`/games/${game}`));
  await completeOnboarding(page);
}

/**
 * The boards lean in 3D (perspective plus a resting rotateX, lifted keys), so getBoundingClientRect
 * reports the projected picture, which foreshortens every cell by several pixels. The layout tests
 * below are about layout, so they measure with the projection removed. The transforms of SVG
 * contents stay: the Pathway head is positioned with one, and it is part of the layout under test.
 * Pointer accuracy on the leaning picture is tested separately, on the real projection.
 */
async function flatten(page: Page) {
  await page.addStyleTag({
    content: `.games-surface__stage,
.games-surface__stage :not(svg *) {
  transform: none !important; translate: none !important; rotate: none !important; scale: none !important;
  perspective: none !important; animation: none !important; transition: none !important;
}`,
  });
}

/**
 * Extends the path with arrow keys until it holds at least `want` cells; returns how many it holds.
 * A random puzzle can box the walk in early (a neighbour is a number out of order), so it deals a
 * new puzzle and tries again.
 */
async function drawSomePath(page: Page, want: number): Promise<number> {
  const board = page.getByRole('group', { name: /Pathway board/ });
  const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
  const onPath = () => page.locator('.pw__cell[data-on-path]').count();
  let count = 0;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (attempt > 0) await page.getByRole('button', { name: 'New game' }).click();
    await board.focus();
    count = await onPath();
    for (let step = 0; step < 40 && count < want; step += 1) {
      const before = count;
      for (let k = 0; k < keys.length && count <= before; k += 1) {
        await page.keyboard.press(keys[(step + k) % keys.length]);
        count = await onPath();
      }
      if (count <= before) break;
    }
    if (count >= want) return count;
  }
  return count;
}

for (const viewport of WIDTHS) {
  test(`Pathway cells are equal squares and the path sits on cell centres at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, 'pathway');
    // Account setup and onboarding run at the default size; their dialogs are not under test here.
    await page.setViewportSize(viewport);
    await flatten(page);

    for (const size of [5, 6, 7]) {
      await page.getByRole('button', { name: `${size}×${size}` }).click();
      await expect(page.locator('.pw__cell')).toHaveCount(size * size);
      // Start the path and extend it; the discs and the path are then both on screen.
      const drawn = await drawSomePath(page, 5);
      expect(drawn, `${size}x${size}: path cells drawn`).toBeGreaterThanOrEqual(5);
      // Let the head marker finish its short slide to the newest cell before measuring it.
      await page.waitForTimeout(400);

      const cells = await page.locator('.pw__cell').evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        }),
      );
      const first = cells[0];
      for (const [i, c] of cells.entries()) {
        const where = `${size}x${size} cell ${i} at ${viewport.width}px`;
        expect(Math.abs(c.width - c.height), `${where}: square`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.width - first.width), `${where}: same width`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.height - first.height), `${where}: same height`).toBeLessThanOrEqual(TOLERANCE);
        const row = Math.floor(i / size);
        const col = i % size;
        expect(Math.abs(c.left - (first.left + col * first.width)), `${where}: column position`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.top - (first.top + row * first.height)), `${where}: row position`).toBeLessThanOrEqual(TOLERANCE);
      }

      // Discs sit on the centre of their cell.
      const discs = await page.locator('.pw__cell').evaluateAll((els) =>
        els.flatMap((el, i) => {
          const disc = el.querySelector('.pw__disc');
          if (!disc) return [];
          const d = disc.getBoundingClientRect();
          const c = el.getBoundingClientRect();
          return [{ i, dx: d.left + d.width / 2 - (c.left + c.width / 2), dy: d.top + d.height / 2 - (c.top + c.height / 2) }];
        }),
      );
      expect(discs.length).toBeGreaterThan(0);
      for (const d of discs) {
        expect(Math.abs(d.dx), `${size}x${size} disc in cell ${d.i}: x`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(d.dy), `${size}x${size} disc in cell ${d.i}: y`).toBeLessThanOrEqual(TOLERANCE);
      }

      // Every path vertex (segment ends and the head) is on the centre of a cell.
      const svg = await page.locator('.pw__svg').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      });
      const vertices = await page.locator('.pw__seg').evaluateAll((els) =>
        els.flatMap((el) => [
          { x: Number(el.getAttribute('x1')), y: Number(el.getAttribute('y1')) },
          { x: Number(el.getAttribute('x2')), y: Number(el.getAttribute('y2')) },
        ]),
      );
      expect(vertices.length).toBeGreaterThanOrEqual(4);
      for (const v of vertices) {
        const px = svg.left + (v.x / size) * svg.width;
        const py = svg.top + (v.y / size) * svg.height;
        const cell = cells[Math.floor(v.y) * size + Math.floor(v.x)];
        const cc = centre(cell);
        expect(Math.abs(px - cc.x), `${size}x${size} vertex (${v.x}, ${v.y}): x`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(py - cc.y), `${size}x${size} vertex (${v.x}, ${v.y}): y`).toBeLessThanOrEqual(TOLERANCE);
      }
      const knob = await page.locator('.pw__knob').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      });
      const headIndex = await page
        .locator('.pw__cell')
        .evaluateAll((els) => els.findIndex((el) => /current position/.test(el.getAttribute('aria-label') ?? '')));
      const hc = centre(cells[headIndex]);
      const kc = centre(knob);
      expect(Math.abs(kc.x - hc.x), `${size}x${size} head: x`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(kc.y - hc.y), `${size}x${size} head: y`).toBeLessThanOrEqual(TOLERANCE);
    }
  });
}

async function cellBoxes(page: Page, selector: string): Promise<Box[]> {
  return page.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }),
  );
}

async function noHorizontalScroll(page: Page, what: string) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, `${what}: no horizontal scroll`).toBeLessThanOrEqual(client);
}

for (const viewport of WIDTHS) {
  test(`Sudoku caps are equal squares, boxes are set apart by one wider gap, and the digit keys stand left of the board at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, 'sudoku');
    // Account setup and onboarding run at the default size; their dialogs are not under test here.
    await page.setViewportSize(viewport);
    await flatten(page);

    for (const [name, size, boxRows, boxCols] of [
      ['Mini', 6, 2, 3],
      ['Easy', 9, 3, 3],
    ] as const) {
      await page.getByRole('button', { name }).click();
      await expect(page.locator('.su__cell')).toHaveCount(size * size);
      await expect(page.locator('.su__cell--skeleton')).toHaveCount(0);

      // Caps are smaller than their grid slot (a margin around each) and boxes are nudged apart, so the
      // grid is not uniform. What holds by design: every cap is the same square; caps in one box sit at
      // one pitch; the step from one box to the next is one larger pitch, the same everywhere.
      const cells = await cellBoxes(page, '.su__cell');
      const first = cells[0];
      const at = (r: number, c: number) => cells[r * size + c];
      for (const [i, c] of cells.entries()) {
        const where = `${name} cell ${i} at ${viewport.width}px`;
        expect(Math.abs(c.width - c.height), `${where}: square`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.width - first.width), `${where}: same width`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.height - first.height), `${where}: same height`).toBeLessThanOrEqual(TOLERANCE);
        // Rows share a top and columns share a left edge.
        expect(Math.abs(c.top - at(Math.floor(i / size), 0).top), `${where}: row top`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.left - at(0, i % size).left), `${where}: column left`).toBeLessThanOrEqual(TOLERANCE);
      }
      const stepsX = { inBox: [] as number[], betweenBoxes: [] as number[] };
      const stepsY = { inBox: [] as number[], betweenBoxes: [] as number[] };
      for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size - 1; c += 1) {
          (((c + 1) % boxCols === 0 ? stepsX.betweenBoxes : stepsX.inBox)).push(at(r, c + 1).left - at(r, c).left);
        }
      }
      for (let c = 0; c < size; c += 1) {
        for (let r = 0; r < size - 1; r += 1) {
          (((r + 1) % boxRows === 0 ? stepsY.betweenBoxes : stepsY.inBox)).push(at(r + 1, c).top - at(r, c).top);
        }
      }
      for (const [axis, steps] of [['x', stepsX], ['y', stepsY]] as const) {
        expect(steps.inBox.length, `${name} ${axis}: steps inside boxes`).toBeGreaterThan(0);
        expect(steps.betweenBoxes.length, `${name} ${axis}: steps between boxes`).toBeGreaterThan(0);
        const pitch = steps.inBox[0];
        const boxStep = steps.betweenBoxes[0];
        for (const v of steps.inBox) expect(Math.abs(v - pitch), `${name} ${axis}: equal pitch inside a box`).toBeLessThanOrEqual(TOLERANCE);
        for (const v of steps.betweenBoxes) expect(Math.abs(v - boxStep), `${name} ${axis}: equal gap between boxes`).toBeLessThanOrEqual(TOLERANCE);
        expect(boxStep, `${name} ${axis}: the gap between boxes is wider than inside a box`).toBeGreaterThan(pitch + 1);
        // The pitch is the same on both axes: the caps sit on a square grid.
        expect(Math.abs(pitch - stepsX.inBox[0]), `${name}: same pitch across and down`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(boxStep - stepsX.betweenBoxes[0]), `${name}: same box gap across and down`).toBeLessThanOrEqual(TOLERANCE);
      }

      // One vertical column of keys, 1 at the top, as tall as the board, to its left.
      const board = (await cellBoxes(page, '.su__board'))[0];
      const pad = (await cellBoxes(page, '.su__pad'))[0];
      const keys = await cellBoxes(page, '.su__key');
      expect(keys).toHaveLength(size);
      expect(pad.left + pad.width, `${name}: pad ends before the board starts`).toBeLessThanOrEqual(board.left);
      expect(Math.abs(pad.height - board.height), `${name}: pad as tall as the board`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(pad.top - board.top), `${name}: pad top aligned with the board`).toBeLessThanOrEqual(TOLERANCE);
      for (const [i, k] of keys.entries()) {
        expect(Math.abs(k.left - keys[0].left), `${name} key ${i + 1}: same column`).toBeLessThanOrEqual(TOLERANCE);
        if (i > 0) expect(k.top, `${name} key ${i + 1}: below key ${i}`).toBeGreaterThan(keys[i - 1].top);
      }
      await noHorizontalScroll(page, `Sudoku ${name} at ${viewport.width}px`);
    }
  });

  test(`Sudoku digit keys are at least 36px tall at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, 'sudoku');
    await page.setViewportSize(viewport);
    await flatten(page);
    for (const [name, size] of [
      ['Mini', 6],
      ['Easy', 9],
    ] as const) {
      await page.getByRole('button', { name }).click();
      await expect(page.locator('.su__cell')).toHaveCount(size * size);
      const keys = await cellBoxes(page, '.su__key');
      expect(keys).toHaveLength(size);
      for (const [i, k] of keys.entries()) expect(k.height, `${name} key ${i + 1}: usable height`).toBeGreaterThanOrEqual(36);
    }
  });

  test(`2048 cells are equal squares at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, '2048');
    // Account setup and onboarding run at the default size; their dialogs are not under test here.
    await page.setViewportSize(viewport);
    await flatten(page);
    await expect(page.locator('.g2048__cell')).toHaveCount(16);
    const cells = await cellBoxes(page, '.g2048__cell');
    expect(cells).toHaveLength(16);
    const first = cells[0];
    for (const [i, c] of cells.entries()) {
      const where = `2048 cell ${i} at ${viewport.width}px`;
      expect(Math.abs(c.width - c.height), `${where}: square`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(c.width - first.width), `${where}: same width`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(c.left - first.left - (i % 4) * (c.width + (cells[1].left - first.left - first.width))), `${where}: column position`).toBeLessThanOrEqual(TOLERANCE);
    }
    await noHorizontalScroll(page, `2048 at ${viewport.width}px`);
  });

  test(`Pathway has no horizontal scroll at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, 'pathway');
    // Account setup and onboarding run at the default size; their dialogs are not under test here.
    await page.setViewportSize(viewport);
    await expect(page.locator('.pw__cell')).toHaveCount(25);
    await noHorizontalScroll(page, `Pathway at ${viewport.width}px`);
  });
}

test('Pathway says why a step is refused and what is next', async ({ page }) => {
  await registerSmokeUser(page);
  await openGame(page, 'pathway');
  const board = page.getByRole('group', { name: /Pathway board/ });
  await expect(page.getByText(/^Next: 1 · 25 cells left$/)).toBeVisible();

  // Anything but the 1 is refused with a reason.
  const notOne = page.locator('.pw__cell', { has: page.locator('.pw__disc', { hasText: /^[2-9]$/ }) }).first();
  // The floating board is never "stable" for Playwright's actionability check, so the click is forced.
  await notOne.click({ force: true });
  await expect(page.locator('.games-frame__notice')).toHaveText('Start on the number 1');
  await expect(page.locator('.pw__cell[data-rejected]')).toHaveCount(1);

  // Start on 1, then step on the highest number too early.
  await board.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(/^Next: 2 · 24 cells left$/)).toBeVisible();
  const highestLabel = (await page.locator('.pw__disc').evaluateAll((els) => els.map((el) => Number(el.textContent)))).reduce((a, b) => Math.max(a, b), 0);
  expect(highestLabel).toBeGreaterThanOrEqual(5);
  const cellOfHighest = page.locator('.pw__cell', { has: page.locator('.pw__disc', { hasText: new RegExp(`^${highestLabel}$`) }) });
  await cellOfHighest.click({ force: true });
  await expect(page.locator('.games-frame__notice')).toHaveText(new RegExp(`^Reach 2 before ${highestLabel}$`));
  // The head of the path and the next number are each marked.
  await expect(page.locator('.pw__cell[data-head]')).toHaveCount(1);
  await expect(page.locator('.pw__disc[data-next]')).toHaveCount(1);
});

test('with prefers-reduced-motion: reduce no game animation or transition runs', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await registerSmokeUser(page);

  const assertStill = async (what: string, boardSelector: string) => {
    const result = await page.evaluate(() => {
      const offenders: string[] = [];
      const root = document.querySelector('.games');
      const els = root ? [root, ...Array.from(root.querySelectorAll('*'))] : [];
      for (const el of els) {
        for (const pseudo of [null, '::before', '::after']) {
          const cs = getComputedStyle(el, pseudo);
          if (cs.animationName !== 'none' && cs.animationName !== '') offenders.push(`${el.className} ${pseudo ?? ''} animation ${cs.animationName}`);
          if (cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0)) offenders.push(`${el.className} ${pseudo ?? ''} transition ${cs.transitionDuration}`);
        }
      }
      return { offenders: offenders.slice(0, 5), running: document.getAnimations().length };
    });
    expect(result.offenders, `${what}: computed animation / transition`).toEqual([]);
    expect(result.running, `${what}: running animations`).toBe(0);
    // Without the entrance and float animations the board must still be there, fully shown and sized.
    const board = page.locator(boardSelector);
    await expect(board, `${what}: board visible`).toBeVisible();
    const shown = await board.evaluate((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { opacity: Number(cs.opacity), visibility: cs.visibility, width: r.width, height: r.height };
    });
    expect(shown.opacity, `${what}: board opacity`).toBe(1);
    expect(shown.visibility, `${what}: board visibility`).toBe('visible');
    expect(shown.width, `${what}: board width`).toBeGreaterThan(100);
    expect(shown.height, `${what}: board height`).toBeGreaterThan(100);
  };

  await openGame(page, '2048');
  await page.getByRole('group', { name: /2048 board/ }).focus();
  for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) await page.keyboard.press(key);
  await page.getByRole('button', { name: 'How to play' }).click();
  await assertStill('2048', '.g2048__board');

  await openGame(page, 'pathway');
  await drawSomePath(page, 4);
  await assertStill('Pathway', '.pw__board');

  await openGame(page, 'sudoku');
  await expect(page.getByRole('group', { name: /Sudoku board/ })).not.toHaveAttribute('aria-busy', 'true');
  await page.locator('.su__cell:not(.su__cell--given)').first().click();
  await page.getByRole('button', { name: /^1, / }).click();
  await assertStill('Sudoku', '.su__board');
});

// The message line reserves one line above 720px wide and two lines at 720px and below (owner decision,
// 2026-12-05); the board must not move when a message appears, wide or narrow.
const MESSAGE_WIDTHS: readonly { width: number; height: number; lines: 1 | 2 }[] = [
  { width: 1280, height: 800, lines: 1 },
  { width: 880, height: 560, lines: 1 },
  { width: 721, height: 700, lines: 1 },
  { width: 720, height: 700, lines: 2 },
  { width: 600, height: 700, lines: 2 },
];

for (const viewport of MESSAGE_WIDTHS) {
  test(`Pathway reserves ${viewport.lines} message line(s) and the board does not move when a reason shows at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, 'pathway');
    await page.setViewportSize(viewport);
    // The board floats and leans, so its painted top moves on its own; layout shift is what is measured.
    await flatten(page);
    await page.getByRole('button', { name: '5×5' }).click();
    await expect(page.locator('.pw__cell')).toHaveCount(25);

    const board = page.locator('.pw__grid');
    // Measured from the page title, which sits above the message line and never moves with it, so the
    // page scrolling (focusing the board at a small window) cannot read as a layout shift.
    const title = page.getByRole('heading', { level: 1 });
    const top = async () => {
      const [b, t] = await Promise.all([board.boundingBox(), title.boundingBox()]);
      return (b?.y ?? Number.NaN) - (t?.y ?? Number.NaN);
    };
    const notice = page.locator('.games-frame__notice');
    const lineHeight = await notice.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    const noticeHeight = async () => (await notice.boundingBox())?.height ?? Number.NaN;

    await expect(notice).toHaveText('');
    const before = await top();
    expect(Number.isFinite(before)).toBe(true);
    // Empty, the line already holds exactly the reserved number of lines.
    expect(Math.abs((await noticeHeight()) - viewport.lines * lineHeight), `${viewport.lines} reserved line(s) when empty`).toBeLessThanOrEqual(0.5);

    // Press one arrow key until the walk is refused (the edge, or a number out of order).
    await page.getByRole('group', { name: /Pathway board/ }).focus();
    for (let i = 0; i < 9 && (await notice.innerText()) === ''; i += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await expect(notice).not.toHaveText('');
    expect(Math.abs((await top()) - before) <= 0.5, 'board top is unchanged while the reason shows').toBe(true);

    // The same holds for the longest message the page can show, wrapped as tightly as the width allows.
    await notice.evaluate((el) => {
      el.textContent = 'Every number is reached, but cells are still empty — the path must cover every cell';
    });
    const used = await notice.evaluate((el) => (el as HTMLElement).scrollHeight);
    if (viewport.lines === 2) {
      // This is the case the second line is reserved for: the message really does wrap.
      expect(used, 'the longest message wraps onto a second line at this width').toBeGreaterThan(lineHeight * 1.5);
    }
    expect(used, 'the longest message fits the reserved space').toBeLessThanOrEqual(viewport.lines * lineHeight + 0.5);
    expect(Math.abs((await noticeHeight()) - viewport.lines * lineHeight), 'the message box did not grow').toBeLessThanOrEqual(0.5);
    expect(Math.abs((await top()) - before) <= 0.5, 'board top is unchanged for the longest message').toBe(true);
  });
}

test('no vertical scrollbar appears on Pathway and 2048 at 1280x720', async ({ page }) => {
  await registerSmokeUser(page);
  const noVerticalScroll = async (what: string) => {
    const found = await page.evaluate(() => {
      const out: string[] = [];
      const doc = document.documentElement;
      if (doc.scrollHeight > doc.clientHeight + 1) out.push(`document ${doc.scrollHeight} > ${doc.clientHeight}`);
      for (let el: Element | null = document.querySelector('.games'); el; el = el.parentElement) {
        const overflowY = getComputedStyle(el).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
          out.push(`${el.tagName.toLowerCase()}.${(el as HTMLElement).className} ${el.scrollHeight} > ${el.clientHeight}`);
        }
      }
      return out;
    });
    expect(found, `${what}: no vertical scrolling container`).toEqual([]);
  };
  await openGame(page, 'pathway');
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator('.pw__cell')).toHaveCount(25);
  await noVerticalScroll('Pathway 5x5');
  await drawSomePath(page, 4);
  await page.waitForTimeout(400);
  await noVerticalScroll('Pathway 5x5 with a path');
  await openGame(page, '2048');
  await expect(page.locator('.g2048__cell')).toHaveCount(16);
  await noVerticalScroll('2048');
});

type Point = { x: number; y: number };

/**
 * Where a set of cells is actually painted. getBoundingClientRect cannot say: it follows the layout
 * transform, while the browser has been seen to paint a leaning board somewhere else (clicks near the
 * top corners missed the painted key by about 16px). So every other thing on the board is made
 * transparent, each wanted cell gets its own flat colour, the board is photographed, and the centre of
 * each colour is found in the pixels. Returns page coordinates, in the order of `indices`.
 */
async function paintedCentres(page: Page, cellSelector: string, boardSelector: string, indices: readonly number[]): Promise<Point[]> {
  const colours = ['#ff00ff', '#00ff00', '#00ffff', '#ffff00', '#ff0000', '#0000ff', '#ff8000', '#80ff00'];
  expect(indices.length).toBeLessThanOrEqual(colours.length);
  const style = await page.addStyleTag({
    content: `.games-surface, .games-surface::before, .games-surface::after, .games-surface *, .games-surface *::before, .games-surface *::after {
      background: transparent !important; background-image: none !important; box-shadow: none !important; text-shadow: none !important;
      color: transparent !important; border-color: transparent !important; outline: none !important; filter: none !important;
      opacity: 1 !important; transition: none !important; animation: none !important; }
    .games-surface__stage svg { visibility: hidden !important; }
    .games-surface :is(.su__cell, .pw__cell) { mix-blend-mode: normal !important; }`,
  });
  await page.evaluate(
    ([sel, idx, cols]) => {
      const els = document.querySelectorAll(sel);
      idx.forEach((i, k) => (els[i] as HTMLElement).style.setProperty('background', cols[k], 'important'));
    },
    [cellSelector, [...indices], colours] as const,
  );
  const box = await page.locator(boardSelector).boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize() as { width: number; height: number };
  const pad = 24;
  const clip = {
    x: Math.max(0, Math.floor((box?.x ?? 0) - pad)),
    y: Math.max(0, Math.floor((box?.y ?? 0) - pad)),
    width: 0,
    height: 0,
  };
  clip.width = Math.min(viewport.width - clip.x, Math.ceil((box?.width ?? 0) + 2 * pad));
  clip.height = Math.min(viewport.height - clip.y, Math.ceil((box?.height ?? 0) + 2 * pad));
  const png = (await page.screenshot({ clip })).toString('base64');
  const centres = await page.evaluate(
    async ([data, cols, origin]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const g = canvas.getContext('2d') as CanvasRenderingContext2D;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, canvas.width, canvas.height).data;
      const rgb = cols.map((c) => [1, 3, 5].map((o) => parseInt(c.slice(o, o + 2), 16)));
      const sums = cols.map(() => ({ n: 0, x: 0, y: 0 }));
      for (let y = 0; y < canvas.height; y += 1) {
        for (let x = 0; x < canvas.width; x += 1) {
          const k = (y * canvas.width + x) * 4;
          const hit = rgb.findIndex((c) => Math.abs(px[k] - c[0]) < 24 && Math.abs(px[k + 1] - c[1]) < 24 && Math.abs(px[k + 2] - c[2]) < 24);
          if (hit >= 0) {
            sums[hit].n += 1;
            sums[hit].x += x + 0.5;
            sums[hit].y += y + 0.5;
          }
        }
      }
      return sums.map((s) => ({ n: s.n, x: origin[0] + s.x / s.n, y: origin[1] + s.y / s.n }));
    },
    [png, colours, [clip.x, clip.y]] as const,
  );
  await page.evaluate(
    ([sel, idx]) => {
      const els = document.querySelectorAll(sel);
      idx.forEach((i) => (els[i] as HTMLElement).style.removeProperty('background'));
    },
    [cellSelector, [...indices]] as const,
  );
  await style.evaluate((el) => (el as Element).remove());
  return indices.map((i, k) => {
    // A cell covered by nothing but its own colour must show up with a real area.
    expect(centres[k].n, `cell ${i}: painted pixels found`).toBeGreaterThan(30);
    return { x: centres[k].x, y: centres[k].y };
  });
}

test.describe('pointer accuracy on the leaning boards', () => {
  // The resting lean is the geometry under test; with motion reduced (set per test with emulateMedia, which
  // the CSS honours; the test.use option did not stop the animations) the board holds it still, so the
  // painted position measured first is still the painted position when the click arrives.
  test.use({ viewport: { width: 1280, height: 900 } });

  test('a click on the painted centre of a Sudoku cap selects that cell (corners and middle of 9x9)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await registerSmokeUser(page);
    await openGame(page, 'sudoku');
    await page.getByRole('button', { name: 'Easy' }).click();
    await expect(page.locator('.su__cell')).toHaveCount(81);
    await expect(page.locator('.su__cell--skeleton')).toHaveCount(0);

    const targets = [0, 8, 72, 80, 40];
    const centres = await paintedCentres(page, '.su__cell', '.su__board', targets);
    for (const [k, index] of targets.entries()) {
      await page.mouse.click(centres[k].x, centres[k].y);
      const selected = await page.locator('.su__cell').evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-current') === 'true'));
      expect(selected, `click on the painted centre of cell ${index} (row ${Math.floor(index / 9) + 1}, column ${(index % 9) + 1}) selects it`).toBe(index);
    }
  });

  test('a Pathway mouse drag from a corner extends the path through exactly the cells it crosses', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await registerSmokeUser(page);
    await openGame(page, 'pathway');
    await page.getByRole('button', { name: '5×5' }).click();
    await expect(page.locator('.pw__cell')).toHaveCount(25);

    // A random puzzle: deal new ones until the 1 sits in a corner with at least three free cells along an
    // edge (a cell is free when it has no number, or holds the next number in order).
    const size = 5;
    let plan: { start: number; run: number[] } | null = null;
    for (let attempt = 0; attempt < 120 && plan === null; attempt += 1) {
      if (attempt > 0) await page.getByRole('button', { name: 'New game' }).click();
      const numbers = await page.locator('.pw__cell').evaluateAll((els) => els.map((el) => {
        const t = el.querySelector('.pw__disc')?.textContent?.trim();
        return t ? Number(t) : null;
      }));
      const start = numbers.indexOf(1);
      const corners = [0, size - 1, size * (size - 1), size * size - 1];
      if (!corners.includes(start)) continue;
      const r0 = Math.floor(start / size);
      const c0 = start % size;
      for (const [dr, dc] of [[0, c0 === 0 ? 1 : -1], [r0 === 0 ? 1 : -1, 0]]) {
        const run: number[] = [];
        let expected = 2;
        for (let step = 1; step < size; step += 1) {
          const idx = (r0 + dr * step) * size + (c0 + dc * step);
          const n = numbers[idx];
          if (n !== null && n !== expected) break;
          if (n !== null) expected += 1;
          run.push(idx);
        }
        if (run.length >= 3 && plan === null) plan = { start, run: run.slice(0, 4) };
      }
    }
    expect(plan, 'a puzzle with the 1 in a corner and a free edge was dealt').not.toBeNull();
    const { start, run } = plan as { start: number; run: number[] };

    const order = [start, ...run];
    const centres = await paintedCentres(page, '.pw__cell', '.pw__board', order);
    await page.mouse.move(centres[0].x, centres[0].y);
    await page.mouse.down();
    for (const c of centres.slice(1)) {
      await page.mouse.move(c.x, c.y, { steps: 6 });
    }
    await page.mouse.up();

    const onPath = await page.locator('.pw__cell').evaluateAll((els) => els.flatMap((el, i) => (el.hasAttribute('data-on-path') ? [i] : [])));
    expect(onPath, 'the path runs through exactly the crossed cells').toEqual([...order].sort((a, b) => a - b));
    await expect(page.locator('.pw__cell[data-head]')).toHaveCount(1);
    const head = await page.locator('.pw__cell').evaluateAll((els) => els.findIndex((el) => el.hasAttribute('data-head')));
    expect(head, 'the head is on the last cell crossed').toBe(order[order.length - 1]);
  });
});

test.describe('Sudoku digit pad on a touch screen', () => {
  // A coarse pointer once gave every key a 61px minimum: nine of them could not fit beside the board, so
  // the pad grew and stretched the board far below its grid.
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true });

  test('the 9x9 pad stays as tall as the board and the board keeps the height of its grid', async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, 'sudoku');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the page sees a coarse pointer').toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await flatten(page);
    await page.getByRole('button', { name: 'Easy' }).click();
    await expect(page.locator('.su__cell')).toHaveCount(81);
    const board = (await cellBoxes(page, '.su__board'))[0];
    const grid = (await cellBoxes(page, '.su__grid'))[0];
    const pad = (await cellBoxes(page, '.su__pad'))[0];
    expect(Math.abs(pad.height - board.height), 'pad as tall as the board').toBeLessThanOrEqual(TOLERANCE);
    // The board is its grid plus its own frame (padding and border), nothing more.
    expect(board.height - grid.height, 'board height beyond its grid').toBeLessThan(30);
    for (const [i, k] of (await cellBoxes(page, '.su__key')).entries()) expect(k.height, `key ${i + 1}: usable height`).toBeGreaterThanOrEqual(36);
  });
});

test('in forced colours every Sudoku cell, digit key and Pathway key keeps a visible outline', async ({ page }) => {
  await registerSmokeUser(page);
  await page.emulateMedia({ forcedColors: 'active' });
  const borders = (selector: string, pseudo: string | null = null) =>
    page.locator(selector).evaluateAll((els, p) => els.map((el) => parseFloat(getComputedStyle(el, p).borderTopWidth)), pseudo);

  await openGame(page, 'sudoku');
  await page.getByRole('button', { name: 'Easy' }).click();
  await expect(page.locator('.su__cell')).toHaveCount(81);
  await expect(page.locator('.su__cell--skeleton')).toHaveCount(0);
  expect((await borders('.su__cell')).every((w) => w >= 1), 'Sudoku cells').toBe(true);
  expect((await borders('.su__key')).every((w) => w >= 1), 'digit keys').toBe(true);
  // The selected cell stands out from the others by a heavier outline.
  await page.locator('.su__cell:not(.su__cell--given)').first().click({ force: true });
  expect((await borders('.su__cell--selected'))[0], 'selected cell').toBeGreaterThanOrEqual(3);

  await openGame(page, 'pathway');
  await page.getByRole('button', { name: '5×5' }).click();
  await expect(page.locator('.pw__cell')).toHaveCount(25);
  expect((await borders('.pw__cell', '::before')).every((w) => w >= 1), 'Pathway keys').toBe(true);
});
