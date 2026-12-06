import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { placeAnchoredPopup } from '../../utils/anchoredPopup';

interface Props {
  getAnchor: () => HTMLElement | null;
  width: number;
  maxHeight: number;
  preferredSide?: 'top' | 'bottom';
  align?: 'start' | 'end';
  className?: string;
  children: ReactNode;
  onDismiss: () => void;
  backdrop?: boolean;
  /** 背後を暗くするなど、backdrop の見た目だけを足す */
  backdropClassName?: string;
  focusOnOpen?: boolean;
  label?: string;
  /** Touch editors use the visual viewport rather than the space below their trigger. */
  mobileSheet?: boolean;
  /** Large task editors are centered in the visual viewport instead of orbiting a tiny trigger. */
  viewportModal?: boolean;
  /** Only the overlay scrolls; keyboard selection must not scroll the underlying worksheet. */
  highlightedIndex?: number;
}

type Placement = ReturnType<typeof placeAnchoredPopup>;

export default function AnchoredOverlay({
  getAnchor, width, maxHeight, preferredSide = 'bottom', align = 'start',
  className = '', children, onDismiss, backdrop = false, backdropClassName = '', focusOnOpen = false,
  label, highlightedIndex, mobileSheet = false,
  viewportModal = false,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const focusedOnce = useRef(false);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const anchor = getAnchor();
    if (!panel || !anchor) return;
    const ancestors: HTMLElement[] = [];
    for (let parent = anchor.parentElement; parent; parent = parent.parentElement) ancestors.push(parent);

    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      const visual = window.visualViewport;
      const viewport = {
        left: visual?.offsetLeft ?? 0,
        top: visual?.offsetTop ?? 0,
        width: visual?.width ?? window.innerWidth,
        height: visual?.height ?? window.innerHeight,
      };
      if (viewportModal) {
        const desktop = viewport.width >= 1024;
        const edge = desktop ? Math.max(24, viewport.width * 0.03) : 8;
        const targetWidth = desktop
          ? Math.min(width, viewport.width - edge * 2)
          : Math.min(width, viewport.width - 16);
        const targetHeight = desktop
          ? Math.min(maxHeight, viewport.height * 0.92)
          : Math.min(maxHeight, viewport.height - 16);
        const next: Placement = {
          left: viewport.left + (viewport.width - targetWidth) / 2,
          top: viewport.top + (viewport.height - targetHeight) / 2,
          width: targetWidth,
          maxHeight: targetHeight,
          side: 'bottom',
        };
        setPlacement(previous => previous && Object.keys(next).every(key =>
          previous[key as keyof Placement] === next[key as keyof Placement]
        ) ? previous : next);
        return;
      }
      if (mobileSheet && viewport.width < 768) {
        const next: Placement = {
          left: viewport.left + Math.max(8, (viewport.width - width) / 2),
          top: viewport.top + 8,
          width: Math.min(width, viewport.width - 16),
          maxHeight: Math.min(maxHeight, viewport.height - 16),
          side: 'bottom',
        };
        setPlacement(previous => previous && Object.keys(next).every(key =>
          previous[key as keyof Placement] === next[key as keyof Placement]
        ) ? previous : next);
        return;
      }
      // Once the anchor scrolls out of view, a detached floating menu would identify the wrong row.
      let left = viewport.left;
      let top = viewport.top;
      let right = left + viewport.width;
      let bottom = top + viewport.height;
      for (const parent of ancestors) {
        const style = getComputedStyle(parent);
        const bounds = parent.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/.test(style.overflowX || style.overflow)) {
          left = Math.max(left, bounds.left);
          right = Math.min(right, bounds.right);
        }
        if (/(auto|scroll|hidden|clip)/.test(style.overflowY || style.overflow)) {
          top = Math.max(top, bounds.top);
          bottom = Math.min(bottom, bounds.bottom);
        }
      }
      if (rect.bottom <= top || rect.top >= bottom || rect.right <= left || rect.left >= right) {
        dismissRef.current();
        return;
      }
      const next = placeAnchoredPopup({
        anchor: rect, viewport, width, maxHeight, preferredSide, align,
        height: panel.scrollHeight + panel.offsetHeight - panel.clientHeight,
      });
      setPlacement(previous => previous && Object.keys(next).every(key =>
        previous[key as keyof Placement] === next[key as keyof Placement]
      ) ? previous : next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    [panel, anchor, ...ancestors].forEach(element => observer?.observe(element));
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, true);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      dismissRef.current();
      if (focusOnOpen) anchor.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', escape, true);
    const focusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (focusOnOpen && next instanceof Node && !panel.contains(next) && next !== anchor) {
        dismissRef.current();
      }
    };
    panel.addEventListener('focusout', focusOut);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
      document.removeEventListener('keydown', escape, true);
      panel.removeEventListener('focusout', focusOut);
    };
  }, [getAnchor, width, maxHeight, preferredSide, align, focusOnOpen, mobileSheet, viewportModal]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !placement) return;
    if (focusOnOpen && !focusedOnce.current) {
      panel.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
      focusedOnce.current = true;
    }
    if (highlightedIndex == null) return;
    const selected = panel.querySelector<HTMLElement>(`[data-overlay-index="${highlightedIndex}"]`);
    if (!selected) return;
    const panelBounds = panel.getBoundingClientRect();
    const selectedBounds = selected.getBoundingClientRect();
    const visibleTop = panelBounds.top + panel.clientTop;
    const visibleBottom = visibleTop + panel.clientHeight;
    if (selectedBounds.top < visibleTop) panel.scrollTop -= visibleTop - selectedBounds.top;
    else if (selectedBounds.bottom > visibleBottom) panel.scrollTop += selectedBounds.bottom - visibleBottom;
  }, [highlightedIndex, placement, focusOnOpen, children]);

  return createPortal(<>
    {backdrop && <div role="presentation" className={`fixed inset-0 z-[60] ${backdropClassName}`} onClick={() => {
      onDismiss();
      if (focusOnOpen) getAnchor()?.focus({ preventScroll: true });
    }} />}
    <div
      ref={panelRef}
      role="group"
      aria-label={label}
      className={`entry-workspace ${className}`}
      data-placement={placement?.side}
      style={{
        position: 'fixed', zIndex: 70, overflowY: 'auto', boxSizing: 'border-box',
        left: placement?.left ?? 0, top: placement?.top ?? 0,
        width: placement?.width ?? width, maxHeight: placement?.maxHeight ?? maxHeight,
        height: viewportModal ? (placement?.maxHeight ?? maxHeight) : undefined,
        visibility: placement ? 'visible' : 'hidden',
      }}
    >{children}</div>
  </>, document.body);
}
