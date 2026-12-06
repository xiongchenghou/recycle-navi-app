import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { Slip } from '../types';
import { applyIdNameToSlip } from './idDocumentNameToSlip';

const slip: Slip = {
  id: 1, slipNo: 90037, transactionDate: '2026-09-16T09:00:00+09:00',
  customerName: '田村', plateNo: '247', region: '', operatorName: '担当', remarks: '',
  printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 0, totalAmount: 0,
  taxAmount: 0, slipType: 'PURCHASE', status: 'SAVED', paymentMethod: 'CASH', items: [],
};

describe('証明書の氏名を氏名欄へ入れる（客・車牌詳細・検索を触らない）', () => {
  beforeEach(() => useSlipTabStore.setState({ tabs: [], activeTabId: undefined }));

  it('🔴 客が選ばれ、本次の車牌詳細がある伝票でも、customerName だけが変わる', () => {
    const store = useSlipTabStore.getState();
    store.addTabFromSlip(slip);
    const tabId = useSlipTabStore.getState().tabs[0].id;
    store.updateTabFields(tabId, { customerId: 55, pendingPlateRegion: '横浜', pendingPlateClass: '300', pendingPlateKana: 'あ' });
    expect(applyIdNameToSlip(useSlipTabStore.getState().updateTabFields, tabId, ' 田村 弘己 ')).toBe(true);
    const tab = useSlipTabStore.getState().tabs[0];
    expect(tab.customerName).toBe('田村 弘己');
    expect(tab.customerId).toBe(55);
    expect([tab.pendingPlateRegion, tab.pendingPlateClass, tab.pendingPlateKana]).toEqual(['横浜', '300', 'あ']);
  });

  it('空の氏名は何も書かない', () => {
    const update = vi.fn();
    expect(applyIdNameToSlip(update, 't', '  ')).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
