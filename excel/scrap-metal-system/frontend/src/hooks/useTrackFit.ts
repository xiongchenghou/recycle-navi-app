import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { planInlineCount } from '../utils/navFit';

/**
 * 横並びのトラックに何個入るかを実測する。
 *
 * <p><b>この採寸は「溢れない」ことの根拠ではない。</b> 溢れないのはトラック側の
 * `min-w-0 overflow-hidden` と、逃げ道をトラックの外に置く構造が保証する。
 * ここが外れても壊れるのは余白であって重なりではない。</p>
 *
 * <p>⚠️ <b>採寸は `offsetLeft`/`offsetWidth`（配置値）で行う。</b>
 * `getBoundingClientRect` は `transform: scale` の影響を受けるので、
 * 拡大縮小が掛かった瞬間から嘘の数を返し続ける。</p>
 *
 * <p>⚠️ <b>項目は常に全部マウントしたままにして、はみ出た分だけ視覚的に隠すこと</b>
 * （`visibility` 相当。`display:none` にしない）。消すと幅が変わり、
 * 幅が変わると個数が変わり、隠す⇄戻すの振動になる。箱が残っていれば
 * 右端の座標が個数に依存しないので、この帰還ループが原理的に起きない。</p>
 */
export function useTrackFit(itemCount: number) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [count, setCount] = useState(0);

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const base = track.offsetLeft;
    const edges: number[] = [];
    for (const node of Array.from(track.children)) {
      const el = node as HTMLElement;
      // 区切り線などの装飾も幅を食うので、data 属性で明示された項目だけでなく
      // 全部の右端を見る必要がある。ただし「何個目まで出すか」は項目の数で数えたいので、
      // 項目には data-nav-item を付けてもらい、それ以外は幅にだけ効かせる。
      if (el.dataset.navItem === undefined) continue;
      edges.push(el.offsetLeft + el.offsetWidth - base);
    }
    setCount(planInlineCount({ edges, avail: track.clientWidth }));
  }, []);

  // paint 前に確定させてちらつきを防ぐ
  useLayoutEffect(() => { measure(); }, [measure, itemCount]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    // 容器の幅だけでなく各項目の幅も観測する（フォントが後から差し替わると項目だけ太る）
    const ro = new ResizeObserver(() => measure());
    ro.observe(track);
    for (const node of Array.from(track.children)) ro.observe(node as HTMLElement);

    const mo = new MutationObserver(() => measure());
    mo.observe(track, { childList: true, subtree: true });

    // 日本語フォントは読み込みが遅れることがあり、その瞬間に項目の幅が変わる
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    fonts?.ready?.then(() => measure()).catch(() => {});

    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure, itemCount]);

  return { trackRef, count, remeasure: measure };
}
