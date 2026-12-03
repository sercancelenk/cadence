import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

vi.mock('@excalidraw/excalidraw', () => ({ CaptureUpdateAction: { IMMEDIATELY: 'IMMEDIATELY' } }));

import { SketchConnectHandles } from './SketchConnectHandles';

function rect(over: Record<string, unknown> = {}): ExcalidrawElement {
  return {
    id: 'r1',
    type: 'rectangle',
    x: 100,
    y: 100,
    width: 160,
    height: 80,
    angle: 0,
    strokeColor: '#000',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: 'a0',
    roundness: null,
    seed: 1,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    ...over,
  } as unknown as ExcalidrawElement;
}

type Harness = {
  api: ExcalidrawImperativeAPI;
  updateScene: ReturnType<typeof vi.fn>;
  emit: () => void;
};

function makeApi(elements: ExcalidrawElement[], appOver: Record<string, unknown> = {}): Harness {
  const listeners = new Set<() => void>();
  const appState = {
    selectedElementIds: { r1: true },
    activeTool: { type: 'selection' },
    newElement: null,
    resizingElement: null,
    isResizing: false,
    isRotating: false,
    selectedElementsAreBeingDragged: false,
    editingTextElement: null,
    multiElement: null,
    viewModeEnabled: false,
    scrollX: 0,
    scrollY: 0,
    zoom: { value: 1 },
    currentItemStrokeColor: '#1e1e1e',
    currentItemStrokeWidth: 2,
    currentItemStrokeStyle: 'solid',
    currentItemRoughness: 1,
    currentItemOpacity: 100,
    currentItemStartArrowhead: null,
    currentItemEndArrowhead: 'arrow',
    currentItemArrowType: 'round',
    ...appOver,
  };
  const updateScene = vi.fn();
  const api = {
    getAppState: () => appState,
    getSceneElements: () => elements,
    getSceneElementsIncludingDeleted: () => elements,
    updateScene,
    onChange: (cb: () => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onScrollChange: (cb: () => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  } as unknown as ExcalidrawImperativeAPI;
  return { api, updateScene, emit: () => listeners.forEach((l) => l()) };
}

async function flushFrame() {
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}

describe('SketchConnectHandles', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows four named handles for a single selected rectangle', async () => {
    const h = makeApi([rect()]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    for (const name of ['above', 'on the right', 'below', 'on the left']) {
      const btn = screen.getByRole('button', { name: `Connect to a new shape ${name}` });
      expect(btn.getAttribute('title')).toBe('Click to add a connected shape · drag to connect to another shape');
      expect(btn.getAttribute('tabindex')).toBe('-1');
    }
  });

  it('renders nothing when hidden (no overlay element to intercept events)', async () => {
    const cases: Array<[string, ExcalidrawElement[], Record<string, unknown>]> = [
      ['no selection', [rect()], { selectedElementIds: {} }],
      ['multi selection', [rect(), rect({ id: 'r2' })], { selectedElementIds: { r1: true, r2: true } }],
      ['rotated shape', [rect({ angle: 0.4 })], {}],
      ['other tool', [rect()], { activeTool: { type: 'rectangle' } }],
      ['dragging', [rect()], { selectedElementsAreBeingDragged: true }],
      ['resizing', [rect()], { isResizing: true }],
      ['rotating', [rect()], { isRotating: true }],
      ['editing text', [rect()], { editingTextElement: {} }],
      ['text element', [{ ...rect(), type: 'text' } as ExcalidrawElement], {}],
    ];
    for (const [label, elements, app] of cases) {
      const h = makeApi(elements, app);
      const { container, unmount } = render(<SketchConnectHandles api={h.api} />);
      await flushFrame();
      expect(container.querySelector('.sketch-connect'), label).toBeNull();
      unmount();
    }
  });

  it('keyboard or assistive activation adds one connected shape as a single scene update', async () => {
    const h = makeApi([rect()]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    fireEvent.click(screen.getByRole('button', { name: 'Connect to a new shape on the right' }));
    expect(h.updateScene).toHaveBeenCalledTimes(1);
    const arg = h.updateScene.mock.calls[0]![0] as {
      elements: ExcalidrawElement[];
      captureUpdate: string;
      appState: { selectedElementIds: Record<string, true> };
    };
    expect(arg.captureUpdate).toBe('IMMEDIATELY');
    expect(arg.elements.map((e) => e.type)).toEqual(['rectangle', 'rectangle', 'arrow']);
    const [source, fresh, arrow] = arg.elements as [ExcalidrawElement, ExcalidrawElement, ExcalidrawElement & { startBinding: { elementId: string }; endBinding: { elementId: string } }];
    expect(source.id).toBe('r1');
    expect(fresh.x).toBe(360);
    expect(arrow.startBinding.elementId).toBe('r1');
    expect(arrow.endBinding.elementId).toBe(fresh.id);
    expect(arg.appState.selectedElementIds).toEqual({ [fresh.id]: true });
  });

  it('a pointer click acts once even though a click event follows', async () => {
    const h = makeApi([rect()]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    const btn = screen.getByRole('button', { name: 'Connect to a new shape below' });
    btn.setPointerCapture = vi.fn();
    fireEvent.pointerDown(btn, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(btn, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.click(btn);
    expect(h.updateScene).toHaveBeenCalledTimes(1);
  });

  it('Escape during a drag cancels without touching the scene', async () => {
    const h = makeApi([rect()]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    const btn = screen.getByRole('button', { name: 'Connect to a new shape on the right' });
    btn.setPointerCapture = vi.fn();
    fireEvent.pointerDown(btn, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(btn, { clientX: 80, clientY: 40, pointerId: 1 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(btn, { button: 0, clientX: 80, clientY: 40, pointerId: 1 });
    fireEvent.click(btn);
    expect(h.updateScene).not.toHaveBeenCalled();
  });

  it('re-computes on change events without calling updateScene', async () => {
    const h = makeApi([rect()]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    h.emit();
    await flushFrame();
    expect(h.updateScene).not.toHaveBeenCalled();
  });

  type SceneArg = {
    elements: Array<ExcalidrawElement & { startBinding?: { elementId: string }; endBinding?: { elementId: string } }>;
    appState: { selectedElementIds: Record<string, true> };
  };

  function dragFrom(btn: HTMLElement, to: { x: number; y: number }) {
    btn.setPointerCapture = vi.fn();
    fireEvent.pointerDown(btn, { button: 0, clientX: 400, clientY: 140, pointerId: 1 });
    fireEvent.pointerMove(btn, { clientX: to.x, clientY: to.y, pointerId: 1 });
    fireEvent.pointerUp(btn, { button: 0, clientX: to.x, clientY: to.y, pointerId: 1 });
    fireEvent.click(btn);
  }

  it('drag onto another shape binds one arrow between the two in a single update', async () => {
    const target = rect({ id: 't', x: 600, y: 400, boundElements: [{ id: 'lbl', type: 'text' }] });
    const h = makeApi([rect(), target]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    dragFrom(screen.getByRole('button', { name: 'Connect to a new shape on the right' }), { x: 680, y: 440 });
    expect(h.updateScene).toHaveBeenCalledTimes(1);
    const arg = h.updateScene.mock.calls[0]![0] as SceneArg;
    expect(arg.elements.map((e) => e.id).slice(0, 2)).toEqual(['r1', 't']);
    expect(arg.elements).toHaveLength(3);
    const arrow = arg.elements[2]!;
    expect(arrow.startBinding?.elementId).toBe('r1');
    expect(arrow.endBinding?.elementId).toBe('t');
    expect(arg.elements[1]!.boundElements).toEqual([
      { id: 'lbl', type: 'text' },
      { id: arrow.id, type: 'arrow' },
    ]);
    expect(arg.appState.selectedElementIds).toEqual({ t: true });
  });

  it('drag released back on the source cancels without touching the scene', async () => {
    const h = makeApi([rect()]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    dragFrom(screen.getByRole('button', { name: 'Connect to a new shape on the right' }), { x: 150, y: 150 });
    expect(h.updateScene).not.toHaveBeenCalled();
  });

  it('drag released on empty canvas creates a same-size shape centred on the drop point', async () => {
    const h = makeApi([rect()]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    dragFrom(screen.getByRole('button', { name: 'Connect to a new shape below' }), { x: 900, y: 700 });
    expect(h.updateScene).toHaveBeenCalledTimes(1);
    const arg = h.updateScene.mock.calls[0]![0] as SceneArg;
    const fresh = arg.elements[1]!;
    expect(fresh).toMatchObject({ type: 'rectangle', x: 820, y: 660, width: 160, height: 80 });
    expect(arg.elements[2]!.endBinding?.elementId).toBe(fresh.id);
  });

  it('keeps the drag Escape away from other window listeners (fullscreen exit) and ends it once', async () => {
    const h = makeApi([rect()]);
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    try {
      render(<SketchConnectHandles api={h.api} />);
      await flushFrame();
      const btn = screen.getByRole('button', { name: 'Connect to a new shape on the right' });
      btn.setPointerCapture = vi.fn();
      fireEvent.pointerDown(btn, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(outer).not.toHaveBeenCalled();
      // The drag is over: the next Escape reaches the app again.
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(outer).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', outer);
    }
  });

  it('ends the drag when the handles disappear mid-drag (no stuck Escape listener, no later action)', async () => {
    const h = makeApi([rect()]);
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    try {
      render(<SketchConnectHandles api={h.api} />);
      await flushFrame();
      const btn = screen.getByRole('button', { name: 'Connect to a new shape on the right' });
      btn.setPointerCapture = vi.fn();
      fireEvent.pointerDown(btn, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
      fireEvent.pointerMove(btn, { clientX: 80, clientY: 40, pointerId: 1 });
      // A shortcut deselects the source while the pointer is still down.
      (h.api.getAppState() as { selectedElementIds: Record<string, true> }).selectedElementIds = {};
      h.emit();
      await flushFrame();
      expect(screen.queryByRole('button', { name: 'Connect to a new shape on the right' })).toBeNull();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(outer).toHaveBeenCalledTimes(1);
      // Re-select: the fresh handles carry no leftover drag preview.
      (h.api.getAppState() as { selectedElementIds: Record<string, true> }).selectedElementIds = { r1: true };
      h.emit();
      await flushFrame();
      expect(document.querySelector('.sketch-connect__overlay')).toBeNull();
      expect(h.updateScene).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', outer);
    }
  });

  it('lost pointer capture cancels the drag without touching the scene', async () => {
    const h = makeApi([rect()]);
    render(<SketchConnectHandles api={h.api} />);
    await flushFrame();
    const btn = screen.getByRole('button', { name: 'Connect to a new shape on the right' });
    btn.setPointerCapture = vi.fn();
    fireEvent.pointerDown(btn, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(btn, { clientX: 900, clientY: 700, pointerId: 1 });
    fireEvent.lostPointerCapture(btn, { pointerId: 1 });
    fireEvent.pointerUp(btn, { button: 0, clientX: 900, clientY: 700, pointerId: 1 });
    fireEvent.click(btn);
    expect(h.updateScene).not.toHaveBeenCalled();
  });

  it('unsubscribes from onChange and onScrollChange on unmount', async () => {
    const h = makeApi([rect()]);
    const offChange = vi.fn();
    const offScroll = vi.fn();
    const api = { ...h.api, onChange: () => offChange, onScrollChange: () => offScroll } as ExcalidrawImperativeAPI;
    const { unmount } = render(<SketchConnectHandles api={api} />);
    await flushFrame();
    unmount();
    expect(offChange).toHaveBeenCalledTimes(1);
    expect(offScroll).toHaveBeenCalledTimes(1);
  });
});
