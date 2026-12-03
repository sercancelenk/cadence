/**
 * Selectors for the visible (non-archived) records of every archivable
 * collection. Read-only: archived records stay in `AppData`, they are only
 * left out of these views.
 */

import type {
  AppData,
  ArchiveStamp,
  Item,
  UtilityDocumentTab,
  UtilityErdDocument,
  UtilitySketchDocument,
  UtilityStructuredTab,
} from '../../core/model';

function visible<T extends ArchiveStamp>(list: readonly T[] | undefined): T[] {
  return (list ?? []).filter((x) => x.archived !== true);
}

export function activeDocumentTabs(data: AppData): UtilityDocumentTab[] {
  return visible(data.utilityDocumentTabs);
}

export function activeStructuredTabs(data: AppData): UtilityStructuredTab[] {
  return visible(data.utilityStructuredTabs);
}

export function activeErdDocuments(data: AppData): UtilityErdDocument[] {
  return visible(data.utilityErdDocuments);
}

export function activeSketchDocuments(data: AppData): UtilitySketchDocument[] {
  return visible(data.utilitySketchDocuments);
}

export function activePersonItems(data: AppData): Item[] {
  return visible(data.items);
}
