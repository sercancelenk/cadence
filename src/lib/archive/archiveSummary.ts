/**
 * Cheap, defensive summaries of stored ERD / Sketch documents for the Archive
 * preview. Nothing is rendered; a malformed document yields `undefined`.
 */

import type { UtilityErdDocument, UtilitySketchDocument } from '../../core/model';

export function erdSummary(doc: UtilityErdDocument): string | undefined {
  const inner: unknown = doc.document;
  if (typeof inner !== 'object' || inner === null) return undefined;
  const { tables, relations } = inner as { tables?: unknown; relations?: unknown };
  if (!Array.isArray(tables)) return undefined;
  const rel = Array.isArray(relations) ? relations.length : 0;
  return `${tables.length} ${tables.length === 1 ? 'table' : 'tables'}, ${rel} ${rel === 1 ? 'relation' : 'relations'}`;
}

export function sketchSummary(doc: UtilitySketchDocument): string | undefined {
  try {
    const scene: unknown = JSON.parse(doc.sceneJson);
    const elements = typeof scene === 'object' && scene !== null ? (scene as { elements?: unknown }).elements : undefined;
    if (!Array.isArray(elements)) return undefined;
    return `${elements.length} ${elements.length === 1 ? 'element' : 'elements'}`;
  } catch {
    return undefined;
  }
}
