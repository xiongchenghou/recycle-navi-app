import { clampPopup, VIEWPORT_MARGIN } from './viewportFit';

export interface PopupAnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface PopupViewport {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface AnchoredPopupInput {
  anchor: PopupAnchorRect;
  viewport: PopupViewport;
  width: number;
  /** Natural content height, before the available-height limit. */
  height: number;
  maxHeight: number;
  preferredSide?: 'top' | 'bottom';
  align?: 'start' | 'end';
  gap?: number;
}

/** Fixed, portalled layers use the visible viewport, not the row index or a clipped ancestor. */
export function placeAnchoredPopup({
  anchor, viewport, width, height, maxHeight,
  preferredSide = 'bottom', align = 'start', gap = 4,
}: AnchoredPopupInput) {
  const horizontal = clampPopup({
    triggerLeft: (align === 'end' ? anchor.right - width : anchor.left) - viewport.left,
    popupW: width,
    viewportW: viewport.width,
  });
  const viewportTop = viewport.top + VIEWPORT_MARGIN;
  const viewportBottom = viewport.top + viewport.height - VIEWPORT_MARGIN;
  const available = {
    top: Math.max(0, anchor.top - gap - viewportTop),
    bottom: Math.max(0, viewportBottom - anchor.bottom - gap),
  };
  const wanted = Math.min(height, maxHeight);
  const otherSide = preferredSide === 'top' ? 'bottom' : 'top';
  const side = available[preferredSide] >= wanted
    ? preferredSide
    : available[otherSide] > available[preferredSide] ? otherSide : preferredSide;
  const fittedMaxHeight = Math.min(maxHeight, available[side]);
  const fittedHeight = Math.min(height, fittedMaxHeight);
  const top = side === 'top' ? anchor.top - gap - fittedHeight : anchor.bottom + gap;
  return {
    left: viewport.left + horizontal.left,
    top: Math.max(viewportTop, Math.min(top, viewportBottom - fittedHeight)),
    width: horizontal.width,
    maxHeight: fittedMaxHeight,
    side,
  };
}
