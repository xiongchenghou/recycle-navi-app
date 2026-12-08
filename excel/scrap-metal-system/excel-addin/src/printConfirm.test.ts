import { describe, expect, it } from 'vitest';
import { PRINT_CONFIRM, handOver } from './printConfirm';

describe('「印刷は成功しましたか？」の大きな数字（Web の PrintResultDialog と同じ言い分け）', () => {
  it('現金の買取は「お客様へお渡しする現金」', () => {
    expect(handOver({ slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 3855 })).toEqual({ label: 'お客様へお渡しする現金', amount: 3855, total: 3855, stamp: false });
  });
  it('5 万円ちょうどから印紙代 ¥200 を引いた額を渡す', () => {
    expect(handOver({ slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 49995 }).stamp).toBe(false);
    expect(handOver({ slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 50000 })).toEqual({ label: 'お支払額', amount: 49800, total: 50000, stamp: true });
  });
  it('月結・振込の買取は「伝票の合計金額」（その場で現金を渡さない）', () => {
    for (const s of [
      { slipType: 'PURCHASE' as const, paymentMethod: 'MONTHLY' as const, totalAmount: 80000 },
      { slipType: 'PURCHASE' as const, paymentMethod: 'TRANSFER' as const, totalAmount: 80000 },
    ]) expect(handOver(s)).toEqual({ label: '伝票の合計金額', amount: 80000, total: 80000, stamp: false });
  });
  it('販売は「今回の販売・税込金額」', () => {
    expect(handOver({ slipType: 'SALE', paymentMethod: 'CASH', totalAmount: 80000 })).toEqual({ label: '今回の販売・税込金額', amount: 80000, total: 80000, stamp: false });
  });
  it('文言は Web と同じ（i18n/locales/ja-JP.ts 1773/1776/1775/1777/1779/1819）', () => {
    expect(PRINT_CONFIRM).toEqual({
      title: '印刷は成功しましたか？',
      ok: '印刷成功', again: '再印刷', skip: '印刷せずに閉じる',
      stamp: '印紙代 ¥200 を受け取ってから支払ってください',
      foot: 'この確認は紙が出たかどうかのもので、支払済みを意味しません。',
    });
  });
});
