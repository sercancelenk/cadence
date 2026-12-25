import { useSortable } from '@dnd-kit/sortable';
import type { CSSProperties } from 'react';

/**
 * One sidebar row that can be dragged and dropped on. The whole row answers the pointer, as Planning cards do;
 * the keyboard has its own commands (Alt+arrows on a list, the menus), so no dnd-kit role or tab stop is added.
 */
export function useSidebarSortable(dragId: string) {
  const { listeners, node, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: dragId,
  });
  const { onKeyDown: _keyboard, ...pointerListeners } = listeners ?? {};
  // dnd-kit measures on screen; inside the zoomed page ("App & menus" size) a CSS pixel is larger or smaller.
  const zoom = node.current?.currentCSSZoom || 1;
  const style: CSSProperties | undefined = transform
    ? { transform: `translate3d(0, ${Math.round((transform.y / zoom) * 100) / 100}px, 0)`, transition }
    : undefined;
  return {
    rowRef: setNodeRef,
    handleRef: setActivatorNodeRef,
    handleProps: pointerListeners,
    style,
    isDragging,
  };
}
