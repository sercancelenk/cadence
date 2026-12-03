import { describe, expect, it } from 'vitest';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import {
  buildSketchLibraryItems,
  handleCompatibleKeys,
  mergeSketchLibraryItems,
  sketchLibraryParts,
  type SketchLibraryConvert,
} from './sketchLibrary';
import { isBindableShape } from './sketchConnect';

/**
 * Excalidraw's runtime cannot load under vitest (its colour dependency is a bare JSON import), so
 * this stands in for `convertToExcalidrawElements` with the same shape of output: a container with
 * a bound text element, random ids, and the input fields carried through. The real converter is
 * exercised in the browser check.
 */
let counter = 0;
const rid = () => `rand-${(counter += 1)}-${Math.random().toString(36).slice(2, 8)}`;
const convert: SketchLibraryConvert = (skeletons) =>
  skeletons.flatMap((s) => {
    const sk = s as unknown as Record<string, unknown> & { label?: { text: string } };
    const id = rid();
    const base = {
      ...sk,
      id,
      angle: 0,
      isDeleted: false,
      groupIds: (sk.groupIds as string[] | undefined)?.map((g) => `rand-${g}`) ?? [],
      boundElements: null,
      seed: Math.floor(Math.random() * 1e9),
      versionNonce: Math.floor(Math.random() * 1e9),
    } as Record<string, unknown>;
    delete base.label;
    if (!sk.label) return [base as unknown as ExcalidrawElement];
    const textId = rid();
    const text = {
      type: 'text',
      id: textId,
      text: sk.label.text,
      containerId: id,
      x: 1,
      y: 1,
      width: 40,
      height: 20,
      groupIds: base.groupIds,
      boundElements: null,
      seed: 1,
      versionNonce: Math.floor(Math.random() * 1e9),
    };
    base.boundElements = [{ id: textId, type: 'text' }];
    return [base, text] as unknown as ExcalidrawElement[];
  });
const build = () => buildSketchLibraryItems(convert);

describe('buildSketchLibraryItems', () => {
  it('returns a named, non-empty item per part, in a stable order', () => {
    const items = build();
    expect(items).toHaveLength(sketchLibraryParts().length);
    expect(items.length).toBeGreaterThanOrEqual(10);
    for (const item of items) {
      expect(item.name && item.name.length > 0).toBe(true);
      expect(item.elements.length).toBeGreaterThan(0);
      expect(item.status).toBe('unpublished');
    }
    expect(items.map((i) => i.name)).toEqual(sketchLibraryParts().map((p) => p.name));
  });

  it('has unique item ids and unique element ids, identical across calls', () => {
    const a = build();
    const b = build();
    expect(new Set(a.map((i) => i.id)).size).toBe(a.length);
    const elementIds = a.flatMap((i) => i.elements.map((e) => e.id));
    expect(new Set(elementIds).size).toBe(elementIds.length);
    expect(b.map((i) => i.id)).toEqual(a.map((i) => i.id));
    // Same element ids and version nonces is what makes Excalidraw skip a repeated item on merge.
    const key = (items: typeof a) => items.map((i) => i.elements.map((e) => `${e.id}:${e.versionNonce}:${e.seed}`));
    expect(key(b)).toEqual(key(a));
  });

  it('wires every bound label to its container in both directions', () => {
    for (const item of build()) {
      const byId = new Map(item.elements.map((e) => [e.id, e] as const));
      const texts = item.elements.filter((e) => e.type === 'text');
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) {
        if (text.type !== 'text' || !text.containerId) continue;
        const box = byId.get(text.containerId);
        expect(box, `${item.name}: container exists`).toBeDefined();
        expect(box!.boundElements?.some((b) => b.id === text.id && b.type === 'text')).toBe(true);
      }
      for (const box of item.elements) {
        for (const bound of box.boundElements ?? []) {
          const el = byId.get(bound.id);
          expect(el, `${item.name}: bound element exists`).toBeDefined();
          if (el && el.type === 'text') expect(el.containerId).toBe(box.id);
        }
      }
      expect(texts.some((t) => t.type === 'text' && t.containerId)).toBe(true);
    }
  });

  it('exposes exactly one bindable container for the handle-compatible items', () => {
    const keys = handleCompatibleKeys();
    const parts = sketchLibraryParts();
    const items = build();
    items.forEach((item, i) => {
      const shapes = (item.elements as readonly ExcalidrawElement[]).filter(isBindableShape);
      if (keys.includes(parts[i]!.key)) expect(shapes, item.name).toHaveLength(1);
      else expect(shapes.length, item.name).toBeGreaterThan(1);
    });
    expect(keys.length).toBeGreaterThanOrEqual(10);
  });

  it('keeps the database a single group so it moves as one part', () => {
    const items = build();
    const db = items[sketchLibraryParts().findIndex((p) => p.key === 'database')]!;
    const groups = new Set(db.elements.flatMap((e) => e.groupIds));
    expect(groups.size).toBe(1);
    expect(db.elements.every((e) => e.groupIds.length === 1)).toBe(true);
  });

  it('has no NaN, zero or negative size, and finite positions', () => {
    for (const item of build()) {
      for (const el of item.elements) {
        expect(Number.isFinite(el.x) && Number.isFinite(el.y), item.name).toBe(true);
        expect(Number.isFinite(el.width) && el.width > 0, `${item.name} width`).toBe(true);
        expect(Number.isFinite(el.height) && el.height > 0, `${item.name} height`).toBe(true);
      }
    }
  });

  it('survives a JSON round trip unchanged', () => {
    const items = build();
    expect(JSON.parse(JSON.stringify(items))).toEqual(items);
  });

  it('leaves no converter id behind: ids, container links, bindings and groups are all rewritten', () => {
    for (const item of build()) {
      const prefix = `${item.id}-`;
      for (const el of item.elements) {
        expect(el.id.startsWith(prefix), `${item.name} id ${el.id}`).toBe(true);
        for (const g of el.groupIds) expect(g.startsWith(prefix), `${item.name} group ${g}`).toBe(true);
        for (const b of el.boundElements ?? []) expect(b.id.startsWith(prefix), `${item.name} bound ${b.id}`).toBe(true);
        if (el.type === 'text' && el.containerId) expect(el.containerId.startsWith(prefix)).toBe(true);
        expect(JSON.stringify(el)).not.toContain('rand-');
      }
    }
  });
});

describe('mergeSketchLibraryItems', () => {
  const user = (id: string) =>
    ({ id, status: 'unpublished', created: 1, name: id, elements: [] }) as unknown as ReturnType<typeof build>[number];

  it('keeps every item the user already has, in order, behind the parts', () => {
    const parts = build();
    const current = [user('mine-1'), user('mine-2')];
    const merged = mergeSketchLibraryItems(parts, current);
    expect(merged.map((i) => i.id)).toEqual([...parts.map((p) => p.id), 'mine-1', 'mine-2']);
    expect(merged.slice(parts.length)).toEqual(current);
  });

  it('never adds a part twice', () => {
    const parts = build();
    const once = mergeSketchLibraryItems(parts, [user('mine')]);
    const twice = mergeSketchLibraryItems(build(), once);
    expect(twice.map((i) => i.id)).toEqual(once.map((i) => i.id));
    expect(new Set(twice.map((i) => i.id)).size).toBe(twice.length);
  });
});
