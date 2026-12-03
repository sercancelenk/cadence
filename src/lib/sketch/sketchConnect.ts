/**
 * Pure geometry and element building for the Sketch "connector handles": the small "+" buttons shown
 * around a selected shape that add a connected shape (click) or connect two shapes (drag).
 *
 * No React and no DOM here. Elements are plain Excalidraw element objects built to match what
 * Excalidraw's own Cmd/Ctrl+Arrow produces, so the scene stays plain Excalidraw JSON.
 */
import type {
  Arrowhead,
  ExcalidrawArrowElement,
  ExcalidrawDiamondElement,
  ExcalidrawElbowArrowElement,
  ExcalidrawElement,
  ExcalidrawEllipseElement,
  ExcalidrawRectangleElement,
  StrokeStyle,
} from '@excalidraw/excalidraw/element/types';
import type { AppState } from '@excalidraw/excalidraw/types';

export type ConnectDirection = 'top' | 'right' | 'bottom' | 'left';
export const CONNECT_DIRECTIONS: readonly ConnectDirection[] = ['top', 'right', 'bottom', 'left'];

export type BindableShape = ExcalidrawRectangleElement | ExcalidrawDiamondElement | ExcalidrawEllipseElement;

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

/** Scene to container mapping. The offsets default to 0 (container-relative coordinates). */
export type Viewport = {
  scrollX: number;
  scrollY: number;
  zoom: number;
  offsetLeft?: number;
  offsetTop?: number;
};

/** Edge-to-edge distance between the source and a newly created shape (matches Cmd/Ctrl+Arrow). */
export const SLOT_GAP = 100;
/**
 * Distance between a shape outline and the arrow tip bound to it. Straight arrows use 5, the value
 * Excalidraw settles on when it re-binds one (verified: undo/move re-routes to 5); elbow arrows use
 * 6, which is what Cmd/Ctrl+Arrow produces.
 */
export const ARROW_GAP = 5;
export const ELBOW_ARROW_GAP = 6;
/** Extra clearance kept between a new shape and any existing element. */
const OVERLAP_MARGIN = 20;
const MAX_PERPENDICULAR_STEPS = 4;
const MAX_ALONG_STEPS = 3;

export type ConnectEnv = {
  id: () => string;
  seed: () => number;
  now: () => number;
};

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';

export const defaultConnectEnv: ConnectEnv = {
  id: () => {
    let out = '';
    for (let i = 0; i < 21; i += 1) out += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
    return out;
  },
  seed: () => Math.floor(Math.random() * 2 ** 31),
  now: () => Date.now(),
};

export type ArrowStyle = {
  strokeColor: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  roughness: number;
  opacity: number;
  startArrowhead: Arrowhead | null;
  endArrowhead: Arrowhead | null;
  arrowType: 'sharp' | 'round' | 'elbow';
};

/** The user's current Excalidraw arrow defaults. */
export function arrowStyleFromAppState(
  appState: Pick<
    AppState,
    | 'currentItemStrokeColor'
    | 'currentItemStrokeWidth'
    | 'currentItemStrokeStyle'
    | 'currentItemRoughness'
    | 'currentItemOpacity'
    | 'currentItemStartArrowhead'
    | 'currentItemEndArrowhead'
    | 'currentItemArrowType'
  >,
): ArrowStyle {
  return {
    strokeColor: appState.currentItemStrokeColor,
    strokeWidth: appState.currentItemStrokeWidth,
    strokeStyle: appState.currentItemStrokeStyle,
    roughness: appState.currentItemRoughness,
    opacity: appState.currentItemOpacity,
    startArrowhead: appState.currentItemStartArrowhead,
    endArrowhead: appState.currentItemEndArrowhead,
    arrowType: appState.currentItemArrowType,
  };
}

// ── Viewport transform ────────────────────────────────────────────────────

export function sceneToScreen(p: Point, vp: Viewport): Point {
  return {
    x: (p.x + vp.scrollX) * vp.zoom + (vp.offsetLeft ?? 0),
    y: (p.y + vp.scrollY) * vp.zoom + (vp.offsetTop ?? 0),
  };
}

export function screenToScene(p: Point, vp: Viewport): Point {
  return {
    x: (p.x - (vp.offsetLeft ?? 0)) / vp.zoom - vp.scrollX,
    y: (p.y - (vp.offsetTop ?? 0)) / vp.zoom - vp.scrollY,
  };
}

// ── Which shapes get handles ──────────────────────────────────────────────

/** Rectangle, diamond and ellipse only: text, images and frames do not take a same-type clone cleanly. */
export function isBindableShape(el: ExcalidrawElement): el is BindableShape {
  return !el.isDeleted && (el.type === 'rectangle' || el.type === 'diamond' || el.type === 'ellipse');
}

/**
 * Handles are shown for unrotated, unlocked shapes only: a rotated shape has no single "right" edge
 * to attach a "+" to, so handles are hidden when `angle !== 0` (Cmd/Ctrl+Arrow stays available).
 */
export function canShowHandles(el: ExcalidrawElement): el is BindableShape {
  return isBindableShape(el) && el.angle === 0 && !el.locked;
}

const DIRECTION_VECTOR: Record<ConnectDirection, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

export function directionVector(dir: ConnectDirection): Point {
  return DIRECTION_VECTOR[dir];
}

/** Scene point at the middle of the given edge. */
export function edgeMidpoint(el: Rect, dir: ConnectDirection): Point {
  switch (dir) {
    case 'top':
      return { x: el.x + el.width / 2, y: el.y };
    case 'bottom':
      return { x: el.x + el.width / 2, y: el.y + el.height };
    case 'left':
      return { x: el.x, y: el.y + el.height / 2 };
    case 'right':
      return { x: el.x + el.width, y: el.y + el.height / 2 };
  }
}

/**
 * Screen-pixel distance from an edge to its handle centre. The top handle sits further out so it
 * clears Excalidraw's rotation handle (about 16-26 px above the edge); the others clear the
 * selection border and corner/edge resize handles (within about 14 px of the edge).
 */
export const HANDLE_OFFSETS_PX: Record<ConnectDirection, number> = { top: 46, right: 26, bottom: 26, left: 26 };

/**
 * Handle centres in container coordinates. `offsetPx` is a screen-pixel distance outside the edge
 * (constant on screen, so handles keep their size and clearance at every zoom level).
 */
export function handlePositions(
  el: Rect,
  vp: Viewport,
  offsetPx: number | Record<ConnectDirection, number>,
): Record<ConnectDirection, Point> {
  const out = {} as Record<ConnectDirection, Point>;
  for (const dir of CONNECT_DIRECTIONS) {
    const edge = sceneToScreen(edgeMidpoint(el, dir), vp);
    const v = DIRECTION_VECTOR[dir];
    const off = typeof offsetPx === 'number' ? offsetPx : offsetPx[dir];
    out[dir] = { x: edge.x + v.x * off, y: edge.y + v.y * off };
  }
  return out;
}

// ── Placement ─────────────────────────────────────────────────────────────

/**
 * Elements a new shape must not land on: everything except lines, arrows, free drawing, bound text
 * and frames (a frame is a container: blocking on it would make every slot inside a frame "taken").
 */
function blocksPlacement(el: ExcalidrawElement): boolean {
  if (el.isDeleted) return false;
  if (
    el.type === 'arrow' ||
    el.type === 'line' ||
    el.type === 'freedraw' ||
    el.type === 'selection' ||
    el.type === 'frame' ||
    el.type === 'magicframe'
  ) {
    return false;
  }
  if (el.type === 'text' && el.containerId) return false;
  return true;
}

function rectsOverlap(a: Rect, b: Rect, margin: number): boolean {
  return (
    a.x < b.x + b.width + margin &&
    a.x + a.width + margin > b.x &&
    a.y < b.y + b.height + margin &&
    a.y + a.height + margin > b.y
  );
}

/**
 * Top-left of the shape added in `dir` of `source`: the Cmd/Ctrl+Arrow slot (same size, `SLOT_GAP`
 * away) unless something is there, then the next free slot: sideways (alternating sides) first,
 * then one row further out. Falls back to the first slot when everything is taken.
 */
export function findFreeSlot(
  source: Rect,
  dir: ConnectDirection,
  elements: readonly ExcalidrawElement[],
  gap: number = SLOT_GAP,
): Point {
  const v = DIRECTION_VECTOR[dir];
  const horizontal = v.x !== 0;
  const alongSize = horizontal ? source.width : source.height;
  const perpSize = horizontal ? source.height : source.width;
  const blockers = elements.filter(blocksPlacement);

  const perpStep = perpSize + OVERLAP_MARGIN * 2;
  const alongStep = alongSize + OVERLAP_MARGIN * 2;
  // `out` is the distance beyond the source's edge to the new shape's near edge, `perp` the sideways shift.
  const candidateAt = (out: number, perp: number): Rect => {
    const x = horizontal
      ? v.x > 0
        ? source.x + source.width + out
        : source.x - source.width - out
      : source.x + perp;
    const y = horizontal
      ? source.y + perp
      : v.y > 0
        ? source.y + source.height + out
        : source.y - source.height - out;
    return { x, y, width: source.width, height: source.height };
  };

  for (let row = 0; row < MAX_ALONG_STEPS; row += 1) {
    for (let i = 0; i <= MAX_PERPENDICULAR_STEPS * 2; i += 1) {
      // 0, +1, -1, +2, -2, ... times the sideways step.
      const k = i === 0 ? 0 : i % 2 === 1 ? (i + 1) / 2 : -(i / 2);
      const cand = candidateAt(gap + row * alongStep, k * perpStep);
      if (!blockers.some((b) => rectsOverlap(cand, b, OVERLAP_MARGIN))) {
        return { x: cand.x, y: cand.y };
      }
    }
  }
  const first = candidateAt(gap, 0);
  return { x: first.x, y: first.y };
}

/** Top-left of a shape of the source's size centred on a scene point. */
export function centredAt(source: Rect, centre: Point): Point {
  return { x: centre.x - source.width / 2, y: centre.y - source.height / 2 };
}

// ── Hit testing ───────────────────────────────────────────────────────────

/** True when a scene point is inside the shape's outline, `tolerance` (scene units) generous. */
export function pointInShape(el: BindableShape, p: Point, tolerance: number): boolean {
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  let dx = p.x - cx;
  let dy = p.y - cy;
  if (el.angle !== 0) {
    const cos = Math.cos(-el.angle);
    const sin = Math.sin(-el.angle);
    [dx, dy] = [dx * cos - dy * sin, dx * sin + dy * cos];
  }
  const hw = el.width / 2 + tolerance;
  const hh = el.height / 2 + tolerance;
  if (hw <= 0 || hh <= 0) return false;
  const nx = dx / hw;
  const ny = dy / hh;
  switch (el.type) {
    case 'rectangle':
      return Math.abs(nx) <= 1 && Math.abs(ny) <= 1;
    case 'ellipse':
      return nx * nx + ny * ny <= 1;
    case 'diamond':
      return Math.abs(nx) + Math.abs(ny) <= 1;
  }
}

/** Topmost bindable shape under a scene point (later elements draw above earlier ones). */
export function hitTestBindable(
  p: Point,
  elements: readonly ExcalidrawElement[],
  tolerance: number,
): BindableShape | null {
  for (let i = elements.length - 1; i >= 0; i -= 1) {
    const el = elements[i]!;
    if (isBindableShape(el) && pointInShape(el, p, tolerance)) return el;
  }
  return null;
}

// ── Element building ──────────────────────────────────────────────────────

export type ConnectResult = {
  /** Elements to put in the scene, replacing same-id ones: patched shapes first, then new ones. */
  changed: ExcalidrawElement[];
  /** The id of the shape the user should end up with selected. */
  selectId: string;
  arrowId: string;
};

/** Where a ray from the shape's centre towards `dir` leaves the (possibly rotated) outline (scene point). */
function outlinePoint(el: BindableShape, dirX: number, dirY: number): Point {
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  const hw = el.width / 2;
  const hh = el.height / 2;
  // Measure the ray in the shape's own (unrotated) frame; rotation keeps its length, so the scale
  // factor found there applies to the scene-space direction unchanged.
  let lx = dirX;
  let ly = dirY;
  if (el.angle !== 0) {
    const cos = Math.cos(-el.angle);
    const sin = Math.sin(-el.angle);
    lx = dirX * cos - dirY * sin;
    ly = dirX * sin + dirY * cos;
  }
  const ax = Math.abs(lx) / hw;
  const ay = Math.abs(ly) / hh;
  let norm: number;
  if (el.type === 'rectangle') norm = Math.max(ax, ay);
  else if (el.type === 'ellipse') norm = Math.hypot(ax, ay);
  else norm = ax + ay;
  if (norm === 0) return { x: cx, y: cy };
  const t = 1 / norm;
  return { x: cx + dirX * t, y: cy + dirY * t };
}

const ALIGN_EPSILON = 0.5;

function withBoundArrow<T extends ExcalidrawElement>(el: T, arrowId: string, env: ConnectEnv): T {
  return {
    ...el,
    boundElements: [...(el.boundElements ?? []), { id: arrowId, type: 'arrow' as const }],
    version: el.version + 1,
    versionNonce: env.seed(),
    updated: env.now(),
  };
}

/** Build the bound arrow between two shapes (start on `from`, end on `to`). Does not touch the shapes. */
function buildArrow(
  from: BindableShape,
  to: BindableShape,
  style: ArrowStyle,
  env: ConnectEnv,
  arrowId: string,
): ExcalidrawArrowElement | ExcalidrawElbowArrowElement {
  const fc = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const tc = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  let dx = tc.x - fc.x;
  let dy = tc.y - fc.y;
  if (dx === 0 && dy === 0) dx = 1;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const aligned = Math.abs(dx) < ALIGN_EPSILON || Math.abs(dy) < ALIGN_EPSILON;
  // Elbow fixed points are stored in the unrotated frame; a rotated end is drawn straight instead.
  const elbowed = style.arrowType === 'elbow' && aligned && from.angle === 0 && to.angle === 0;
  const gap = elbowed ? ELBOW_ARROW_GAP : ARROW_GAP;
  const a = outlinePoint(from, dx, dy);
  const b = outlinePoint(to, -dx, -dy);
  const start = { x: a.x + ux * gap, y: a.y + uy * gap };
  const end = { x: b.x - ux * gap, y: b.y - uy * gap };
  const w = end.x - start.x;
  const h = end.y - start.y;
  // A non-aligned pair cannot be routed as an elbow without Excalidraw's router: draw it straight.
  const roundness = style.arrowType === 'round' ? { type: 2 as const } : null;

  const base = {
    id: arrowId,
    x: start.x,
    y: start.y,
    width: Math.abs(w),
    height: Math.abs(h),
    angle: 0 as ExcalidrawArrowElement['angle'],
    strokeColor: style.strokeColor,
    backgroundColor: 'transparent',
    fillStyle: 'solid' as const,
    strokeWidth: style.strokeWidth,
    strokeStyle: style.strokeStyle,
    roughness: style.roughness,
    opacity: style.opacity,
    groupIds: [] as string[],
    frameId: from.frameId !== null && from.frameId === to.frameId ? from.frameId : null,
    index: null,
    roundness: elbowed ? null : roundness,
    seed: env.seed(),
    version: 1,
    versionNonce: env.seed(),
    isDeleted: false,
    boundElements: null,
    updated: env.now(),
    link: null,
    locked: false,
    type: 'arrow' as const,
    points: [
      [0, 0],
      [w, h],
    ] as unknown as ExcalidrawArrowElement['points'],
    lastCommittedPoint: null,
    startArrowhead: style.startArrowhead,
    endArrowhead: style.endArrowhead,
  };

  if (elbowed) {
    const fixed = (el: BindableShape, p: Point): [number, number] => {
      const fx = (p.x - el.x) / el.width;
      const fy = (p.y - el.y) / el.height;
      // Excalidraw nudges an exact 0.5 so the binding never sits on a corner-case boundary.
      return [fx === 0.5 ? 0.5001 : fx, fy === 0.5 ? 0.5001 : fy];
    };
    const arrow: ExcalidrawElbowArrowElement = {
      ...base,
      elbowed: true,
      fixedSegments: null,
      startIsSpecial: null,
      endIsSpecial: null,
      startBinding: { elementId: from.id, focus: 0, gap: 0, fixedPoint: fixed(from, start) },
      endBinding: { elementId: to.id, focus: 0, gap: 0, fixedPoint: fixed(to, end) },
    } as ExcalidrawElbowArrowElement;
    return arrow;
  }
  const arrow: ExcalidrawArrowElement = {
    ...base,
    elbowed: false,
    startBinding: { elementId: from.id, focus: 0, gap: ARROW_GAP },
    endBinding: { elementId: to.id, focus: 0, gap: ARROW_GAP },
  };
  return arrow;
}

/**
 * The frame a new shape at `rect` belongs to: the source's frame only when the new shape lies fully
 * inside it. Excalidraw clips frame children to the frame, so keeping `frameId` for a shape placed
 * outside would make it partly or fully invisible.
 */
export function frameIdForNewShape(
  source: BindableShape,
  rect: Rect,
  elements: readonly ExcalidrawElement[],
): string | null {
  if (!source.frameId) return null;
  const frame = elements.find(
    (e) => e.id === source.frameId && !e.isDeleted && (e.type === 'frame' || e.type === 'magicframe'),
  );
  if (!frame) return null;
  const inside =
    rect.x >= frame.x &&
    rect.y >= frame.y &&
    rect.x + rect.width <= frame.x + frame.width &&
    rect.y + rect.height <= frame.y + frame.height;
  return inside ? frame.id : null;
}

/**
 * A copy of `source` (same type, size, style) at a new top-left, with no bindings, group, label or
 * link of its own. `frameId` defaults to none; pass `frameIdForNewShape(...)` to keep frame membership.
 */
export function cloneShapeAt(
  source: BindableShape,
  at: Point,
  env: ConnectEnv = defaultConnectEnv,
  frameId: string | null = null,
): BindableShape {
  return {
    ...source,
    id: env.id(),
    x: at.x,
    y: at.y,
    frameId,
    groupIds: [],
    index: null,
    seed: env.seed(),
    version: 1,
    versionNonce: env.seed(),
    isDeleted: false,
    boundElements: null,
    updated: env.now(),
    link: null,
    locked: false,
  };
}

/**
 * "+" click or drop on empty canvas: a new shape at `at`, joined to `source` by a bound arrow.
 * `elements` (the current scene) is used to decide whether the new shape stays in the source's frame.
 */
export function buildNewShapeAndArrow(
  source: BindableShape,
  at: Point,
  style: ArrowStyle,
  env: ConnectEnv = defaultConnectEnv,
  elements: readonly ExcalidrawElement[] = [],
): ConnectResult {
  const frameId = frameIdForNewShape(
    source,
    { x: at.x, y: at.y, width: source.width, height: source.height },
    elements,
  );
  const fresh = cloneShapeAt(source, at, env, frameId);
  const arrowId = env.id();
  const arrow = buildArrow(source, fresh, style, env, arrowId);
  const shape = withBoundArrow(fresh, arrowId, env);
  return {
    changed: [withBoundArrow(source, arrowId, env), shape, arrow],
    selectId: shape.id,
    arrowId,
  };
}

/** Drop on another shape: one arrow bound to both. The target stays the selection. */
export function buildArrowBetween(
  source: BindableShape,
  target: BindableShape,
  style: ArrowStyle,
  env: ConnectEnv = defaultConnectEnv,
): ConnectResult {
  const arrowId = env.id();
  const arrow = buildArrow(source, target, style, env, arrowId);
  return {
    changed: [withBoundArrow(source, arrowId, env), withBoundArrow(target, arrowId, env), arrow],
    selectId: target.id,
    arrowId,
  };
}

/**
 * Merge a build result into the scene: replace same-id elements in place (z-order kept), append
 * new ones at the end. Pure; returns a new array.
 */
export function mergeIntoScene(
  scene: readonly ExcalidrawElement[],
  changed: readonly ExcalidrawElement[],
): ExcalidrawElement[] {
  const byId = new Map(changed.map((el) => [el.id, el]));
  const used = new Set<string>();
  const out = scene.map((el) => {
    const next = byId.get(el.id);
    if (!next) return el;
    used.add(el.id);
    return next;
  });
  for (const el of changed) if (!used.has(el.id)) out.push(el);
  return out;
}
