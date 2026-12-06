import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { plateDetailsGoToMaster } from '../utils/currentVisitVehicle';

const store = () => useSlipTabStore.getState();
const tabById = (id: string) => store().tabs.find(t => t.id === id)!;
const write = (id: string, i: number, values: Parameters<ReturnType<typeof store>['updateTabItem']>[2]) => store().updateTabItem(id, i, values);

/** 2026-10-07 大王（Q-20261007-10 ③）: 標籤の右クリック「整張を複製」。顧客・車号だけの Ctrl+D と違い、全品目を持って新しい未保存タブへ */
beforeEach(() => { store().closeAllTabs(); });

function savedSource() {
  const id = store().activeTabId;
  store().updateTabField(id, 'customerName', '架空 商店');
  store().updateTabField(id, 'plateNo', '1234');
  store().updateTabField(id, 'remarks', '架空の備考');
  write(id, 0, { productName: '鉄くず', grossWeight: '100', dustRate: '5', unitPrice: '49' });
  write(id, 1, { productName: '銅', grossWeight: '10', unitPrice: '1200' });
  // 保存済みの状態（伝票番号・記入状態）を持たせる
  store().updateTabField(id, 'savedSlipId', 555);
  store().updateTabField(id, 'savedSlipNo', 99123);
  store().updateTabField(id, 'slipStatus', 'COMPLETED');
  useSlipTabStore.setState(s => ({ tabs: s.tabs.map(x => x.id === id ? { ...x, actionsDone: { ledger: 1, print: 1 } } : x) }));
  return id;
}

describe('タブの右クリック: 整張を複製', () => {
  it('🔴 全品目・顧客・車号・備考を持った新しい未保存タブになる（伝票番号・記入状態は持ち越さない）', () => {
    const srcId = savedSource();
    const src = tabById(srcId);
    expect(store().addTabFromTabCopy(srcId)).toBe(true);

    const copy = tabById(store().activeTabId);
    expect(copy.id).not.toBe(srcId);
    expect(copy.customerName).toBe('架空 商店');
    expect(copy.plateNo).toBe('1234');
    expect(copy.remarks).toBe('架空の備考');
    const filled = copy.items.filter(i => i.productName);
    expect(filled.map(i => [i.productName, i.grossWeight, i.unitPrice, i.netWeight, i.amount]))
      .toEqual(src.items.filter(i => i.productName).map(i => [i.productName, i.grossWeight, i.unitPrice, i.netWeight, i.amount]));
    expect(copy.totalAmount).toBe(src.totalAmount);
    expect(copy.taxAmount).toBe(src.taxAmount);
    // 新しい伝票: 番号を取らない・記入状態なし・下書きの由来なし・保存行の識別も持ち越さない
    expect(copy.savedSlipId).toBeNull();
    expect(copy.savedSlipNo).toBeNull();
    expect(copy.slipStatus).not.toBe('COMPLETED');
    expect(copy.actionsDone ?? {}).toEqual({});
    expect(copy.serverDraftId).toBeNull();
    expect(copy.items.every(i => i.itemId === undefined && i.clientItemKey === undefined)).toBe(true);
    expect(copy.isDirty).toBe(true);
  });

  it('元のタブは変わらない／何度でも複製できる（そのつど別のタブ）', () => {
    const srcId = savedSource();
    const before = JSON.stringify(tabById(srcId));
    store().addTabFromTabCopy(srcId);
    const first = store().activeTabId;
    store().addTabFromTabCopy(srcId);
    const second = store().activeTabId;
    expect(new Set([srcId, first, second]).size).toBe(3);
    expect(store().tabOrder).toEqual(expect.arrayContaining([srcId, first, second]));
    expect(JSON.stringify(tabById(srcId))).toBe(before);
    // 複製を編集しても元と他の複製に影響しない
    write(first, 0, { grossWeight: '1' });
    expect(tabById(srcId).items[0].grossWeight).toBe('100');
    expect(tabById(second).items[0].grossWeight).toBe('100');
  });

  it('🔴 候補で押した履歴の車の印も複製する（裁定 204: 複製先の「完了」で別の車の詳細を档案へ書かない）', () => {
    const srcId = savedSource();
    store().updateTabField(srcId, 'customerId', 77);
    store().updateTabField(srcId, 'plateNo', '45');
    store().updateTabFields(srcId, { chosenHistoryCar: { customerId: 77, plateNo: '45' } });

    store().addTabFromTabCopy(srcId);
    const copy = tabById(store().activeTabId);
    expect(copy.chosenHistoryCar).toEqual({ customerId: 77, plateNo: '45' });
    // 档案の車号が同じ 45 でも、複製先は档案へ書かない
    expect(plateDetailsGoToMaster(copy.plateNo, '45', 77, copy.chosenHistoryCar)).toBe(false);
  });

  it('🔴 手で直した車号の印も複製する（複製先の「完了」で別の車の詳細を档案へ書かない・候補で移るとき月結を持ち込まない）', () => {
    const srcId = savedSource();
    const mark = { customerId: 77, plateNo: '1234', region: '相模', plateClass: '480', kana: 'た' };
    store().updateTabField(srcId, 'customerId', 77);
    store().updateTabField(srcId, 'plateNo', '5678');
    store().updateTabFields(srcId, { manualPlateEdit: mark, plateEditedUnderCustomerId: 77 });

    store().addTabFromTabCopy(srcId);
    const copy = tabById(store().activeTabId);
    expect(copy.manualPlateEdit).toEqual(mark);
    expect(copy.plateEditedUnderCustomerId).toBe(77);
  });

  it('無いタブ id は何もしない', () => {
    const n = store().tabs.length;
    expect(store().addTabFromTabCopy('no-such-tab')).toBe(false);
    expect(store().tabs.length).toBe(n);
  });
});
