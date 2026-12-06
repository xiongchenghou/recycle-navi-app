/**
 * 「左ボタンを押したまま別のセルへ動かす」と矩形選択へ入る判断（純関数）。
 *
 * <h2>なぜ純関数か</h2>
 * 明細のセルは入力欄で、ここで間違えると「点一下で選択になって編集できない」か
 * 「入力欄の中で文字を選べない」のどちらかになる。描画テストだけでは守れないので判断を切り出して釘を刺す。
 *
 * <h2>規則（Excel と同じ）</h2>
 * - 押した場所が選べるセルでなければ始まらない
 * - **起点のセルの外へ出たとき**だけ矩形選択へ入る。同じセルの中で動かす＝文字選択のまま
 * - 手が少し震えただけ（境目の 1px）で入らないよう、最小の移動量も要る
 * - マウスだけ。ペン・タッチはスクロール／署名を吞まないよう始めない
 */

export interface PressPoint { x: number; y: number }

/** 起点から何 px 動いたら「掴んだ」とみなすか（境目での手の震えを除く） */
export const DRAG_RANGE_MIN_PX = 4;

export function isPlainLeftMouse(e: { button: number; pointerType?: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  if (e.button !== 0) return false;
  if ((e.pointerType ?? 'mouse') !== 'mouse') return false;       // ペン・タッチは始めない
  return !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;    // 修飾キー付きは別の手勢（Shift+点／Alt+拖／Ctrl+点）
}

export function shouldEnterRange<C>(args: {
  pressCell: C | null;
  cellUnderPointer: C | null;
  press: PressPoint;
  point: PressPoint;
  same: (a: C, b: C) => boolean;
  minPx?: number;
}): boolean {
  const { pressCell, cellUnderPointer, press, point, same, minPx = DRAG_RANGE_MIN_PX } = args;
  if (!pressCell || !cellUnderPointer) return false;
  if (same(pressCell, cellUnderPointer)) return false;            // 起点セルの中＝文字選択のまま
  return Math.hypot(point.x - press.x, point.y - press.y) >= minPx;
}
