import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipTabState } from '../types';
import { quickDispatchContext, quickVerificationItems } from './counterQuickDispatch';
describe('快速の今回資料', () => {
  it('空行だけ除き未確定品目を残して後端判断に委ねる', () => {
    expect(quickVerificationItems([emptySlipFormItem(), { ...emptySlipFormItem(), productName: '未確定', amount: '1' },
      { ...emptySlipFormItem(), productId: 7, productName: '鉄', amount: '5000' }])).toEqual([{ productId: 0, amount: 1 }, { productId: 7, amount: 5000 }]);
  });
  it('不正な金額を有効な確定明細と見なさない', () => {
    expect(quickVerificationItems([{ ...emptySlipFormItem(), productId: 7, productName: '鉄', amount: 'oops' }])).toEqual([{ productId: 0, amount: 0 }]);
  });
  it('同じ会社でも車・明細・reset・選択epochが変われば確認窓を失効させる', () => {
    const tab = { customerId: 38, customerName: 'テスト会社', plateNo: '1847', items: [emptySlipFormItem()], totalAmount: 0 } as SlipTabState;
    const context = quickDispatchContext(tab, 1);
    expect(quickDispatchContext({ ...tab }, 1)).toBe(context);
    for (const changed of [{ ...tab, plateNo: '2367' }, { ...tab, totalAmount: 5000 }, { ...tab, counterResetAt: 1 }]) expect(quickDispatchContext(changed, 1)).not.toBe(context);
    expect(quickDispatchContext(tab, 2)).not.toBe(context);
  });
});
