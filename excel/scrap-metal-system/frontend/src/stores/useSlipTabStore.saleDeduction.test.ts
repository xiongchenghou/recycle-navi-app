import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { buildProductPatchPure } from '../utils/productPatch';
import type { Product } from '../types';

const store = () => useSlipTabStore.getState();
const tab = () => store().tabs.find(t => t.id === store().activeTabId)!;
const write = (values: Parameters<ReturnType<typeof store>['updateTabItem']>[2]) => store().updateTabItem(tab().id, 0, values);
const iron = { id: 7, name: '鉄くず', unitPrice: 43, category: '鉄類', dustRate: 5, saleDeductionRate: 1, priceDirection: 'flat' } as Product;
const pick = () => write(buildProductPatchPure(iron, tab().items[0], tab().slipType, null));

describe('販売伝票の売りの控除 %（大王 2026-10-24）', () => {
  beforeEach(() => { store().closeAllTabs(); store().updateTabField(tab().id, 'slipType', 'SALE'); });

  it('商品を選んでから重量を打つと重量引が付いて正味・金額が減る（7590→80）', () => {
    pick();
    write({ grossWeight: '8800', emptyWeight: '1210', unitPrice: '47' });
    expect([tab().items[0].dustRate, tab().items[0].weightDeduction, tab().items[0].netWeight, tab().items[0].amount])
      .toEqual(['', '80', '7510', '352970']);
  });

  it('重量を直すと付いて動く（6800→70・6310→60）', () => {
    pick();
    write({ grossWeight: '8010', emptyWeight: '1210' });
    expect(tab().items[0].weightDeduction).toBe('70');
    write({ grossWeight: '7520' });
    expect([tab().items[0].weightDeduction, tab().items[0].netWeight]).toEqual(['60', '6250']);
  });

  it('手で直した重量引は、その後重量を変えても上書きしない（空にした場合も）', () => {
    pick();
    write({ grossWeight: '8800', emptyWeight: '1210' });
    write({ weightDeduction: '50', weightDeductionEdited: true });
    write({ grossWeight: '9800' });
    expect(tab().items[0].weightDeduction).toBe('50');
    write({ weightDeduction: '', weightDeductionEdited: true });
    write({ grossWeight: '9900' });
    expect(tab().items[0].weightDeduction).toBe('');
  });

  it('🔴 自動の値から変わっている重量引（印の無い復元・読込の行）は、重量を変えても上書きしない', () => {
    pick();
    write({ grossWeight: '8800', emptyWeight: '1210' });
    write({ weightDeduction: '50' });
    write({ grossWeight: '9800' });
    expect(tab().items[0].weightDeduction).toBe('50');
  });

  it('打った重量引 80 は正味へ効く（大王の截図: 正味 7590 のまま・¥356,730 の確認）', () => {
    write({ productName: '鉄くず', grossWeight: '8800', emptyWeight: '1210', unitPrice: '47' });
    write({ weightDeduction: '80', weightDeductionEdited: true });
    expect([tab().items[0].netWeight, tab().items[0].amount]).toEqual(['7510', '352970']);
  });

  it('仕入では売りの率で動かさない（ダスト率 5% のまま）', () => {
    store().updateTabField(tab().id, 'slipType', 'PURCHASE');
    pick();
    write({ grossWeight: '8800', emptyWeight: '1210' });
    expect([tab().items[0].dustRate, tab().items[0].weightDeduction]).toEqual(['5', '']);
  });
});
