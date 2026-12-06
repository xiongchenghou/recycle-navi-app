import { describe, it, expect, beforeEach } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import type { TempSlipView } from '../api/tempSlips';

/**
 * 仮一時記録（一時計量票）から続けて正式開単のタブを開く（大王 2026-10-05）。
 * 🔴 単価は開単の欄へ<b>入れない</b>（空のまま）。仮条の単価は参考表示（tempSlip.prices）にだけ持つ。
 */

function view(over: Partial<TempSlipView> = {}): TempSlipView {
  return {
    id: 7, tempNo: 42, tempNoLabel: '仮No. 0042', status: 'ISSUED', slipType: 'PURCHASE', itemSummary: '鉄 他2件',
    totalWeight: 143.7, priceComplete: false, issuedAt: '2026-10-05T14:32:00', printCount: 1,
    customerName: '山田商会', plateNo: '1234',
    items: [
      { productName: '鉄', grossWeight: 120.5, emptyWeight: 10, dustRate: 5, netWeight: 99.98, unitPrice: 35, amount: 3495, unit: 'kg' },
      { productName: '銅', grossWeight: 15.2, netWeight: 15.2, unitPrice: 0, amount: 0 },
      { productName: 'アルミ', grossWeight: 8, netWeight: 8 },
    ],
    ...over,
  };
}

function tabs() {
  return useSlipTabStore.getState().tabs;
}

beforeEach(() => {
  useSlipTabStore.getState().closeAllTabs();
});

describe('addTabFromTempSlip', () => {
  it('新しいタブを開いて切り替え、客先・車号・種別・行を写す。単価と金額は空のまま', () => {
    const before = tabs().length;
    expect(useSlipTabStore.getState().addTabFromTempSlip(view())).toBe('new');
    expect(tabs()).toHaveLength(before + 1);
    const t = tabs().find(x => x.id === useSlipTabStore.getState().activeTabId)!;
    expect(t.customerName).toBe('山田商会');
    expect(t.plateNo).toBe('1234');
    expect(t.slipType).toBe('PURCHASE');
    expect(t.items.slice(0, 3).map(i => i.productName)).toEqual(['鉄', '銅', 'アルミ']);
    expect(t.items.slice(0, 3).every(i => i.unitPrice === '' && i.amount === '')).toBe(true);
    expect(t.items[0].grossWeight).toBe('120.5');
    expect(t.items[0].emptyWeight).toBe('10');
    expect(t.items[0].dustRate).toBe('5');
    expect(t.isDirty).toBe(true);
    expect(t.savedSlipId).toBeNull();
  });

  it('正味・ダスト引は通常のタブと同じ計算で入る（総重 120.5・皮重 10・ダスト率 5% → ダスト引 5.53・正味 104.97）', () => {
    useSlipTabStore.getState().addTabFromTempSlip(view());
    const t = tabs().find(x => x.id === useSlipTabStore.getState().activeTabId)!;
    // 基礎 110.5 × 5% = 5.525 → HALF_UP で 5.53（小数 2 位）。正味 120.5 − 10 − 5.53 = 104.97
    expect(t.items[0].dustDeduction).toBe('5.53');
    expect(t.items[0].netWeight).toBe('104.97');
    expect(t.items[1].netWeight).toBe('15.2');
  });

  it('既定の行数（3/5/7）まで空行で埋める（通常のタブと同じ）', () => {
    for (const rows of [3, 5, 7] as const) {
      useSlipTabStore.getState().setDefaultItemRows(rows);
      useSlipTabStore.getState().addTabFromTempSlip(view({ id: 100 + rows }));
      const t = tabs().find(x => x.id === useSlipTabStore.getState().activeTabId)!;
      // 仮条の品目は 3 行。既定が 3 なら末行に内容があるので空行を 1 つ足して 4、5 なら 5、7 なら 7。品目の行は必ず残る
      expect(t.items, `既定 ${rows}`).toHaveLength(Math.max(rows, 4));
      expect(t.items[0].productName).not.toBe('');
      expect(t.items.slice(3).every(i => i.productName === '')).toBe(true);
    }
  });

  it('🔴 参考表示の単価は tempSlip に持つ: 単価 0 は 0・空の行は null（別物）', () => {
    useSlipTabStore.getState().addTabFromTempSlip(view());
    const t = tabs().find(x => x.id === useSlipTabStore.getState().activeTabId)!;
    expect(t.tempSlip).toEqual({
      id: 7, label: '仮No. 0042', issuedAt: '2026-10-05T14:32:00',
      prices: [{ name: '鉄', price: 35 }, { name: '銅', price: 0 }, { name: 'アルミ', price: null }],
    });
  });

  it('🔴 転記済み・作廃の仮一時記録からは開かない（rejected・タブは増えず、切り替わりもしない）', () => {
    const before = tabs().length;
    const active = useSlipTabStore.getState().activeTabId;
    for (const status of ['CONVERTED', 'VOID'] as const) {
      expect(useSlipTabStore.getState().addTabFromTempSlip(view({ id: 70, status }))).toBe('rejected');
    }
    expect(tabs()).toHaveLength(before);
    expect(useSlipTabStore.getState().activeTabId).toBe(active);
    expect(tabs().some(t => t.tempSlip)).toBe(false);
    // 陽性対照: 未転記なら開く
    expect(useSlipTabStore.getState().addTabFromTempSlip(view({ id: 70, status: 'ISSUED' }))).toBe('new');
  });

  it('同じ仮一時記録から続けているタブが既にあれば、新しく作らずそこへ切り替える', () => {
    useSlipTabStore.getState().addTabFromTempSlip(view());
    const first = useSlipTabStore.getState().activeTabId;
    useSlipTabStore.getState().addTab();
    expect(useSlipTabStore.getState().activeTabId).not.toBe(first);
    const count = tabs().length;
    expect(useSlipTabStore.getState().addTabFromTempSlip(view())).toBe('switched');
    expect(tabs()).toHaveLength(count);
    expect(useSlipTabStore.getState().activeTabId).toBe(first);
  });

  it('別の仮一時記録なら別のタブ', () => {
    useSlipTabStore.getState().addTabFromTempSlip(view());
    const count = tabs().length;
    expect(useSlipTabStore.getState().addTabFromTempSlip(view({ id: 8, tempNoLabel: '仮No. 0043' }))).toBe('new');
    expect(tabs()).toHaveLength(count + 1);
  });

  it('販売は整単の税区分・税率を引き継ぐ。仕入は持ち込まない', () => {
    useSlipTabStore.getState().addTabFromTempSlip(view({ id: 11, slipType: 'SALE', salePriceTaxMode: 'INCL', taxRate: 8 }));
    const sale = tabs().find(x => x.id === useSlipTabStore.getState().activeTabId)!;
    expect(sale.slipType).toBe('SALE');
    expect(sale.salePriceTaxMode).toBe('INCL');
    expect(sale.taxRate).toBe(8);
    useSlipTabStore.getState().addTabFromTempSlip(view({ id: 12, slipType: 'PURCHASE', salePriceTaxMode: 'INCL', taxRate: 8 }));
    const purchase = tabs().find(x => x.id === useSlipTabStore.getState().activeTabId)!;
    expect(purchase.slipType).toBe('PURCHASE');
    expect(purchase.salePriceTaxMode).toBe('EXCL');
    expect(purchase.taxRate).toBeUndefined();
  });

  it('客先・車号が無い仮条は空のタブ欄になる（undefined を文字にしない）', () => {
    useSlipTabStore.getState().addTabFromTempSlip(view({ id: 13, customerName: undefined, plateNo: undefined }));
    const t = tabs().find(x => x.id === useSlipTabStore.getState().activeTabId)!;
    expect(t.customerName).toBe('');
    expect(t.plateNo).toBe('');
  });

  it('8 行以上の仮条は行を切らない（続き伝票になる）', () => {
    const items = Array.from({ length: 9 }, (_, i) => ({ productName: `品${i + 1}`, grossWeight: 10, netWeight: 10 }));
    useSlipTabStore.getState().addTabFromTempSlip(view({ id: 14, items }));
    const t = tabs().find(x => x.id === useSlipTabStore.getState().activeTabId)!;
    // 9 行すべて残り、末行に内容があるので空行が 1 つ付く（切って捨てない）
    expect(t.items).toHaveLength(10);
    expect(t.items.slice(0, 9).map(i => i.productName)).toEqual(Array.from({ length: 9 }, (_, i) => `品${i + 1}`));
    expect(t.items[9].productName).toBe('');
  });
});
