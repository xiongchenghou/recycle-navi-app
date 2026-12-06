import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { scrollEdges, type ScrollEdges } from '../../utils/navMenu';

/**
 * メニューの巻く領域。<b>続きがある側の端に影を出す</b>（大王 2026-11-25「菜单选项不全，很多选项选不到」＝
 * 実際は巻けば在ったが、巻けると分からなかった）。
 *
 * <p>影は外枠の疑似要素＝場所を取らない・押下を奪わない（裁定 111）。巻く棒の見た目は呼び側の class
 * （PC は `.nav-scroll`＝席を常に取っておく。手機は端末任せ）。</p>
 */
export default function NavScroll({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<ScrollEdges>({ up: false, down: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = scrollEdges(el);
    setEdges(prev => (prev.up === next.up && prev.down === next.down ? prev : next));
  }, []);

  // 組の開閉・★・言語で中身の高さが変わる。中身は必ず親の再描画で変わるので、描くたびに測る（同じなら何もしない）
  useLayoutEffect(() => { measure(); });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div className="nav-scrollbox" data-more-up={edges.up || undefined} data-more-down={edges.down || undefined}>
      <div ref={ref} className={`nav-scrollbox__view ${className}`} onScroll={measure}>{children}</div>
    </div>
  );
}
