import type { PaymentMethod } from './payables';

/** 付款方式の既定値に使う客の材料（候補・詳細の DTO から） */
export interface PaymentDefaultCustomer {
  defaultPaymentMethod?: string | null;
  hasMonthlyHistory?: boolean | null;
  paymentDefaultConfirmed?: boolean | null;
}

/**
 * 「拿不准」＝収購単で客を選んだとき、档案が月結 or 履歴に月結があり、まだ判断していない客（Q-20261008-18 修訂・大王 10-08）。
 * 聞くのは<b>一度だけ</b>。判断済みかが分からない（未取得）ときは聞かない（同じ客に何度も出さないため）。販売は聞かない。
 */
export function paymentDefaultQuestion(slipType: 'PURCHASE' | 'SALE', customer?: PaymentDefaultCustomer | null): boolean {
  if (slipType === 'SALE' || !customer) return false;
  if (customer.paymentDefaultConfirmed !== false) return false;
  return customer.defaultPaymentMethod === 'MONTHLY' || customer.hasMonthlyHistory === true;
}

/**
 * 客を選んだときの付款方式。判断前の本単は現金（月結を勝手に選ばない）。判断済みで档案が月結なら月結が既定。
 * 操作員がこの来店で手で押した選択（`paymentMethodPicked`）・日後払い・振込は守る。販売は現金のまま。
 */
export function resolveCustomerSelectionPaymentMethod(nextSlipType: 'PURCHASE' | 'SALE', current: {
  slipType?: 'PURCHASE' | 'SALE'; paymentMethod?: PaymentMethod | null; paymentMethodPicked?: boolean;
}, customer?: PaymentDefaultCustomer | null): PaymentMethod {
  // SALE never submits this internal placeholder; the backend owns its transfer settlement.
  if (nextSlipType === 'SALE' || current.slipType === 'SALE') return 'CASH';
  if (current.paymentMethodPicked && current.paymentMethod) return current.paymentMethod;
  if (current.paymentMethod === 'PAY_LATER' || current.paymentMethod === 'TRANSFER') return current.paymentMethod;
  return customer?.paymentDefaultConfirmed === true && customer.defaultPaymentMethod === 'MONTHLY' ? 'MONTHLY' : 'CASH';
}

/**
 * 車号を打ち替えた後で別の客へ移るときの付款方式。前の客の月結・振込・日後払いは持ち込まず、新しい客を現金から選んだのと同じに扱う
 * （判断済みで档案が月結の客なら既定どおり月結。操作員が手で押していた印があれば現金のまま）。
 */
export function resolvePlateSwitchPaymentMethod(nextSlipType: 'PURCHASE' | 'SALE', current: {
  slipType?: 'PURCHASE' | 'SALE'; paymentMethodPicked?: boolean;
}, customer?: PaymentDefaultCustomer | null): PaymentMethod {
  return resolveCustomerSelectionPaymentMethod(nextSlipType, { ...current, paymentMethod: 'CASH' }, customer);
}

/** Show the actual sale contract instead of the non-submitted CASH placeholder. */
export function displayEntryPaymentMethod(slipType?: 'PURCHASE' | 'SALE', paymentMethod?: PaymentMethod | null): PaymentMethod {
  return slipType === 'SALE' ? 'TRANSFER' : paymentMethod ?? 'CASH';
}
