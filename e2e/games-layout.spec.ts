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
  test(`Sudoku cells are equal squares and the digit keys stand left of the board at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, 'sudoku');
    // Account setup and onboarding run at the default size; their dialogs are not under test here.
    await page.setViewportSize(viewport);

    for (const [name, size] of [
      ['Mini', 6],
      ['Easy', 9],
    ] as const) {
      await page.getByRole('button', { name }).click();
      await expect(page.locator('.su__cell')).toHaveCount(size * size);
      await expect(page.locator('.su__cell--skeleton')).toHaveCount(0);

      const cells = await cellBoxes(page, '.su__cell');
      const first = cells[0];
      for (const [i, c] of cells.entries()) {
        const where = `${name} cell ${i} at ${viewport.width}px`;
        expect(Math.abs(c.width - c.height), `${where}: square`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.width - first.width), `${where}: same width`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.left - (first.left + (i % size) * first.width)), `${where}: column position`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(c.top - (first.top + Math.floor(i / size) * first.height)), `${where}: row position`).toBeLessThanOrEqual(TOLERANCE);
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
        expect(k.height, `${name} key ${i + 1}: usable height`).toBeGreaterThanOrEqual(36);
      }
      await noHorizontalScroll(page, `Sudoku ${name} at ${viewport.width}px`);
    }
  });

  test(`2048 cells are equal squares at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, '2048');
    // Account setup and onboarding run at the default size; their dialogs are not under test here.
    await page.setViewportSize(viewport);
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
  await notOne.click();
  await expect(page.locator('.games-frame__notice')).toHaveText('Start on the number 1');
  await expect(page.locator('.pw__cell[data-rejected]')).toHaveCount(1);

  // Start on 1, then step on the highest number too early.
  await board.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(/^Next: 2 · 24 cells left$/)).toBeVisible();
  const highestLabel = (await page.locator('.pw__disc').evaluateAll((els) => els.map((el) => Number(el.textContent)))).reduce((a, b) => Math.max(a, b), 0);
  expect(highestLabel).toBeGreaterThanOrEqual(5);
  const cellOfHighest = page.locator('.pw__cell', { has: page.locator('.pw__disc', { hasText: new RegExp(`^${highestLabel}$`) }) });
  await cellOfHighest.click();
  await expect(page.locator('.games-frame__notice')).toHaveText(new RegExp(`^Reach 2 before ${highestLabel}$`));
  // The head of the path and the next number are each marked.
  await expect(page.locator('.pw__cell[data-head]')).toHaveCount(1);
  await expect(page.locator('.pw__disc[data-next]')).toHaveCount(1);
});

test('with prefers-reduced-motion: reduce no game animation or transition runs', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await registerSmokeUser(page);

  const assertStill = async (what: string) => {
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
  };

  await openGame(page, '2048');
  await page.getByRole('group', { name: /2048 board/ }).focus();
  for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) await page.keyboard.press(key);
  await page.getByRole('button', { name: 'How to play' }).click();
  await assertStill('2048');

  await openGame(page, 'pathway');
  await drawSomePath(page, 4);
  await assertStill('Pathway');

  await openGame(page, 'sudoku');
  await expect(page.getByRole('group', { name: /Sudoku board/ })).not.toHaveAttribute('aria-busy', 'true');
  await page.locator('.su__cell:not(.su__cell--given)').first().click();
  await page.getByRole('button', { name: /^1, / }).click();
  await assertStill('Sudoku');
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 880, height: 560 },
]) {
  test(`Pathway board does not move when a refused step shows its reason at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await openGame(page, 'pathway');
    await page.setViewportSize(viewport);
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

    await expect(notice).toHaveText('');
    const before = await top();
    expect(Number.isFinite(before)).toBe(true);

    // Press one arrow key until the walk is refused (the edge, or a number out of order).
    await page.getByRole('group', { name: /Pathway board/ }).focus();
    for (let i = 0; i < 9 && (await notice.innerText()) === ''; i += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await expect(notice).not.toHaveText('');
    expect(Math.abs((await top()) - before) <= 0.5, 'board top is unchanged while the reason shows').toBe(true);

    // The same holds for the longest message the page can show, wrapped as tightly as possible.
    await notice.evaluate((el) => {
      el.textContent = 'Every number is reached, but cells are still empty — the path must cover every cell';
    });
    expect(Math.abs((await top()) - before) <= 0.5, 'board top is unchanged for the longest message').toBe(true);
    const lineHeight = await notice.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    const box = await notice.boundingBox();
    const scroll = await notice.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(scroll, 'the longest message fits the reserved space').toBeLessThanOrEqual(0);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(lineHeight * 2 - 0.5);
  });
}
