/**
 * 第 10 版 PC 開単レイアウト（大王 2026-10-05 採用・範囲は開単 PC のレイアウトのみ）:
 * 「取引区分・支払方法・現在の向き」を客のカードの<b>上</b>の交易条に出すか、
 * 従来どおりカードの中（手機は右上の絶対配置）に置くかの判断。JSX に埋めない。
 *
 * 手機を従来のままにするのは、`order-entry.css` の 174px の予算（`slipTypeMobileFit.guard`）と
 * 右上の絶対配置がそのまま効き続けるため。
 */
export function tradeStripAtTop(isMobile: boolean): boolean {
  return !isMobile;
}
