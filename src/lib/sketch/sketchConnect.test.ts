import { describe, expect, it } from 'vitest';
import type {
  ExcalidrawArrowElement,
  ExcalidrawElement,
} from '@excalidraw/excalidraw/element/types';
import {
  ARROW_GAP,
  ELBOW_ARROW_GAP,
  SLOT_GAP,
  arrowStyleFromAppState,
  buildArrowBetween,
  buildNewShapeAndArrow,
  canShowHandles,
  centredAt,
  edgeMidpoint,
  findFreeSlot,
  handlePositions,
  hitTestBindable,
  mergeIntoScene,
  pointInShape,
  sceneToScreen,
  screenToScene,
  type ArrowStyle,
  type BindableShape,
  type ConnectEnv,
} from './sketchConnect';

function makeEnv(): ConnectEnv {
  let n = 0;
  return { id: () => `id${(n += 1)}`, seed: () => 7, now: () => 1000 };
}

const STYLE: ArrowStyle = {
  strokeColor: '#ff0000',
  strokeWidth: 4,
  strokeStyle: 'dashed',
  roughness: 0,
  opacity: 80,
  startArrowhead: null,
  endArrowhead: 'triangle',
  arrowType: 'round',
};

function shape(
  over: Partial<BindableShape> & { id: string; type?: BindableShape['type'] },
): BindableShape {
  return {
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 160,
    height: 80,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: '#ffc9c9',
    fillStyle: 'hachure',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: 'a0',
    roundness: { type: 3 },
    seed: 1,
    version: 5,
    versionNonce: 2,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    ...over,
  } as BindableShape;
}

function arrowOf(result: { changed: ExcalidrawElement[]; arrowId: string }): ExcalidrawArrowElement {
  const a = result.changed.find((e) => e.id === result.arrowId);
  expect(a?.type).toBe('arrow');
  return a as ExcalidrawArrowElement;
}

describe('viewport transform', () => {
  const cases = [
    { scrollX: 0, scrollY: 0, zoom: 1 },
    { scrollX: 120, scrollY: -40, zoom: 0.5 },
    { scrollX: -300, scrollY: 75, zoom: 2 },
    { scrollX: 10, scrollY: 20, zoom: 1.5, offsetLeft: 297, offsetTop: 164 },
  ];
  it.each(cases)('round-trips scene and screen coordinates %o', (vp) => {
    const p = { x: 345.5, y: -12.25 };
    const back = screenToScene(sceneToScreen(p, vp), vp);
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
  });

  it('matches the Excalidraw formula (scene + scroll) * zoom + offset', () => {
    expect(sceneToScreen({ x: 100, y: 50 }, { scrollX: 20, scrollY: -10, zoom: 2, offsetLeft: 7, offsetTop: 3 })).toEqual({
      x: 247,
      y: 83,
    });
  });
});

describe('handlePositions', () => {
  const el = { x: 100, y: 200, width: 160, height: 80 };

  it('places handles outside each edge at 100% zoom', () => {
    const h = handlePositions(el, { scrollX: 0, scrollY: 0, zoom: 1 }, 30);
    expect(h.top).toEqual({ x: 180, y: 170 });
    expect(h.bottom).toEqual({ x: 180, y: 310 });
    expect(h.left).toEqual({ x: 70, y: 240 });
    expect(h.right).toEqual({ x: 290, y: 240 });
  });

  it('follows scroll and zoom while keeping a constant pixel offset', () => {
    const vp = { scrollX: 50, scrollY: -20, zoom: 0.5 };
    const h = handlePositions(el, vp, 30);
    // right edge midpoint (260, 240) -> ((260+50)*0.5, (240-20)*0.5) = (155, 110), then +30px
    expect(h.right).toEqual({ x: 185, y: 110 });
    // top edge midpoint (180, 200) -> (115, 90), then -30px in y
    expect(h.top).toEqual({ x: 115, y: 60 });
  });

  it('scales the edge position at 200% zoom', () => {
    const h = handlePositions(el, { scrollX: 0, scrollY: 0, zoom: 2 }, 30);
    expect(h.left).toEqual({ x: 200 - 30, y: 480 });
    expect(h.bottom).toEqual({ x: 360, y: 560 + 30 });
  });

  it('edgeMidpoint returns the scene midpoints', () => {
    expect(edgeMidpoint(el, 'right')).toEqual({ x: 260, y: 240 });
    expect(edgeMidpoint(el, 'top')).toEqual({ x: 180, y: 200 });
  });
});

describe('canShowHandles', () => {
  it('accepts rectangle, diamond and ellipse', () => {
    for (const type of ['rectangle', 'diamond', 'ellipse'] as const) {
      expect(canShowHandles(shape({ id: 'a', type }))).toBe(true);
    }
  });
  it('hides for rotated, locked and deleted shapes', () => {
    expect(canShowHandles(shape({ id: 'a', angle: 0.3 as BindableShape['angle'] }))).toBe(false);
    expect(canShowHandles(shape({ id: 'a', locked: true }))).toBe(false);
    expect(canShowHandles(shape({ id: 'a', isDeleted: true }))).toBe(false);
  });
  it('rejects text and arrows', () => {
    expect(canShowHandles({ ...shape({ id: 't' }), type: 'text' } as unknown as ExcalidrawElement)).toBe(false);
    expect(canShowHandles({ ...shape({ id: 'r' }), type: 'arrow' } as unknown as ExcalidrawElement)).toBe(false);
  });
});

describe('findFreeSlot', () => {
  const src = shape({ id: 's', x: 400, y: 300 });

  it('uses the Cmd/Ctrl+Arrow slot in each direction when free', () => {
    expect(findFreeSlot(src, 'right', [src])).toEqual({ x: 400 + 160 + SLOT_GAP, y: 300 });
    expect(findFreeSlot(src, 'left', [src])).toEqual({ x: 400 - 160 - SLOT_GAP, y: 300 });
    expect(findFreeSlot(src, 'bottom', [src])).toEqual({ x: 400, y: 300 + 80 + SLOT_GAP });
    expect(findFreeSlot(src, 'top', [src])).toEqual({ x: 400, y: 300 - 80 - SLOT_GAP });
  });

  it('moves sideways when the slot is occupied (right: down first, then up)', () => {
    const blocker = shape({ id: 'b', x: 660, y: 300 });
    const slot = findFreeSlot(src, 'right', [src, blocker]);
    expect(slot.x).toBe(660);
    expect(slot.y).toBe(300 + 80 + 40);
    const second = shape({ id: 'c', x: 660, y: 300 + 80 + 40 });
    const slot2 = findFreeSlot(src, 'right', [src, blocker, second]);
    expect(slot2).toEqual({ x: 660, y: 300 - 80 - 40 });
  });

  it('moves sideways for vertical directions too', () => {
    const blocker = shape({ id: 'b', x: 400, y: 480 });
    const slot = findFreeSlot(src, 'bottom', [src, blocker]);
    expect(slot).toEqual({ x: 400 + 160 + 40, y: 480 });
  });

  it('never returns a slot overlapping an existing shape', () => {
    const wall = [-2, -1, 0, 1, 2].map((i) => shape({ id: `w${i}`, x: 660, y: 300 + i * 120 }));
    const slot = findFreeSlot(src, 'right', [src, ...wall]);
    const cand = { x: slot.x, y: slot.y, width: 160, height: 80 };
    for (const w of wall) {
      const overlaps =
        cand.x < w.x + w.width && cand.x + cand.width > w.x && cand.y < w.y + w.height && cand.y + cand.height > w.y;
      expect(overlaps).toBe(false);
    }
  });

  it('ignores deleted elements, arrows and container-bound text', () => {
    const deleted = shape({ id: 'd', x: 660, y: 300, isDeleted: true });
    const arrow = { ...shape({ id: 'a', x: 560, y: 300, width: 100, height: 0 }), type: 'arrow' } as unknown as ExcalidrawElement;
    const boundText = {
      ...shape({ id: 't', x: 660, y: 300 }),
      type: 'text',
      containerId: 'x',
    } as unknown as ExcalidrawElement;
    expect(findFreeSlot(src, 'right', [src, deleted, arrow, boundText])).toEqual({ x: 660, y: 300 });
  });

  it('pushes one row further out when a whole row is blocked', () => {
    const wall = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((i) => shape({ id: `w${i}`, x: 660, y: 300 + i * 120 }));
    const slot = findFreeSlot(src, 'right', [src, ...wall]);
    expect(slot.x).toBeGreaterThan(660);
  });
});

describe('hit testing', () => {
  const rect = shape({ id: 'r', x: 0, y: 0, width: 100, height: 50 });
  const ellipse = shape({ id: 'e', type: 'ellipse', x: 300, y: 0, width: 100, height: 100 });
  const diamond = shape({ id: 'd', type: 'diamond', x: 600, y: 0, width: 100, height: 100 });

  it('hits inside, on the edge and within tolerance of a rectangle', () => {
    expect(pointInShape(rect as never, { x: 50, y: 25 }, 0)).toBe(true);
    expect(pointInShape(rect as never, { x: 100, y: 50 }, 0)).toBe(true);
    expect(pointInShape(rect as never, { x: 104, y: 25 }, 5)).toBe(true);
    expect(pointInShape(rect as never, { x: 110, y: 25 }, 5)).toBe(false);
  });

  it('respects the ellipse outline (bounding-box corner is a miss)', () => {
    expect(pointInShape(ellipse, { x: 350, y: 50 }, 0)).toBe(true);
    expect(pointInShape(ellipse, { x: 302, y: 2 }, 0)).toBe(false);
  });

  it('respects the diamond outline', () => {
    expect(pointInShape(diamond, { x: 650, y: 50 }, 0)).toBe(true);
    expect(pointInShape(diamond, { x: 605, y: 5 }, 0)).toBe(false);
    expect(pointInShape(diamond, { x: 625, y: 25 }, 0)).toBe(true);
  });

  it('accounts for rotation', () => {
    const rotated = shape({ id: 'x', x: 0, y: 0, width: 200, height: 20, angle: (Math.PI / 2) as BindableShape['angle'] });
    // Rotated 90 degrees around (100, 10): it now spans y from -90 to 110 at x about 100.
    expect(pointInShape(rotated, { x: 100, y: 100 }, 0)).toBe(true);
    expect(pointInShape(rotated, { x: 190, y: 10 }, 0)).toBe(false);
  });

  it('returns the topmost shape and skips deleted and non-bindable elements', () => {
    const under = shape({ id: 'under', x: 0, y: 0 });
    const over = shape({ id: 'over', x: 10, y: 10 });
    const gone = shape({ id: 'gone', x: 10, y: 10, isDeleted: true });
    const text = { ...shape({ id: 'txt', x: 0, y: 0 }), type: 'text' } as unknown as ExcalidrawElement;
    expect(hitTestBindable({ x: 50, y: 40 }, [under, over, gone, text], 0)?.id).toBe('over');
    expect(hitTestBindable({ x: 5, y: 5 }, [under, over], 0)?.id).toBe('under');
    expect(hitTestBindable({ x: 900, y: 900 }, [under, over], 0)).toBeNull();
  });
});

describe('buildNewShapeAndArrow', () => {
  const src = shape({ id: 'src', x: 0, y: 0, boundElements: [{ id: 'label', type: 'text' }] });
  const at = { x: 260, y: 0 };

  it('clones type, size and style and binds the arrow to both shapes', () => {
    const env = makeEnv();
    const result = buildNewShapeAndArrow(src, at, STYLE, env);
    const [patchedSource, fresh] = result.changed as BindableShape[];
    const arrow = arrowOf(result);

    expect(patchedSource!.id).toBe('src');
    expect(fresh!.id).toBe(result.selectId);
    expect(fresh!.id).not.toBe('src');
    expect(fresh).toMatchObject({
      type: 'rectangle',
      x: 260,
      y: 0,
      width: 160,
      height: 80,
      backgroundColor: '#ffc9c9',
      fillStyle: 'hachure',
      roundness: { type: 3 },
      groupIds: [],
      isDeleted: false,
    });
    expect(arrow.startBinding?.elementId).toBe('src');
    expect(arrow.endBinding?.elementId).toBe(fresh!.id);
    expect(patchedSource!.boundElements).toEqual([
      { id: 'label', type: 'text' },
      { id: arrow.id, type: 'arrow' },
    ]);
    expect(fresh!.boundElements).toEqual([{ id: arrow.id, type: 'arrow' }]);
    expect(patchedSource!.version).toBe(src.version + 1);
  });

  it('does not mutate the source element', () => {
    const before = JSON.stringify(src);
    buildNewShapeAndArrow(src, at, STYLE, makeEnv());
    expect(JSON.stringify(src)).toBe(before);
  });

  it('places a horizontal arrow tip-to-tip with the gap on both ends', () => {
    const arrow = arrowOf(buildNewShapeAndArrow(src, at, STYLE, makeEnv()));
    expect(arrow.x).toBe(160 + ARROW_GAP);
    expect(arrow.y).toBe(40);
    expect(arrow.width).toBe(100 - 2 * ARROW_GAP);
    expect(arrow.height).toBe(0);
    expect(arrow.points).toEqual([
      [0, 0],
      [90, 0],
    ]);
  });

  it('places a vertical arrow below the source', () => {
    const arrow = arrowOf(buildNewShapeAndArrow(src, { x: 0, y: 180 }, STYLE, makeEnv()));
    expect(arrow.x).toBe(80);
    expect(arrow.y).toBe(80 + ARROW_GAP);
    expect(arrow.points[1]).toEqual([0, 100 - 2 * ARROW_GAP]);
  });

  it('points left and up with negative deltas', () => {
    const left = arrowOf(buildNewShapeAndArrow(src, { x: -260, y: 0 }, STYLE, makeEnv()));
    expect(left.x).toBe(0 - ARROW_GAP);
    expect(left.points[1]).toEqual([-(100 - 2 * ARROW_GAP), 0]);
    const up = arrowOf(buildNewShapeAndArrow(src, { x: 0, y: -180 }, STYLE, makeEnv()));
    expect(up.y).toBe(0 - ARROW_GAP);
    expect(up.points[1]).toEqual([0, -(100 - 2 * ARROW_GAP)]);
  });

  it('applies the user arrow style and a round roundness', () => {
    const arrow = arrowOf(buildNewShapeAndArrow(src, at, STYLE, makeEnv()));
    expect(arrow).toMatchObject({
      strokeColor: '#ff0000',
      strokeWidth: 4,
      strokeStyle: 'dashed',
      opacity: 80,
      startArrowhead: null,
      endArrowhead: 'triangle',
      elbowed: false,
      roundness: { type: 2 },
      isDeleted: false,
    });
  });

  it('uses a sharp arrow with no roundness', () => {
    const arrow = arrowOf(buildNewShapeAndArrow(src, at, { ...STYLE, arrowType: 'sharp' }, makeEnv()));
    expect(arrow.roundness).toBeNull();
    expect(arrow.elbowed).toBe(false);
  });

  it('builds an elbow arrow with fixed-point bindings when axis aligned (as Cmd/Ctrl+Arrow does)', () => {
    const arrow = arrowOf(buildNewShapeAndArrow(src, at, { ...STYLE, arrowType: 'elbow' }, makeEnv())) as ExcalidrawArrowElement & {
      startBinding: { fixedPoint: [number, number] };
      endBinding: { fixedPoint: [number, number] };
    };
    expect(arrow.elbowed).toBe(true);
    expect(arrow.startBinding.fixedPoint[0]).toBeCloseTo(1 + ELBOW_ARROW_GAP / 160, 6);
    expect(arrow.startBinding.fixedPoint[1]).toBeCloseTo(0.5001, 6);
    expect(arrow.endBinding.fixedPoint[0]).toBeCloseTo(-ELBOW_ARROW_GAP / 160, 6);
  });

  it('falls back to a straight arrow for an elbow default when the shapes are not aligned', () => {
    const arrow = arrowOf(buildNewShapeAndArrow(src, { x: 260, y: 90 }, { ...STYLE, arrowType: 'elbow' }, makeEnv()));
    expect(arrow.elbowed).toBe(false);
  });

  it('keeps ellipse and diamond types and aims at the outline, not the bounding box', () => {
    for (const type of ['ellipse', 'diamond'] as const) {
      const s = shape({ id: 's', type, x: 0, y: 0, width: 100, height: 100 });
      const result = buildNewShapeAndArrow(s, { x: 200, y: 0 }, STYLE, makeEnv());
      expect((result.changed[1] as BindableShape).type).toBe(type);
      const arrow = arrowOf(result);
      expect(arrow.x).toBeCloseTo(100 + ARROW_GAP, 6);
    }
  });

  it('is plain JSON (survives a save and reload unchanged)', () => {
    const result = buildNewShapeAndArrow(src, at, STYLE, makeEnv());
    expect(JSON.parse(JSON.stringify(result.changed))).toEqual(result.changed);
  });
});

describe('buildArrowBetween', () => {
  const a = shape({ id: 'a', x: 0, y: 0 });
  const b = shape({ id: 'b', type: 'ellipse', x: 400, y: 300, boundElements: [{ id: 'other', type: 'arrow' }] });

  it('binds one arrow to both shapes and lists it in both boundElements', () => {
    const result = buildArrowBetween(a, b, STYLE, makeEnv());
    const [pa, pb] = result.changed as BindableShape[];
    const arrow = arrowOf(result);
    expect(arrow.startBinding?.elementId).toBe('a');
    expect(arrow.endBinding?.elementId).toBe('b');
    expect(pa!.boundElements).toEqual([{ id: arrow.id, type: 'arrow' }]);
    expect(pb!.boundElements).toEqual([
      { id: 'other', type: 'arrow' },
      { id: arrow.id, type: 'arrow' },
    ]);
    expect(result.selectId).toBe('b');
  });

  it('runs centre to centre, clipped at both outlines, never inside either shape', () => {
    const arrow = arrowOf(buildArrowBetween(a, b, STYLE, makeEnv()));
    const end = { x: arrow.x + arrow.points[1]![0], y: arrow.y + arrow.points[1]![1] };
    const start = { x: arrow.x, y: arrow.y };
    expect(pointInShape(a, start, -1)).toBe(false);
    expect(pointInShape(b as BindableShape, end, -1)).toBe(false);
    // Still very close to the shapes: within a few gaps of the outline.
    expect(pointInShape(a, start, ARROW_GAP + 1)).toBe(true);
    expect(pointInShape(b as BindableShape, end, ARROW_GAP + 1)).toBe(true);
  });

  it('does not mutate its inputs', () => {
    const before = JSON.stringify([a, b]);
    buildArrowBetween(a, b, STYLE, makeEnv());
    expect(JSON.stringify([a, b])).toBe(before);
  });
});

describe('mergeIntoScene', () => {
  it('replaces by id in place and appends new elements', () => {
    const a = shape({ id: 'a' });
    const b = shape({ id: 'b' });
    const c = shape({ id: 'c' });
    const a2 = { ...a, version: 6 };
    const n = shape({ id: 'n' });
    const out = mergeIntoScene([a, b, c], [a2, n]);
    expect(out.map((e) => e.id)).toEqual(['a', 'b', 'c', 'n']);
    expect(out[0]).toBe(a2);
    expect(out[1]).toBe(b);
  });
});

describe('placement helpers', () => {
  it('centredAt centres a same-size shape on the drop point', () => {
    expect(centredAt({ x: 0, y: 0, width: 160, height: 80 }, { x: 500, y: 400 })).toEqual({ x: 420, y: 360 });
  });
});

describe('arrowStyleFromAppState', () => {
  it('reads the current Excalidraw arrow defaults', () => {
    expect(
      arrowStyleFromAppState({
        currentItemStrokeColor: '#00ff00',
        currentItemStrokeWidth: 1,
        currentItemStrokeStyle: 'dotted',
        currentItemRoughness: 2,
        currentItemOpacity: 50,
        currentItemStartArrowhead: 'dot',
        currentItemEndArrowhead: 'bar',
        currentItemArrowType: 'elbow',
      }),
    ).toEqual({
      strokeColor: '#00ff00',
      strokeWidth: 1,
      strokeStyle: 'dotted',
      roughness: 2,
      opacity: 50,
      startArrowhead: 'dot',
      endArrowhead: 'bar',
      arrowType: 'elbow',
    });
  });
});

describe('scene integrity (review regressions)', () => {
  const frame = {
    ...shape({ id: 'f1', x: -50, y: -50, width: 400, height: 300 }),
    type: 'frame',
    name: null,
  } as unknown as ExcalidrawElement;

  it('keeps the source frame only when the new shape lies fully inside it', () => {
    const src = shape({ id: 'src', x: 0, y: 0, frameId: 'f1' });
    const inside = buildNewShapeAndArrow(src, { x: 0, y: 120 }, STYLE, makeEnv(), [frame, src]);
    expect((inside.changed[1] as BindableShape).frameId).toBe('f1');
    expect(arrowOf(inside).frameId).toBe('f1');

    // Partly outside the frame: Excalidraw would clip it, so it must not be a frame child.
    const outside = buildNewShapeAndArrow(src, { x: 260, y: 0 }, STYLE, makeEnv(), [frame, src]);
    expect((outside.changed[1] as BindableShape).frameId).toBeNull();
    expect(arrowOf(outside).frameId).toBeNull();
  });

  it('drops a dangling frameId when the frame is missing or deleted', () => {
    const src = shape({ id: 'src', frameId: 'f1' });
    const gone = { ...frame, isDeleted: true } as ExcalidrawElement;
    for (const scene of [[src], [gone, src]]) {
      const r = buildNewShapeAndArrow(src, { x: 0, y: 120 }, STYLE, makeEnv(), scene);
      expect((r.changed[1] as BindableShape).frameId).toBeNull();
    }
  });

  it('a frame around the source does not make every slot look taken', () => {
    const src = shape({ id: 'src', x: 0, y: 0, frameId: 'f1' });
    const other = shape({ id: 'o', x: 260, y: 0 });
    // Without the frame exclusion all candidates overlap the frame and the occupied first slot comes back.
    expect(findFreeSlot(src, 'right', [frame, src, other])).not.toEqual({ x: 260, y: 0 });
  });

  it('keeps an existing bound label and other arrows on the source, and gives the clone no label', () => {
    const src = shape({
      id: 'src',
      boundElements: [
        { id: 'label', type: 'text' },
        { id: 'old', type: 'arrow' },
      ],
    });
    const r = buildNewShapeAndArrow(src, { x: 260, y: 0 }, STYLE, makeEnv());
    const [patched, fresh] = r.changed as BindableShape[];
    expect(patched!.boundElements).toEqual([
      { id: 'label', type: 'text' },
      { id: 'old', type: 'arrow' },
      { id: r.arrowId, type: 'arrow' },
    ]);
    expect(fresh!.boundElements).toEqual([{ id: r.arrowId, type: 'arrow' }]);
    expect(r.changed).toHaveLength(3);
    expect(new Set(r.changed.map((e) => e.id)).size).toBe(3);
  });

  it('bumps version, versionNonce and updated on every patched shape and starts new ones at version 1', () => {
    let seed = 100;
    const env: ConnectEnv = { id: makeEnv().id, seed: () => (seed += 1), now: () => 5000 };
    const a = shape({ id: 'a', version: 9, versionNonce: 3, updated: 1 });
    const b = shape({ id: 'b', x: 400, version: 4, versionNonce: 3, updated: 1 });
    const r = buildArrowBetween(a, b, STYLE, env);
    const [pa, pb, arrow] = r.changed;
    expect(pa).toMatchObject({ version: 10, updated: 5000 });
    expect(pb).toMatchObject({ version: 5, updated: 5000 });
    expect(pa!.versionNonce).not.toBe(3);
    expect(pb!.versionNonce).not.toBe(3);
    expect(arrow).toMatchObject({ version: 1, index: null, isDeleted: false });
  });

  it('aims at a rotated target outline and draws a rotated end straight even with an elbow default', () => {
    const a = shape({ id: 'a', x: 0, y: 0, width: 100, height: 100 });
    // A 200x20 bar rotated 90 degrees: in the scene it is 20 wide and 200 tall, centred at (450, 50).
    const bar = shape({ id: 'bar', x: 350, y: 40, width: 200, height: 20, angle: Math.PI / 2 });
    const r = buildArrowBetween(a, bar, { ...STYLE, arrowType: 'elbow' }, makeEnv());
    const arrow = arrowOf(r);
    const endX = arrow.x + arrow.points[1]![0];
    // Rotated outline edge is at x = 440; unrotated it would be 350.
    expect(endX).toBeCloseTo(440 - ARROW_GAP, 6);
    expect(arrow.elbowed).toBe(false);
  });
});

describe('mergeIntoScene integrity', () => {
  it('keeps deleted elements, keeps order, never duplicates, never resurrects', () => {
    const a = shape({ id: 'a' });
    const dead = shape({ id: 'dead', isDeleted: true });
    const b = shape({ id: 'b' });
    const b2 = { ...b, version: 6 };
    const n = shape({ id: 'n' });
    const out = mergeIntoScene([a, dead, b], [b2, n]);
    expect(out.map((e) => e.id)).toEqual(['a', 'dead', 'b', 'n']);
    expect(out[1]).toBe(dead);
    expect(out[1]!.isDeleted).toBe(true);
    expect(out[2]).toBe(b2);
  });

  it('does not mutate the scene array', () => {
    const scene = [shape({ id: 'a' })];
    const copy = [...scene];
    mergeIntoScene(scene, [shape({ id: 'n' })]);
    expect(scene).toEqual(copy);
    expect(scene).toHaveLength(1);
  });
});
