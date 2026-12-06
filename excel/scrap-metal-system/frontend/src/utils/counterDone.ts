/**
 * 完了の面に何を出すか（/evolve OCR 受付 v2 G4）。
 *
 * <p>名前も金額も出さない —— 次の客が後ろに立っている。出すのは「この後どうなるか」だけ:
 * 伝票は係員から・代金は係員から（販売は伝票だけ。代金の話をしない）。
 * 今回 携帯の鍵盤で番号を打った客（＝初めての客）にだけ「次回は証明書を置くだけ」を 1 行。</p>
 */
export type CounterDoneCard = 'slip' | 'payment';
export interface CounterDoneView { cards: CounterDoneCard[]; nextTimeHint: boolean }

export function counterDoneView(input: { sale: boolean; keyedPhone: boolean }): CounterDoneView {
  if (input.sale) return { cards: ['slip'], nextTimeHint: false };
  return { cards: ['slip', 'payment'], nextTimeHint: input.keyedPhone };
}
