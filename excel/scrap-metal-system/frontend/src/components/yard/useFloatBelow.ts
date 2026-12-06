import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * 車号の欄の真下 4px に浮かせる位置（body へ fixed・何も押し下げない＝裁定 111）。
 * 右へはみ出すなら窓の内側へ寄せる。欄が見えない間は null（隠す）。
 */
export function useFloatBelow(anchorRef: RefObject<HTMLElement | null>, width: number): { left: number; top: number } | null {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const measure = () => {
      const r = anchor.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) { setPos(null); return; }
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      setPos((p) => (p && p.left === left && p.top === r.bottom + 4 ? p : { left, top: r.bottom + 4 }));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(anchor);
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
    };
  }, [anchorRef, width]);
  return pos;
}

/** 押しても車号の欄から焦点を奪わない（Enter で入れられるまま） */
export const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();
