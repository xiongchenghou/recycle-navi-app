import type { Slip } from '../types';

/**
 * 印刷結果の確認画面が見る伝票（印紙代の案内・FIRST/REPRINT の記録・支払区分の既定）。
 *
 * 一覧に居ればそちら（最新）。居なければ印刷を始めた時点の控え —— 区分訂正で一覧の絞り込みから
 * 外れた直後に再印刷すると一覧には居ないので、一覧だけを見ると 5 万円以上の仕入でも
 * 印紙代の案内が消える（Codex 査読 #333）。控えは同じ伝票のときだけ使う。
 */
export function printConfirmTarget(
  listed: readonly Slip[],
  printingId: number | null,
  snapshot: Slip | null,
): Slip | undefined {
  if (printingId === null) return undefined;
  return listed.find((s) => s.id === printingId)
    ?? (snapshot?.id === printingId ? snapshot : undefined);
}
