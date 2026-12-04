import { cloneElement, isValidElement, type ReactElement } from 'react';
import { TOOLTIP_PLACEMENT_ATTR, type TooltipPlacement } from './tooltipController';

export type { TooltipPlacement };

export type TooltipProps = {
  label: string;
  children: ReactElement;
  placement?: TooltipPlacement;
};

/**
 * Thin adapter onto the global `TooltipLayer`: the child just gets `title` + a placement hint, and the
 * layer renders the one shared tooltip. No wrapper element.
 */
export function Tooltip({ label, children, placement = 'bottom' }: TooltipProps) {
  if (!label.trim() || !isValidElement(children)) {
    return children;
  }
  return cloneElement(children, {
    title: label,
    [TOOLTIP_PLACEMENT_ATTR]: placement,
  } as Record<string, unknown>);
}
