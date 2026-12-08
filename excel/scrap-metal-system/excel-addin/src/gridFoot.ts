/**
 * 品目表の最後の「合計」行（Web SlipForm の entry-form__total-row と同じ: 総重量・正味・金額を各列の真下に）。
 * 数えるのは伝票に入る行だけ（isSlipLine）＝右の合計・台帳と同じ母数。空行・単価なしの行は入れない。
 */
import { computeLine, isSlipLine, type Draft } from './model';

export function footTotals(d: Draft): { gross: number; net: number; amount: number } {
  let gross = 0, net = 0, amount = 0;
  for (const l of d.lines) {
    if (!isSlipLine(l)) continue;
    const c = computeLine(l, d.slipType);
    gross += l.gross; net += c.netWeight; amount += c.amount;
  }
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return { gross: r2(gross), net: r2(net), amount };
}
