import { useEffect, type RefObject } from 'react';
import { pinShadowVisible } from '../utils/slipPinnedColumns';

/**
 * 横に巻く器へ `data-pin-shadow` を付け外しする（金額の左の影・utils/slipPinnedColumns.ts）。
 *
 * <p>⚠️ state にしない。巻くたびに 1 万行の SlipForm を描き直すことになる。
 * DOM の属性だけを書き、見た目は CSS が持つ（影は box-shadow なので他は動かない・裁定 111）。</p>
 *
 * <p>`mounted`: 器が描かれているか（伝票の読み込み前は器が無い。true になった時に付け直す）。</p>
 */
export function usePinShadow(ref: RefObject<HTMLElement | null>, mounted: boolean): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const on = pinShadowVisible(el.scrollLeft, el.clientWidth, el.scrollWidth);
      if (on) el.setAttribute('data-pin-shadow', '');
      else el.removeAttribute('data-pin-shadow');
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    // 器の幅・表の幅（字号の段・金額の桁で伸びる）のどちらが変わっても測り直す
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    const table = el.querySelector('table');
    if (table && table !== el.firstElementChild) ro?.observe(table);
    return () => {
      el.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [ref, mounted]);
}
