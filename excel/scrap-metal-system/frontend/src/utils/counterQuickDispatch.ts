import type { SlipFormItem, SlipTabState } from '../types';
import type { QuickVerificationItem } from '../api/counterVisit';

/** 商品未確定の行も落とさない。分類不明は後端で PENDING として止める。 */
export function quickVerificationItems(items: SlipFormItem[]): QuickVerificationItem[] {
  return items.filter(row => row.productId != null || row.productName.trim() !== '' || row.amount.trim() !== '')
    .map(row => {
      const amount = Number(row.amount);
      const valid = row.amount.trim() !== '' && Number.isSafeInteger(amount) && amount >= 0;
      return { productId: valid ? row.productId ?? 0 : 0, amount: valid ? amount : 0 };
    });
}

/** 確認窓で控えた今回の車・会社・明細。途中変更された窓から受付を出さない。 */
export function quickDispatchContext(tab: SlipTabState, selectionEpoch: number): string {
  return JSON.stringify({ selectionEpoch, customerId: tab.customerId, customerName: tab.customerName,
    counterResetAt: tab.counterResetAt, plateNo: tab.plateNo, region: tab.region,
    plateRegion: tab.pendingPlateRegion, plateClass: tab.pendingPlateClass, plateKana: tab.pendingPlateKana,
    items: tab.items, totalAmount: tab.totalAmount, remarks: tab.remarks, slipType: tab.slipType,
    savedSlipId: tab.savedSlipId, slipStatus: tab.slipStatus });
}
