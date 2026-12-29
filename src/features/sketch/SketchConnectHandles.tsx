import { useCallback, useEffect, useRef, useState } from 'react';
import { CaptureUpdateAction } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { IcPlus } from '../../components/icons';
import {
  CONNECT_DIRECTIONS,
  HANDLE_OFFSETS_PX,
  arrowStyleFromAppState,
  buildArrowBetween,
  buildNewShapeAndArrow,
  canShowHandles,
  centredAt,
  defaultConnectEnv,
  findFreeSlot,
  handlePositions,
  hitTestBindable,
  mergeIntoScene,
  screenToScene,
  sceneToScreen,
  type BindableShape,
  type ConnectDirection,
  type ConnectResult,
  type Point,
  type Viewport,
} from '../../lib/sketch/sketchConnect';
import { t } from '../../lib/i18n';

const CONNECT_LABEL: Record<ConnectDirection, string> = {
  top: t('Connect to a new shape above'),
  right: t('Connect to a new shape on the right'),
  bottom: t('Connect to a new shape below'),
  left: t('Connect to a new shape on the left'),
};
const HANDLE_TITLE = t('Click to add a connected shape · drag to connect to another shape');
/** Pointer travel (px) before a press on a handle counts as a drag instead of a click. */
const DRAG_THRESHOLD_PX = 4;
/** Extra pixels around a shape that still count as "over" it while dragging. */
const HIT_TOLERANCE_PX = 6;

type Layout = {
  id: string;
  source: BindableShape;
  vp: Viewport;
  positions: Record<ConnectDirection, Point>;
};

type DragView = {
  dir: ConnectDirection;
  /** Pointer in container coordinates. */
  pointer: Point;
  /** Another shape under the pointer (a valid drop target), or null over empty canvas / the source. */
  target: BindableShape | null;
  /** Pointer is back over the source: releasing cancels. */
  overSource: boolean;
};

type DragRuntime = {
  dir: ConnectDirection;
  sourceId: string;
  startClient: Point;
  moved: boolean;
  lastClient: Point;
};

/** Why the handles must stay hidden right now (an interaction owns the pointer). */
function interactionBusy(app: AppState): boolean {
  return (
    app.activeTool.type !== 'selection' ||
    app.newElement !== null ||
    app.resizingElement !== null ||
    app.isResizing ||
    app.isRotating ||
    app.selectedElementsAreBeingDragged ||
    app.editingTextElement !== null ||
    app.multiElement !== null ||
    app.viewModeEnabled
  );
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function layoutKey(l: Layout | null): string {
  if (!l) return '';
  const p = l.positions;
  return [
    l.id,
    l.source.type,
    round1(l.vp.zoom * 1000),
    ...CONNECT_DIRECTIONS.flatMap((d) => [round1(p[d].x), round1(p[d].y)]),
  ].join('|');
}

/**
 * Four "+" buttons around the single selected shape: click one to add a connected shape, drag one
 * to connect to another shape (or to a new shape at the drop point).
 *
 * It sits inside `.sketch-canvas` above the Excalidraw canvas and below Excalidraw's own UI, and is
 * fed from the Excalidraw API only: nothing here re-renders SketchCanvas, and a recompute is
 * coalesced into one animation frame. Scene changes go through `api.updateScene` as one undo step.
 */
export function SketchConnectHandles({ api }: { api: ExcalidrawImperativeAPI | null }) {
  const [layout, setLayout] = useState<Layout | null>(null);
  const [drag, setDrag] = useState<DragView | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLElement | null>(null);
  const layoutRef = useRef<Layout | null>(null);
  const keyRef = useRef('');
  const rafRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const dragRef = useRef<DragRuntime | null>(null);
  const cacheRef = useRef<{ elements: readonly ExcalidrawElement[] | null; id: string; el: ExcalidrawElement | null }>({
    elements: null,
    id: '',
    el: null,
  });
  /** Set by a pointer click so the `click` event that follows does not act twice. */
  const pointerHandledRef = useRef(false);
  const escapeCleanupRef = useRef<(() => void) | null>(null);

  const selectedShape = useCallback(
    (app: AppState): BindableShape | null => {
      if (!api) return null;
      const ids = Object.keys(app.selectedElementIds);
      if (ids.length !== 1) return null;
      const id = ids[0]!;
      const elements = api.getSceneElements();
      const cache = cacheRef.current;
      let el: ExcalidrawElement | null;
      if (cache.elements === elements && cache.id === id) {
        el = cache.el;
      } else {
        el = elements.find((e) => e.id === id) ?? null;
        cacheRef.current = { elements, id, el };
      }
      return el && canShowHandles(el) ? el : null;
    },
    [api],
  );

  const compute = useCallback(() => {
    if (!api) return;
    const app = api.getAppState();
    let next: Layout | null = null;
    if (!interactionBusy(app)) {
      const shape = selectedShape(app);
      if (shape) {
        const vp: Viewport = { scrollX: app.scrollX, scrollY: app.scrollY, zoom: app.zoom.value };
        next = { id: shape.id, source: shape, vp, positions: handlePositions(shape, vp, HANDLE_OFFSETS_PX) };
      }
    }
    const key = layoutKey(next);
    if (key === keyRef.current) return;
    keyRef.current = key;
    layoutRef.current = next;
    setLayout(next);
  }, [api, selectedShape]);

  const schedule = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      compute();
    });
  }, [compute]);

  useEffect(() => {
    if (!api) return;
    const offChange = api.onChange(schedule);
    const offScroll = api.onScrollChange(schedule);
    schedule();
    return () => {
      offChange();
      offScroll();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [api, schedule]);

  useEffect(
    () => () => {
      if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
      escapeCleanupRef.current?.();
    },
    [],
  );

  const focusCanvas = () => {
    const host = hostRef.current;
    host?.querySelector<HTMLElement>('.excalidraw-container[tabindex], .excalidraw[tabindex]')?.focus();
  };

  const toContainer = (clientX: number, clientY: number): Point | null => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const currentViewport = (): Viewport | null => {
    if (!api) return null;
    const app = api.getAppState();
    return { scrollX: app.scrollX, scrollY: app.scrollY, zoom: app.zoom.value };
  };

  const applyResult = (result: ConnectResult) => {
    if (!api) return;
    const scene = api.getSceneElementsIncludingDeleted();
    api.updateScene({
      elements: mergeIntoScene(scene, result.changed),
      appState: { selectedElementIds: { [result.selectId]: true }, selectedGroupIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    focusCanvas();
  };

  /** The source shape as it is in the scene right now (it may have changed since the layout). */
  const liveSource = (id: string): BindableShape | null => {
    if (!api) return null;
    const el = api.getSceneElements().find((e) => e.id === id);
    return el && canShowHandles(el) ? el : null;
  };

  const addConnectedShape = (sourceId: string, dir: ConnectDirection) => {
    if (!api) return;
    const source = liveSource(sourceId);
    if (!source) return;
    const style = arrowStyleFromAppState(api.getAppState());
    const elements = api.getSceneElements();
    const at = findFreeSlot(source, dir, elements);
    applyResult(buildNewShapeAndArrow(source, at, style, defaultConnectEnv, elements));
  };

  const finishDrag = (run: DragRuntime) => {
    if (!api) return;
    const source = liveSource(run.sourceId);
    const vp = currentViewport();
    const container = toContainer(run.lastClient.x, run.lastClient.y);
    if (!source || !vp || !container) return;
    const scenePoint = screenToScene(container, vp);
    const elements = api.getSceneElements();
    const hit = hitTestBindable(scenePoint, elements, HIT_TOLERANCE_PX / vp.zoom);
    if (hit && hit.id === source.id) return; // released back on the source: cancel
    const style = arrowStyleFromAppState(api.getAppState());
    if (hit) {
      applyResult(buildArrowBetween(source, hit, style));
    } else {
      applyResult(buildNewShapeAndArrow(source, centredAt(source, scenePoint), style, defaultConnectEnv, elements));
    }
  };

  const endDragView = useCallback(() => {
    if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
    dragRafRef.current = null;
    escapeCleanupRef.current?.();
    escapeCleanupRef.current = null;
    dragRef.current = null;
    setDrag(null);
  }, []);

  // The handles can disappear mid-drag (a shortcut deletes or deselects the source, undo, the
  // source moves out of reach): the buttons unmount and no pointerup will ever arrive, so the
  // drag must end here or its Escape listener and preview would outlive it.
  useEffect(() => {
    const run = dragRef.current;
    if (run && (!layout || layout.id !== run.sourceId)) endDragView();
  }, [layout, endDragView]);

  const scheduleDragView = () => {
    if (dragRafRef.current !== null) return;
    dragRafRef.current = requestAnimationFrame(() => {
      dragRafRef.current = null;
      const run = dragRef.current;
      if (!run || !run.moved || !api) return;
      const vp = currentViewport();
      const container = toContainer(run.lastClient.x, run.lastClient.y);
      if (!vp || !container) return;
      const hit = hitTestBindable(screenToScene(container, vp), api.getSceneElements(), HIT_TOLERANCE_PX / vp.zoom);
      const overSource = !!hit && hit.id === run.sourceId;
      setDrag({ dir: run.dir, pointer: container, target: hit && !overSource ? hit : null, overSource });
    });
  };

  const markPointerHandled = () => {
    pointerHandledRef.current = true;
    // The click that belongs to this press is dispatched right after pointerup; drop the flag
    // afterwards so a later keyboard activation is never swallowed.
    window.setTimeout(() => {
      pointerHandledRef.current = false;
    }, 0);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>, dir: ConnectDirection) => {
    if (event.button !== 0 || !layoutRef.current) return;
    // Keep Excalidraw from seeing this press, and keep focus on the canvas.
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerHandledRef.current = false;
    // A second press (another pointer) must not stack a second Escape listener.
    escapeCleanupRef.current?.();
    escapeCleanupRef.current = null;
    const start = { x: event.clientX, y: event.clientY };
    dragRef.current = { dir, sourceId: layoutRef.current.id, startClient: start, moved: false, lastClient: start };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Capture phase: Excalidraw (deselect) and the immersive-mode exit must not also act on this Escape.
      e.preventDefault();
      e.stopPropagation();
      endDragView();
    };
    window.addEventListener('keydown', onKeyDown, true);
    escapeCleanupRef.current = () => window.removeEventListener('keydown', onKeyDown, true);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const run = dragRef.current;
    if (!run) return;
    run.lastClient = { x: event.clientX, y: event.clientY };
    if (!run.moved) {
      const dist = Math.hypot(event.clientX - run.startClient.x, event.clientY - run.startClient.y);
      if (dist < DRAG_THRESHOLD_PX) return;
      run.moved = true;
    }
    scheduleDragView();
  };

  const onPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    const run = dragRef.current;
    if (!run) {
      // Escape ended the drag already; the click that follows this release must not create anything.
      markPointerHandled();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    run.lastClient = { x: event.clientX, y: event.clientY };
    const { moved, sourceId, dir } = run;
    endDragView();
    markPointerHandled();
    if (moved) finishDrag(run);
    else addConnectedShape(sourceId, dir);
  };

  /** Pointer cancelled or capture lost without a release (window blur, OS gesture): cancel, never act. */
  const onPointerCancel = () => {
    if (dragRef.current) endDragView();
  };

  const onClick = (dir: ConnectDirection) => {
    // A pointer press already acted in pointerup; a click without one is a keyboard or
    // assistive-technology activation.
    if (pointerHandledRef.current) {
      pointerHandledRef.current = false;
      return;
    }
    const id = layoutRef.current?.id;
    if (id) addConnectedShape(id, dir);
  };

  if (!layout) return null;

  return (
    <div
      ref={(el) => {
        rootRef.current = el;
        if (el?.parentElement) hostRef.current = el.parentElement;
      }}
      className="sketch-connect"
      role="group"
      aria-label={t('Connect shapes')}
    >
      {drag ? (
        <svg className="sketch-connect__overlay" aria-hidden focusable="false">
          <line
            className="sketch-connect__line"
            x1={layout.positions[drag.dir].x}
            y1={layout.positions[drag.dir].y}
            x2={drag.pointer.x}
            y2={drag.pointer.y}
          />
          {drag.target ? <ShapeOutline shape={drag.target} vp={layout.vp} className="sketch-connect__target" /> : null}
          {!drag.target && !drag.overSource ? (
            <GhostShape source={layout.source} vp={layout.vp} centre={drag.pointer} />
          ) : null}
        </svg>
      ) : null}
      {CONNECT_DIRECTIONS.map((dir) => (
        <button
          key={dir}
          type="button"
          tabIndex={-1}
          className={`sketch-connect__handle sketch-connect__handle--${dir}${drag?.dir === dir ? ' is-dragging' : ''}`}
          style={{ left: layout.positions[dir].x, top: layout.positions[dir].y }}
          aria-label={CONNECT_LABEL[dir]}
          title={HANDLE_TITLE}
          onPointerDown={(e) => onPointerDown(e, dir)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel}
          onClick={() => onClick(dir)}
        >
          <IcPlus size={12} />
        </button>
      ))}
    </div>
  );
}

function outlineProps(shape: BindableShape, vp: Viewport): { x: number; y: number; w: number; h: number } {
  const p = sceneToScreen(shape, vp);
  return { x: p.x, y: p.y, w: shape.width * vp.zoom, h: shape.height * vp.zoom };
}

function ShapeOutline({
  shape,
  vp,
  className,
}: {
  shape: BindableShape;
  vp: Viewport;
  className: string;
}) {
  const { x, y, w, h } = outlineProps(shape, vp);
  const pad = 4;
  if (shape.type === 'ellipse') {
    return <ellipse className={className} cx={x + w / 2} cy={y + h / 2} rx={w / 2 + pad} ry={h / 2 + pad} />;
  }
  if (shape.type === 'diamond') {
    const pts = [
      [x + w / 2, y - pad],
      [x + w + pad, y + h / 2],
      [x + w / 2, y + h + pad],
      [x - pad, y + h / 2],
    ]
      .map((pt) => pt.join(','))
      .join(' ');
    return <polygon className={className} points={pts} />;
  }
  return <rect className={className} x={x - pad} y={y - pad} width={w + pad * 2} height={h + pad * 2} rx={6} />;
}

/** Dashed preview of the shape that will be created if the pointer is released on empty canvas. */
function GhostShape({ source, vp, centre }: { source: BindableShape; vp: Viewport; centre: Point }) {
  const w = source.width * vp.zoom;
  const h = source.height * vp.zoom;
  const ghost: BindableShape = {
    ...source,
    x: (centre.x - w / 2) / vp.zoom - vp.scrollX,
    y: (centre.y - h / 2) / vp.zoom - vp.scrollY,
  };
  return <ShapeOutline shape={ghost} vp={vp} className="sketch-connect__ghost" />;
}
