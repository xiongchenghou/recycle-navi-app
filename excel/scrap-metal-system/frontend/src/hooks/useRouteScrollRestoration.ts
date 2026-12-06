import { useLayoutEffect, useRef, type RefObject } from 'react';

const MAX_REMEMBERED_ROUTES = 80;
const routeScrollPositions = new Map<string, number>();

function rememberScroll(key: string, top: number) {
  routeScrollPositions.delete(key);
  routeScrollPositions.set(key, top);
  if (routeScrollPositions.size > MAX_REMEMBERED_ROUTES) {
    const oldest = routeScrollPositions.keys().next().value;
    if (oldest !== undefined) routeScrollPositions.delete(oldest);
  }
}

/**
 * Restores the shared Layout main scroller for browser back/forward navigation.
 *
 * React Router preserves the history entry, but the app scrolls inside `<main>`
 * rather than `window`, so the browser cannot restore it automatically. A new
 * destination starts at the top. An existing history key returns to its saved
 * position; a same-path search-param replacement keeps the current position.
 *
 * Data-heavy lists can still be short while their request is in flight. The
 * ResizeObserver/MutationObserver retries until the remembered position becomes
 * reachable. Any new pointer, wheel, touch or keyboard intent stops that retry
 * so late data cannot pull the page away from the operator.
 */
export function useRouteScrollRestoration(
  locationKey: string,
  pathname: string,
): RefObject<HTMLElement | null> {
  const mainRef = useRef<HTMLElement>(null);
  const previousRouteRef = useRef({ key: locationKey, pathname });

  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main) return;

    const previous = previousRouteRef.current;
    const remembered = routeScrollPositions.get(locationKey);
    const previousTop = routeScrollPositions.get(previous.key) ?? main.scrollTop;
    const targetTop = remembered ?? (previous.pathname === pathname ? previousTop : 0);
    previousRouteRef.current = { key: locationKey, pathname };

    let stopped = false;
    let frame = 0;
    let observer: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let timeout = 0;

    const stopRetrying = () => {
      stopped = true;
      if (frame) cancelAnimationFrame(frame);
      if (timeout) window.clearTimeout(timeout);
      observer?.disconnect();
      mutationObserver?.disconnect();
    };
    const restore = () => {
      if (stopped) return;
      main.scrollTop = targetTop;
      if (targetTop === 0 || Math.abs(main.scrollTop - targetTop) <= 1) stopRetrying();
    };
    const stopOnUserIntent = () => stopRetrying();
    const rememberCurrentPosition = () => rememberScroll(locationKey, main.scrollTop);

    main.addEventListener('scroll', rememberCurrentPosition, { passive: true });
    main.addEventListener('wheel', stopOnUserIntent, { passive: true });
    main.addEventListener('touchstart', stopOnUserIntent, { passive: true });
    main.addEventListener('pointerdown', stopOnUserIntent, { passive: true });
    main.addEventListener('keydown', stopOnUserIntent);

    restore();
    if (!stopped) {
      frame = requestAnimationFrame(restore);
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(restore);
        observer.observe(main);
      }
      // The main viewport has a fixed height, so an async table can increase
      // scrollHeight without firing ResizeObserver on the main element.
      if (typeof MutationObserver !== 'undefined') {
        mutationObserver = new MutationObserver(restore);
        mutationObserver.observe(main, { childList: true, subtree: true });
      }
      timeout = window.setTimeout(stopRetrying, 2000);
    }

    return () => {
      stopRetrying();
      main.removeEventListener('wheel', stopOnUserIntent);
      main.removeEventListener('touchstart', stopOnUserIntent);
      main.removeEventListener('pointerdown', stopOnUserIntent);
      main.removeEventListener('keydown', stopOnUserIntent);
      main.removeEventListener('scroll', rememberCurrentPosition);
      rememberScroll(locationKey, main.scrollTop);
    };
  }, [locationKey, pathname]);

  return mainRef;
}
