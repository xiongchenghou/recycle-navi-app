import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { emptySlipFormItem, type Slip } from '../types';
import { applySavedItems } from '../utils/slipTabState';
import { saleTaxHeader, wholeSaleTaxState } from '../utils/saleWholeTax';
const store = () => useSlipTabStore.getState();
const tab = () => store().tabs.find(t => t.id === store().activeTabId)!;
const write = (i: number, values: Parameters<ReturnType<typeof store>['updateTabItem']>[2]) => store().updateTabItem(tab().id, i, values);
beforeEach(() => { store().closeAllTabs(); store().updateTabField(tab().id, 'slipType', 'SALE'); });
function fixture(taxRate: number | null = 10): Slip {
  return { id: 88, slipNo: 100088, customerName: 'テスト販売', plateNo: '1234', slipType: 'SALE', status: 'SAVED',
    taxRate, totalAmount: 550, taxAmount: 50, items: [{ id: 2, productName: '鉄', grossWeight: 1, emptyWeight: 0,
      dustRate: 0, weightDeduction: 0, unitPrice: 550, netWeight: 1, amount: 550, priceTaxMode: 'INCL' }] } as Slip;
}
describe('販売タブの税区分保存・復元', () => {
  it('混録と整票切替で原価・重量を変えず再計算する', () => {
    write(0, { productName: '鉄', grossWeight: '1000', unitPrice: '44' });
    write(1, { productName: '銅', grossWeight: '1', unitPrice: '550', priceTaxMode: 'INCL' });
    expect([tab().totalAmount, tab().taxAmount]).toEqual([48950, 4450]);
    store().setTabSalePriceTaxMode(tab().id, 'INCL');
    expect(tab().items.slice(0, 2).map(it => [it.unitPrice, it.grossWeight])).toEqual([['44','1000'],['550','1']]);
    expect([tab().totalAmount, tab().taxAmount]).toEqual([44550, 4050]);
    store().addTabItemRow(tab().id); expect(tab().items[tab().items.length - 1]?.priceTaxMode).toBe('INCL');
  });
  it('個別切替・行削除・取引区分切替で区分を失わない', () => {
    write(0, { productName: '鉄', grossWeight: '1', unitPrice: '550', priceTaxMode: 'INCL' });
    store().updateTabField(tab().id, 'slipType', 'PURCHASE');
    expect(tab().totalAmount).toBe(550); expect(tab().items[0].priceTaxMode).toBe('INCL');
    store().updateTabField(tab().id, 'slipType', 'SALE'); expect(tab().taxAmount).toBe(50);
    store().clearTabItemRow(tab().id, 0); expect(tab().totalAmount).toBe(0);
  });
  it('API保存票の編集と複製に原価区分を保持する', () => {
    store().addTabFromSlip(fixture()); expect(tab().items[0].priceTaxMode).toBe('INCL');
    expect(tab().totalAmount).toBe(550);
    store().addTabFromSlipCopy(fixture()); expect(tab().items[0].priceTaxMode).toBe('INCL');
    expect(tab().totalAmount).toBe(550);
  });
  it('サーバー下書きとローカル復元でモードを保持し、旧行は税抜', () => {
    write(0, { productName: '鉄', grossWeight: '1', unitPrice: '550', priceTaxMode: 'INCL' });
    const draft = store().getDraftData();
    store().closeAllTabs(); store().restoreFromDraft(draft);
    expect(tab().items[0].priceTaxMode).toBe('INCL');
    store().addTabFromDraft(12, 1, JSON.stringify({ tab: { ...tab(), items: [{ ...emptySlipFormItem(), priceTaxMode: undefined }, tab().items[0]] } }));
    // 整単化（2026-10-05）: 空行は伝票の税別に従う（中身のある行が INCL なら空行も INCL）。旧い未指定の行が中身を持てば税抜で読む。
    expect(tab().items.slice(0,2).map(it => it.priceTaxMode)).toEqual(['INCL', 'INCL']);
  });
  it('旧混在の販売伝票を読み込んでも、行ごとの税別・合計は 1 円も書き換わらず、保存要求に頭字段が付かない', () => {
    const mixed = { ...fixture(), totalAmount: 48950, taxAmount: 4450, items: [
      { id: 1, productName: '鉄', grossWeight: 1000, emptyWeight: 0, dustRate: 0, weightDeduction: 0, unitPrice: 44, netWeight: 1000, amount: 44000, priceTaxMode: 'EXCL' },
      { id: 2, productName: '銅', grossWeight: 1, emptyWeight: 0, dustRate: 0, weightDeduction: 0, unitPrice: 550, netWeight: 1, amount: 550, priceTaxMode: 'INCL' },
    ] } as Slip;
    store().addTabFromSlip(mixed);
    const nonEmpty = tab().items.filter(it => it.productName);
    expect(nonEmpty.map(it => it.priceTaxMode)).toEqual(['EXCL', 'INCL']);
    expect([tab().totalAmount, tab().taxAmount]).toEqual([48950, 4450]);
    expect(wholeSaleTaxState(tab().items)).toBe('MIXED');
    expect(saleTaxHeader(tab())).toBeUndefined();
    // 旧混在の伝票を開いた直後に打った空行も、有内容の行を巻き込まない
    expect(tab().items.filter(it => it.productName).map(it => it.priceTaxMode)).toEqual(['EXCL', 'INCL']);
  });
  it('旧内税販売を税抜計算にしない（行編集・モード操作でも）', () => {
    store().addTabFromSlip(fixture(null));
    expect(tab().legacySaleInternalTax).toBe(true);
    write(0, { grossWeight: '2' }); expect([tab().totalAmount, tab().taxAmount]).toEqual([1100, 100]);
    store().setTabSalePriceTaxMode(tab().id, 'EXCL'); expect(tab().totalAmount).toBe(1100);
  });
  it.each([true, false])('旧ローカルキャッシュから復元し、保存済だけを旧内税と判定する saved=%s', saved => {
    const oldTab = { ...tab(), savedSlipId: saved ? 88 : null,
      taxRate: undefined, totalAmount: saved ? 550 : 605, taxAmount: saved ? 50 : 55,
      items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '1', netWeight: '1',
        unitPrice: '550', amount: '550' }],
    };
    delete oldTab.legacySaleInternalTax;
    delete oldTab.items[0].priceTaxMode;
    // 旧版がlocalStorageへ残したJSONには、新しい識別フラグも行区分も無い。
    const cache = JSON.parse(JSON.stringify({ tabs: [oldTab], activeTabId: oldTab.id, savedAt: Date.now() }));
    store().closeAllTabs(); store().restoreFromDraft(cache);
    expect(tab().legacySaleInternalTax).toBe(saved);
    write(0, { grossWeight: '2' });
    expect([tab().totalAmount, tab().taxAmount]).toEqual(saved ? [1100, 100] : [1210, 110]);
  });
  it('保存中に税区分を変更した行を旧応答で保存済としない', () => {
    const current = { ...emptySlipFormItem(), productName: '鉄', grossWeight: '1', unitPrice: '550', amount: '550', priceTaxMode: 'INCL' as const };
    const result = applySavedItems([current], [{ ...fixture().items[0], priceTaxMode: 'EXCL' }]);
    expect(result.complete).toBe(false); expect(result.items[0].priceTaxMode).toBe('INCL');
  });
});
