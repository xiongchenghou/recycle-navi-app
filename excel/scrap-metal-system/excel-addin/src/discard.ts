/**
 * 入力中の伝票を捨てる前の確認（統括窗 11-18「新しい伝票で黙って丢单」の修正）。
 * 前は「3 秒以内に 2 回押す」で、1 回目は下に 1 行出るだけ。しかも名前と品目しか見ていなかったので、
 * 車号だけ・備考だけ・大秤の読みだけの伝票は 1 回で消えていた。
 * いまは Web の TabCloseDialog で「保存せずに閉じる／キャンセル」を選ぶ（Office の窓では confirm() が出ないことがある）。
 */
import { inLedger, isBlankLine, type Draft } from './model';

/** 聞くのは標签の × だけ（「新しい伝票」と Esc は打ちかけを標签・本機に残すので聞かない・tabs.ts）。箱は Web の TabCloseDialog（B2） */
export type DiscardKind = 'tab';

/** 消すと戻らない入力があるか（台帳に入った伝票は消えないので聞かない）。takes = この伝票で取った大秤の読みの数 */
export function hasUnsavedInput(d: Draft, takes: number): boolean {
  if (inLedger(d)) return false;
  return d.customerName.trim() !== '' || d.plateNo.trim() !== '' || !!d.remarks?.trim()
    || d.lines.some((l) => !isBlankLine(l)) || takes > 0;
}
