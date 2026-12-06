import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const slipFormSrc = readFileSync(new URL('../components/SlipForm.tsx', import.meta.url), 'utf8');

/** 付款方式の既定値（Q-20261008-18）の配線。判断本体は utils/entryPayment（用例あり）。ここは「画面がそれを使っている」だけを固定する。 */
describe('付款方式の既定値の配線', () => {
  it('客を選ぶと、客の材料（档案・履歴の月結・判断済み）を渡して既定を決め、拿不准の客だけ「聞く」印を付ける', () => {
    expect(slipFormSrc).toContain('resolveCustomerSelectionPaymentMethod(nextSlipType, live, c)');
    expect(slipFormSrc).toContain('paymentDefaultAsk: paymentDefaultQuestion(nextSlipType, c)');
  });
  it('操作員が付款方式の釦を押したら「手で押した」印を付ける（客を選び直しても守る）', () => {
    expect(slipFormSrc).toContain("updateFields(tabId, { paymentMethod: m, paymentMethodPicked: true })");
  });
  it('客の主档の既定を知らせる提醒条（C04）は付けない', () => {
    expect(slipFormSrc).not.toContain('PaymentMethodReminder');
  });
});
