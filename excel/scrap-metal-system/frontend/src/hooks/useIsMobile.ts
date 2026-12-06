import { useState, useEffect, useRef } from 'react';

export function useIsMobile(breakpoint = 768, onBeforeChange?: (nextIsMobile: boolean) => void) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < breakpoint : false
  );
  const currentMatch = useRef(isMobile);
  const beforeChange = useRef(onBeforeChange);
  beforeChange.current = onBeforeChange;

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const update = (matches: boolean) => {
      if (matches === currentMatch.current) return;
      // Let the caller commit a focused editor before the next layout can unmount it.
      beforeChange.current?.(matches);
      currentMatch.current = matches;
      setIsMobile(matches);
    };
    const handler = (e: MediaQueryListEvent) => update(e.matches);
    update(mql.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [breakpoint]);

  return isMobile;
}
