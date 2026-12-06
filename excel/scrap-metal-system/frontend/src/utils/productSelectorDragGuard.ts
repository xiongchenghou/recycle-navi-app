/**
 * 商品選択の札を「マウスで掴んだ」とみなすか（裁定 201〔仮番〕第 2 期 ⑦ drag-guard・大王 2026-11-06 批）。
 *
 * <ul>
 *   <li>押してから {@link CLICK_GRACE_MS} 未満の間は、{@link CLICK_SLOP_PX} 以内の揺れを<b>点選</b>として扱う
 *       （高峰の手忙しい点選で 4px 滑っただけで掴んでしまい、選ぶ一押しが吞まれる・札が黙って動くのを防ぐ）</li>
 *   <li>それより長く押していれば、{@link DRAG_START_PX} を超えて動いたら掴む（本当に動かしたい手の感触は変えない）</li>
 *   <li>速く大きく動かした（{@link CLICK_SLOP_PX} 超）なら、時間に関係なく掴む</li>
 * </ul>
 * 触屏は別の規則（長押し）なので、ここはマウスだけ。
 */
export const DRAG_START_PX = 8;
export const CLICK_SLOP_PX = 16;
export const CLICK_GRACE_MS = 180;

/** 押した所から `distPx` 動き、押してから `elapsedMs` 経った。掴み始めるなら true */
export function shouldStartMouseDrag(distPx: number, elapsedMs: number): boolean {
  if (!(distPx > DRAG_START_PX)) return false;
  if (elapsedMs < CLICK_GRACE_MS) return distPx > CLICK_SLOP_PX;
  return true;
}
