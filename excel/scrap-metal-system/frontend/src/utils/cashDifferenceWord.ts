/**
 * 現金日結の差額（実測 − 理論）を言葉にする（大王 2026-09-27 09:0x）。
 *
 * <p>大王:「按理说应该是 0…多几块钱就说明我可能少找客人钱了，少了 5 块钱就说明可能多找客人钱了。
 * 现在用正数跟负数表示，我有时候会懵」—— 符号つきの数字（数学の表現）は残し、その横に括弧で
 * 「本来は 0・いま多い／少ない・何が起きたかもしれないか」を添える。</p>
 *
 * <p>判断はここだけ。色で分けるが色だけに頼らない（記号 ▲ ▼ ✓ と文で言う）。</p>
 */
export type CashDiffTone = 'match' | 'over' | 'short';

export interface CashDiffWord {
  tone: CashDiffTone;
  /** 括弧の中の文の i18n キー */
  key: 'dailySettlement.verify.explain.match' | 'dailySettlement.verify.explain.over' | 'dailySettlement.verify.explain.short';
  /** 差の絶対値（円）。match は 0 */
  amount: number;
  /** 色だけに頼らないための記号 */
  mark: '✓' | '▲' | '▼';
}

export function cashDifferenceWord(difference: number): CashDiffWord {
  if (difference === 0) return { tone: 'match', key: 'dailySettlement.verify.explain.match', amount: 0, mark: '✓' };
  if (difference > 0) return { tone: 'over', key: 'dailySettlement.verify.explain.over', amount: difference, mark: '▲' };
  return { tone: 'short', key: 'dailySettlement.verify.explain.short', amount: -difference, mark: '▼' };
}
