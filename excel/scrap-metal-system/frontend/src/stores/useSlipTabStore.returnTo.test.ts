import { describe, it, expect, beforeEach } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import type { Slip } from '../types';

const slip: Slip = {
  id: 1, slipNo: 90037, transactionDate: '2026-09-16T09:00:00+09:00',
  customerName: '田中商店', plateNo: '1234', region: '', operatorName: '担当', remarks: '',
  printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 100, totalAmount: 30000,
  taxAmount: 2727, slipType: 'PURCHASE', status: 'SAVED', paymentMethod: 'CASH', items: [],
};

describe('タブが持つ帰り道', () => {
  beforeEach(() => useSlipTabStore.setState({ tabs: [], activeTabId: undefined }));

  it('新しく開くタブに入る', () => {
    useSlipTabStore.getState().addTabFromSlip(slip, { returnTo: '/history?q=90037' });
    expect(useSlipTabStore.getState().tabs[0].returnTo).toBe('/history?q=90037');
  });

  it('渡さなければ null（開単画面から普通に開いたタブ）', () => {
    useSlipTabStore.getState().addTabFromSlip(slip);
    expect(useSlipTabStore.getState().tabs[0].returnTo).toBeNull();
  });

  it('🔴 既に開いているタブへ切り替えたときも、いま来た画面で上書きする', () => {
    const store = useSlipTabStore.getState();
    store.addTabFromSlip(slip, { returnTo: '/history?q=90037' });
    // 別の絞り込みの一覧から同じ伝票をもう一度開いた
    const result = useSlipTabStore.getState().addTabFromSlip(slip, { returnTo: '/history?q=90037&from=elsewhere' });
    expect(result).toBe('switched');
    expect(useSlipTabStore.getState().tabs).toHaveLength(1);
    expect(useSlipTabStore.getState().tabs[0].returnTo).toBe('/history?q=90037&from=elsewhere');
  });

  it('切り替えで帰り道を渡さなければ、前の帰り道を消さない', () => {
    useSlipTabStore.getState().addTabFromSlip(slip, { returnTo: '/history?q=90037' });
    useSlipTabStore.getState().addTabFromSlip(slip);
    expect(useSlipTabStore.getState().tabs[0].returnTo).toBe('/history?q=90037');
  });
});
