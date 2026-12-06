import { describe, expect, it } from 'vitest';
import { displayEntryPaymentMethod, paymentDefaultQuestion, resolveCustomerSelectionPaymentMethod, resolvePlateSwitchPaymentMethod } from './entryPayment';

/**
 * 付款方式の既定値は「拿不准のときだけ、操作員に一度だけ聞く」（Q-20261008-18 修訂・大王 10-08
 * 「拿不准的在页面上弹出让我判断…判断一次就行了」）。拿不准＝档案が月結 or 履歴に月結があり、まだ判断していない客。
 * 判断前の本単は現金（月結を勝手に選ばない）。判断後は档案の値が既定。操作員が手で押した選択は守る。
 */
type Cust = Parameters<typeof paymentDefaultQuestion>[1];
const cust = (over: Partial<NonNullable<Cust>> = {}): NonNullable<Cust> => ({ defaultPaymentMethod: null, hasMonthlyHistory: false, paymentDefaultConfirmed: false, ...over });

describe('「拿不准」の判定（聞くのは一度だけ）', () => {
  it('🔴 档案が月結で未判断 → 聞く', () => {
    expect(paymentDefaultQuestion('PURCHASE', cust({ defaultPaymentMethod: 'MONTHLY' }))).toBe(true);
  });
  it('🔴 档案は空／現金でも履歴に月結があり未判断 → 聞く', () => {
    expect(paymentDefaultQuestion('PURCHASE', cust({ hasMonthlyHistory: true }))).toBe(true);
    expect(paymentDefaultQuestion('PURCHASE', cust({ defaultPaymentMethod: 'CASH', hasMonthlyHistory: true }))).toBe(true);
  });
  it('🔴 判断済みは二度と聞かない（档案が月結でも履歴に月結があっても）', () => {
    expect(paymentDefaultQuestion('PURCHASE', cust({ defaultPaymentMethod: 'MONTHLY', hasMonthlyHistory: true, paymentDefaultConfirmed: true }))).toBe(false);
  });
  it('🔴 档案が空・履歴に月結なしの公司／新客は聞かない（現金のまま・提醒なし）', () => {
    expect(paymentDefaultQuestion('PURCHASE', cust())).toBe(false);
    expect(paymentDefaultQuestion('PURCHASE', cust({ defaultPaymentMethod: 'CASH' }))).toBe(false);
    expect(paymentDefaultQuestion('PURCHASE', undefined)).toBe(false);
  });
  it('🔴 販売は聞かない。判断済みかが分からない（未取得）ときも聞かない（同じ客に何度も出さない）', () => {
    expect(paymentDefaultQuestion('SALE', cust({ defaultPaymentMethod: 'MONTHLY' }))).toBe(false);
    expect(paymentDefaultQuestion('PURCHASE', cust({ defaultPaymentMethod: 'MONTHLY', paymentDefaultConfirmed: undefined }))).toBe(false);
  });
});

describe('客を選んだときの付款方式の既定値', () => {
  const pick = (customer: Cust, current: Parameters<typeof resolveCustomerSelectionPaymentMethod>[1] = {}, slip: 'PURCHASE' | 'SALE' = 'PURCHASE') =>
    resolveCustomerSelectionPaymentMethod(slip, current, customer);

  it('🔴 未判断の客は、档案が月結でも本単は現金（月結を勝手に選ばない）', () => {
    expect(pick(cust({ defaultPaymentMethod: 'MONTHLY' }))).toBe('CASH');
    expect(pick(cust({ hasMonthlyHistory: true }))).toBe('CASH');
  });
  it('🔴 判断済みで档案が月結 → 月結が既定。判断済みで档案が現金／空 → 現金', () => {
    expect(pick(cust({ defaultPaymentMethod: 'MONTHLY', paymentDefaultConfirmed: true }))).toBe('MONTHLY');
    expect(pick(cust({ defaultPaymentMethod: 'CASH', paymentDefaultConfirmed: true }))).toBe('CASH');
    expect(pick(cust({ paymentDefaultConfirmed: true }))).toBe('CASH');
  });
  it('🔴 前の客の月結既定のあと、判断済み現金の客へ替えたら現金へ戻る（既定は客ごとに決まり直す）', () => {
    expect(pick(cust({ defaultPaymentMethod: 'CASH', paymentDefaultConfirmed: true }), { slipType: 'PURCHASE', paymentMethod: 'MONTHLY' })).toBe('CASH');
  });
  it.each(['CASH', 'MONTHLY', 'TRANSFER', 'PAY_LATER'] as const)('🔴 操作員が手で押した付款方式（%s）は、客を選び直しても変えない', method => {
    expect(pick(cust({ defaultPaymentMethod: 'MONTHLY', paymentDefaultConfirmed: true }), { slipType: 'PURCHASE', paymentMethod: method, paymentMethodPicked: true })).toBe(method);
    expect(pick(cust(), { slipType: 'PURCHASE', paymentMethod: method, paymentMethodPicked: true })).toBe(method);
  });
  it('日後払い・振込は旗が無くても（旧い下書きなど）既定値で動かさない', () => {
    expect(pick(cust({ defaultPaymentMethod: 'MONTHLY', paymentDefaultConfirmed: true }), { slipType: 'PURCHASE', paymentMethod: 'PAY_LATER' })).toBe('PAY_LATER');
    expect(pick(cust(), { slipType: 'PURCHASE', paymentMethod: 'TRANSFER' })).toBe('TRANSFER');
  });
  it('🔴 販売は現金のまま（月結の客でも月結に引かれない）。販売の銀行振込を新しい収購に持ち込まない', () => {
    expect(pick(cust({ defaultPaymentMethod: 'MONTHLY', paymentDefaultConfirmed: true }), {}, 'SALE')).toBe('CASH');
    expect(pick(cust(), { slipType: 'SALE', paymentMethod: 'TRANSFER', paymentMethodPicked: true })).toBe('CASH');
  });
  it('客の情報が無い（新客・未取得）→ 現金。画面は販売のとき銀行振込を表示する', () => {
    expect(pick(undefined)).toBe('CASH');
    expect(displayEntryPaymentMethod('SALE', 'CASH')).toBe('TRANSFER');
    expect(displayEntryPaymentMethod('PURCHASE', 'CASH')).toBe('CASH');
  });
});

describe('車号を打ち替えて別の客へ移るとき（大王 2026-11-06 問答卡 A・裁定 17・213②）', () => {
  it('🔴 前の客の月結・振込・日後払いを持ち込まない', () => {
    for (const paymentMethod of ['MONTHLY', 'TRANSFER', 'PAY_LATER'] as const) {
      expect(resolvePlateSwitchPaymentMethod('PURCHASE', { slipType: 'PURCHASE', paymentMethod, paymentMethodPicked: true } as never, cust())).toBe('CASH');
      expect(resolvePlateSwitchPaymentMethod('PURCHASE', { slipType: 'PURCHASE', paymentMethod } as never, cust())).toBe('CASH');
    }
  });
  it('移った先が判断済みの月結の客なら、その客の既定どおり。手で押した印があれば現金のまま', () => {
    const monthly = cust({ defaultPaymentMethod: 'MONTHLY', paymentDefaultConfirmed: true });
    expect(resolvePlateSwitchPaymentMethod('PURCHASE', { slipType: 'PURCHASE' }, monthly)).toBe('MONTHLY');
    expect(resolvePlateSwitchPaymentMethod('PURCHASE', { slipType: 'PURCHASE', paymentMethodPicked: true }, monthly)).toBe('CASH');
  });
  it('販売は現金の内部値のまま', () => {
    expect(resolvePlateSwitchPaymentMethod('SALE', { slipType: 'SALE' }, cust())).toBe('CASH');
  });
});
