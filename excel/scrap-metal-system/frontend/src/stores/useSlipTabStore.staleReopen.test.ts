import { describe, it, expect, beforeEach } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { getEditReturnMessage } from '../utils/slipTabState';
import type { Slip } from '../types';

// 大王 2026-12-20 No.105586: 出納帳から取り消した後、取引履歴から開き直しても開単のタブが「記入済」のまま直せなかった
const base: Slip = {
  id: 7, slipNo: 105586, transactionDate: '2026-12-20T08:11:00+09:00',
  customerName: 'テスト客', plateNo: '1234', region: '', operatorName: '担当', remarks: '',
  printedAt: '2026-12-20T08:19:00+09:00', ledgerConfirmedAt: '2026-12-20T08:19:30+09:00', totalNetWeight: 100,
  totalAmount: 4700, taxAmount: 427, slipType: 'PURCHASE', status: 'LEDGER_CONFIRMED', paymentMethod: 'CASH',
  version: 3, items: [],
};

describe('開いたままのタブが服务器より古いとき', () => {
  beforeEach(() => useSlipTabStore.setState({ tabs: [], tabOrder: [], activeTabId: undefined }));

  it('🔴 手を付けていなければ、服务器の今の状態で作り直す（同じ位置・帰り道は保つ）', () => {
    const s = useSlipTabStore.getState();
    s.addTabFromSlip({ ...base, id: 1, slipNo: 1, version: 1, status: 'SAVED' });
    s.addTabFromSlip(base, { returnTo: '/history' });
    expect(useSlipTabStore.getState().tabs[1].slipStatus).toBe('LEDGER_CONFIRMED');

    const r = useSlipTabStore.getState().addTabFromSlip({ ...base, status: 'PRINTED', ledgerConfirmedAt: null, version: 4 });
    const after = useSlipTabStore.getState();
    expect(r).toBe('new');
    expect(after.tabs).toHaveLength(2);
    expect(after.tabs[1].savedSlipId).toBe(7);
    expect(after.tabs[1].slipStatus).toBe('PRINTED');
    expect(after.tabs[1].savedSlipVersion).toBe(4);
    expect(after.tabs[1].returnTo).toBe('/history');
    expect(after.tabOrder.indexOf(after.tabs[1].id)).toBe(1);
    expect(after.activeTabId).toBe(after.tabs[1].id);
  });

  it('同じ版数なら切り替えるだけ', () => {
    useSlipTabStore.getState().addTabFromSlip(base);
    expect(useSlipTabStore.getState().addTabFromSlip(base)).toBe('switched');
  });

  it('手を入れたタブは作り直さない（入力を捨てない）', () => {
    useSlipTabStore.getState().addTabFromSlip({ ...base, status: 'SAVED' });
    const id = useSlipTabStore.getState().tabs[0].id;
    useSlipTabStore.setState({ tabs: useSlipTabStore.getState().tabs.map(t => ({ ...t, isDirty: true })) });
    expect(useSlipTabStore.getState().addTabFromSlip({ ...base, status: 'SAVED', version: 9 })).toBe('switched-dirty');
    expect(useSlipTabStore.getState().tabs[0].id).toBe(id);
  });

  it('記入済みを戻す確認文は出納帳の取消を言う', () => {
    useSlipTabStore.getState().addTabFromSlip(base);
    expect(getEditReturnMessage(useSlipTabStore.getState().tabs[0])).toContain('出納帳の記録も取り消します');
  });
});
