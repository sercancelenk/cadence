/**
 * The "Cadence system design" parts preloaded into Excalidraw's own Library sidebar.
 *
 * No React and no DOM here: the Excalidraw converter is passed in by the caller (the sketch chunk
 * already loads Excalidraw), so this module only describes the parts and makes them deterministic.
 *
 * Every part is ONE bindable container (rectangle, diamond or ellipse) with a bound text label, so a
 * single click selects it, the connector handles appear and arrows bind to it. The one exception is
 * the database, a cylinder that a single shape cannot draw: a body and a lid, grouped.
 *
 * Ids, seeds and version nonces are derived from the part key, never random: Excalidraw drops a
 * library item it already has when both the element ids and version nonces match, so loading the
 * same set again can never duplicate a part.
 */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { ExcalidrawElementSkeleton } from '@excalidraw/excalidraw/data/transform';
import type { LibraryItem } from '@excalidraw/excalidraw/types';

export type SketchLibraryConvert = (
  skeletons: ExcalidrawElementSkeleton[],
  opts?: { regenerateIds: boolean },
) => readonly ExcalidrawElement[];

export type SketchLibraryPart = {
  key: string;
  name: string;
  /** True when a click selects exactly one rectangle/diamond/ellipse, so the connector handles show. */
  handles: boolean;
  skeletons: ExcalidrawElementSkeleton[];
};

/**
 * Excalidraw's "Helvetica" family: a system font whose width is known at creation. The hand-drawn
 * fonts load later, and a label sized before then comes out too narrow (same reason as sketchScene).
 */
const SYSTEM_FONT = 2;
const LABEL_FONT = 16;
const WIDTH = 180;
const HEIGHT = 80;

/** Fixed `created` stamp: the parts are code, not user data, and must serialise identically. */
const CREATED = 0;
const ID_PREFIX = 'cadence-lib';

/**
 * Colours are picked for Excalidraw's two themes. Dark mode is a CSS filter over the canvas
 * (invert + hue-rotate), so a light pastel fill with a darker same-hue stroke and the default
 * near-black label comes out as a deep tint with a light label, and keeps its hue.
 */
const INK = '#1e1e1e';

type Look = { background: string; stroke: string };
const BLUE: Look = { background: '#a5d8ff', stroke: '#1971c2' };
const GREEN: Look = { background: '#b2f2bb', stroke: '#2f9e44' };
const ORANGE: Look = { background: '#ffd8a8', stroke: '#e8590c' };
const RED: Look = { background: '#ffc9c9', stroke: '#e03131' };
const VIOLET: Look = { background: '#d0bfff', stroke: '#6741d9' };
const TEAL: Look = { background: '#96f2d7', stroke: '#099268' };
const PINK: Look = { background: '#fcc2d7', stroke: '#c2255c' };
const GRAY: Look = { background: '#dee2e6', stroke: '#868e96' };
const CYAN: Look = { background: '#99e9f2', stroke: '#0c8599' };
const YELLOW: Look = { background: '#ffec99', stroke: '#f08c00' };

const label = (text: string, verticalAlign?: 'top' | 'middle' | 'bottom') => ({
  text,
  fontSize: LABEL_FONT,
  fontFamily: SYSTEM_FONT,
  strokeColor: INK,
  ...(verticalAlign ? { verticalAlign } : {}),
});

const container = (
  type: 'rectangle' | 'diamond' | 'ellipse',
  text: string,
  look: Look,
  size: { width: number; height: number },
  extra: Partial<ExcalidrawElementSkeleton> = {},
): ExcalidrawElementSkeleton =>
  ({
    type,
    x: 0,
    y: 0,
    width: size.width,
    height: size.height,
    strokeColor: look.stroke,
    backgroundColor: look.background,
    fillStyle: 'solid',
    strokeWidth: 2,
    roughness: 1,
    roundness: type === 'rectangle' ? { type: 3 } : null,
    label: label(text),
    ...extra,
  }) as ExcalidrawElementSkeleton;

/** The parts in the order the library shows them. */
export function sketchLibraryParts(): SketchLibraryPart[] {
  return [
    {
      key: 'service',
      name: 'Service',
      handles: true,
      skeletons: [container('rectangle', 'Service', BLUE, { width: WIDTH, height: HEIGHT })],
    },
    {
      key: 'api-gateway',
      name: 'API gateway',
      handles: true,
      skeletons: [
        container('rectangle', 'API gateway', VIOLET, { width: WIDTH, height: HEIGHT }, { strokeWidth: 4, roundness: null }),
      ],
    },
    {
      key: 'database',
      name: 'Database',
      handles: false,
      skeletons: [
        // Body first, then the lid on top of its upper edge so the lid hides that edge. The label
        // is bound to the body.
        container(
          'rectangle',
          'Database',
          GREEN,
          { width: WIDTH, height: HEIGHT },
          { x: 0, y: 14, roundness: null, groupIds: ['group'], label: { ...label('Database'), verticalAlign: 'middle' } },
        ),
        {
          type: 'ellipse',
          x: 0,
          y: 0,
          width: WIDTH,
          height: 28,
          strokeColor: GREEN.stroke,
          backgroundColor: GREEN.background,
          fillStyle: 'solid',
          strokeWidth: 2,
          roughness: 1,
          roundness: null,
          groupIds: ['group'],
        } as ExcalidrawElementSkeleton,
      ],
    },
    {
      key: 'queue',
      name: 'Queue / topic',
      handles: true,
      skeletons: [
        container('rectangle', 'Queue / topic', ORANGE, { width: WIDTH, height: 56 }, { roundness: null }),
      ],
    },
    {
      key: 'cache',
      name: 'Cache',
      handles: true,
      skeletons: [
        container('rectangle', 'Cache', RED, { width: WIDTH, height: HEIGHT }, { strokeStyle: 'dashed' }),
      ],
    },
    {
      key: 'client',
      name: 'Client (web / mobile)',
      handles: true,
      skeletons: [
        container('rectangle', 'Client (web / mobile)', TEAL, { width: WIDTH, height: HEIGHT }, { roundness: { type: 3 } }),
      ],
    },
    {
      key: 'user',
      name: 'User / actor',
      handles: true,
      skeletons: [container('ellipse', 'User', PINK, { width: 140, height: HEIGHT })],
    },
    {
      key: 'external',
      name: 'External system',
      handles: true,
      skeletons: [
        container('rectangle', 'External system', GRAY, { width: WIDTH, height: HEIGHT }, { fillStyle: 'hachure', roundness: null }),
      ],
    },
    {
      key: 'storage',
      name: 'Storage',
      handles: true,
      skeletons: [
        container('rectangle', 'Storage', CYAN, { width: WIDTH, height: HEIGHT }, { strokeStyle: 'dotted', roundness: null }),
      ],
    },
    {
      key: 'decision',
      name: 'Decision',
      handles: true,
      skeletons: [container('diamond', 'Decision?', YELLOW, { width: WIDTH, height: 120 })],
    },
    {
      key: 'note',
      name: 'Note (sticky)',
      handles: true,
      skeletons: [
        container('rectangle', 'Note', YELLOW, { width: 160, height: 120 }, { roundness: null, roughness: 0 }),
      ],
    },
    {
      key: 'boundary',
      name: 'Group / boundary',
      handles: true,
      skeletons: [
        {
          ...container('rectangle', 'Group / boundary', GRAY, { width: 360, height: 240 }, { strokeStyle: 'dashed' }),
          backgroundColor: 'transparent',
          label: label('Group / boundary', 'top'),
        } as ExcalidrawElementSkeleton,
      ],
    },
  ];
}

/** FNV-1a: a stable 31-bit number from a string, for seeds and version nonces. */
function hash31(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 0x7fffffff;
}

/**
 * Rewrites every random id the converter made into a stable one, along with the references to them
 * (container, bound elements, arrow bindings, groups), and pins seed, version nonce and timestamps.
 */
function stabilise(key: string, elements: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  const ids = new Map<string, string>();
  elements.forEach((el, i) => ids.set(el.id, `${ID_PREFIX}-${key}-${i}`));
  const groups = new Map<string, string>();
  const remapId = (id: string): string => ids.get(id) ?? id;
  const remapGroup = (id: string): string => {
    const known = groups.get(id);
    if (known) return known;
    const next = `${ID_PREFIX}-${key}-group-${groups.size}`;
    groups.set(id, next);
    return next;
  };
  return elements.map((el) => {
    const id = remapId(el.id);
    const next: Record<string, unknown> = {
      ...el,
      id,
      seed: hash31(`${id}:seed`),
      versionNonce: hash31(`${id}:nonce`),
      version: 1,
      updated: CREATED,
      groupIds: el.groupIds.map(remapGroup),
      boundElements: el.boundElements ? el.boundElements.map((b) => ({ ...b, id: remapId(b.id) })) : el.boundElements,
    };
    if ('containerId' in el && el.containerId) next.containerId = remapId(el.containerId);
    return next as unknown as ExcalidrawElement;
  });
}

/** The library items: stable ids, stable order, elements ready to insert. */
export function buildSketchLibraryItems(convert: SketchLibraryConvert): LibraryItem[] {
  return sketchLibraryParts().map((part) => {
    const elements = stabilise(part.key, convert(part.skeletons, { regenerateIds: false }));
    return {
      id: `${ID_PREFIX}-${part.key}`,
      status: 'unpublished',
      created: CREATED,
      name: part.name,
      elements: elements as LibraryItem['elements'],
    };
  });
}

/**
 * The session library with the Cadence parts added in front: every item already there is kept as
 * is and in order, and a part whose id is already present is not added again.
 */
export function mergeSketchLibraryItems(
  parts: readonly LibraryItem[],
  current: readonly LibraryItem[],
): LibraryItem[] {
  const have = new Set(current.map((item) => item.id));
  return [...parts.filter((part) => !have.has(part.id)), ...current];
}

/** Keys of the parts whose single click selects one bindable container (the "+" handles show). */
export function handleCompatibleKeys(): string[] {
  return sketchLibraryParts()
    .filter((p) => p.handles)
    .map((p) => p.key);
}
