/**
 * 完了の面に何を出すか（/evolve OCR 受付 v2 G4）。
 *
 * <p>名前も金額も出さない —— 次の客が後ろに立っている。出すのは「この後どうなるか」だけ:
 * 伝票は係員から・代金は係員から（販売・月結・振込は伝票だけ。来ない現金の話をしない）。
 * 今回 携帯の鍵盤で番号を打った客（＝初めての客）にだけ「次回からは、もっと早く終わります」を 1 行。</p>
 */
import type { CounterDrinkPay } from './counterDrinkPerk';

export type CounterDoneCard = 'slip' | 'payment';
export interface CounterDoneView { cards: CounterDoneCard[]; nextTimeHint: boolean }

export function counterDoneView(input: { sale: boolean; keyedPhone: boolean; pay: CounterDrinkPay }): CounterDoneView {
  if (input.sale) return { cards: ['slip'], nextTimeHint: false };
  return { cards: input.pay === 'CASH' ? ['slip', 'payment'] : ['slip'], nextTimeHint: input.keyedPhone };
}
