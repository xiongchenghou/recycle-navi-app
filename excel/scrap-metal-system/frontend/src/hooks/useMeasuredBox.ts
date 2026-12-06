import { useCallback, useState } from 'react';

/** 測れた箱の内寸（px）。まだ測れていなければ null。 */
export interface MeasuredBox {
  width: number;
  height: number;
}

/**
 * 器の実寸を測り続ける（受付 iPad の「一屏契約」の土台・2026-09-17）。
 *
 * <h2>🔴 なぜ窓の resize を聴かないのか</h2>
 *
 * <p>この画面で器の大きさが変わる場面は<b>窓の大きさが変わる場面より多い</b>:
 * 端末の回転・ソフトキーボードの出入り・言語切替で文が 1 行増える・
 * 明細が後から届く。どれも <code>window.resize</code> を出さない。
 * さらに予覧面板（Browser pane）は寸法を変えても resize を<b>1 回も</b>発火しない
 * （記憶: `browser-pane-resize-does-not-fire-events`）。だから
 * <b>器そのものを ResizeObserver で見る</b>。</p>
 *
 * <h2>🔴 なぜ callback ref なのか</h2>
 *
 * <p>測る相手は<b>条件つきで現れる器</b>（証件の頁・署名の頁）。
 * <code>useRef</code> + <code>useEffect</code> だと、器がまだ無い回で観測が素通りし、
 * その後は誰も観測し直さないので<b>永久に測れない</b>（同じ記憶）。</p>
 *
 * <p>⚠️ 返す値は<b>丸めた px が変わったときだけ</b>差し替える。小数のゆらぎで
 * 毎フレーム新しい物体を返すと、それを依存に持つ計算が止まらなくなる。</p>
 */
export function useMeasuredBox(): [(el: HTMLElement | null) => void, MeasuredBox | null] {
  const [box, setBox] = useState<MeasuredBox | null>(null);

  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setBox((prev) =>
        prev
          && Math.round(prev.width) === Math.round(r.width)
          && Math.round(prev.height) === Math.round(r.height)
          ? prev
          : { width: r.width, height: r.height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
  }, []);

  return [ref, box];
}
