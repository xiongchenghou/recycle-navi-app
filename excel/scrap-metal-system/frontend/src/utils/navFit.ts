/**
 * 「横バーに何個入るか」の算術だけ。DOM に一切触れない。
 *
 * <p><b>この関数は「溢れない」ことの根拠ではない。</b> 溢れないのは CSS の構造
 * （項目トラックが `min-w-0 overflow-hidden` の唯一の伸縮子で、逃げ道と固定要素はその外）
 * が保証する。ここが決めるのは<b>何個「見せる」か</b>だけ。
 * だから、ここが外れても壊れるのは見た目の余白であって、重なりではない。</p>
 *
 * <p>⚠️ <b>採寸できない環境では 0 を返す</b>（＝全部「その他」へ倒す）。
 * jsdom には配置エンジンが無く `getBoundingClientRect` も `offsetWidth` も全部 0 を返すので、
 * これを例外ではなく<b>仕様の 1 分岐</b>として書き下ろす。こうすると
 * 「測れない」を描画テストで断言でき、`avail > 0` の番人を外せば必ず赤くなる。</p>
 */

/** 端数と副画素で 1 個ぶん食い込むのを避けるための余白 */
export const FIT_SAFETY_PX = 4;

export interface FitInput {
  /**
   * 各項目の右端。トラックの左端からの相対 px。
   *
   * ⚠️ <b>`offsetLeft`/`offsetWidth`（配置値）で採ること。</b>
   * `getBoundingClientRect` は `transform: scale` の影響を受けるので、
   * 拡大縮小が掛かった瞬間から嘘の数を返し続ける。
   */
  edges: readonly number[];
  /**
   * 項目が使える幅。
   *
   * ⚠️ <b>トラック要素そのものを測る</b>（`track.clientWidth`）。
   * 「バー全体 − 予約幅」で出すと、ロゴ・CTA・区切り・右コントロールを引き忘れる。
   * その差は実測で 500px 級あり、<b>切られて見えず「その他」にも居ない
   * ＝どこからも到達できない項目</b>を作る。今より悪い。
   */
  avail: number;
}

/**
 * 先頭から連続で収まる個数を返す。
 *
 * <p>怪しい入力（未採寸・非有限・0以下・右端が単調増加でない）は<b>全部 0</b>。
 * 「たぶんこのくらい」で多めに出すと到達できない項目が生まれるので、迷ったら少なく出す。</p>
 */
export function planInlineCount({ edges, avail }: FitInput): number {
  if (!Number.isFinite(avail) || avail <= 0) return 0;
  if (!edges || edges.length === 0) return 0;

  const budget = avail - FIT_SAFETY_PX;
  let n = 0;
  let prev = 0;
  for (const edge of edges) {
    // 未採寸（0）・負・NaN・並びの逆転はどれも「測れていない」印
    if (!Number.isFinite(edge) || edge <= 0 || edge <= prev) return 0;
    if (edge > budget) break;
    prev = edge;
    n++;
  }
  return n;
}
