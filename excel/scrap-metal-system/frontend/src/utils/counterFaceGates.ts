/**
 * 受付 iPad の小さな出し分け（#1611 の A 審査 F1・F7・F9 の宿題）。JSX に条件を書かず、ここで試験に守らせる（並行窓口の作法 ⑦）。
 */

/** F1: 電話の欄の「電話が無い方は係員へ」の一句は、電話を必須にした受付（strict）だけ。必須でない受付で出すと客が止まる */
export function phoneEmptyNoteShown(strict: boolean): boolean {
  return strict;
}

/** F7: 押せない釦を押したとき 1 秒だけ濃くする合図は、処理中（busy）には出さない（処理中の灰色は「待って」であって「足りない」ではない） */
export function blockedPressFlashArmed(disabled: boolean, busy: boolean): boolean {
  return disabled && !busy;
}

/** F9: 確認頁の挨拶「おかえり」は、いまの受付の答えだけ使う。受付が替わった直後は null（初めての句）—— 前の客の答えを次の客へ渡さない */
export function greetReturningFor(
  state: { sessionId: string | null; value: boolean | null },
  sessionId: string | null | undefined,
): boolean | null {
  return state.sessionId != null && sessionId != null && state.sessionId === sessionId ? state.value : null;
}
