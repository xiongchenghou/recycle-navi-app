import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { saleDeductionKg } from '../utils/productPatch';

/**
 * 売りの控除 %（裁定 124）で、変異を入れても緑のままだった所（11-18 注文線の変異 m21）。
 * W6: 浮動小数の端（575 が 574.99… になる）で 10kg 単位の四捨五入が 1 段下がらないこと。
 * W13: 仕入の伝票では、行に売りの率が残っていても重量引を引き直さないこと。
 */
const store = () => useSlipTabStore.getState();
const tab = () => store().tabs.find(t => t.id === store().activeTabId)!;
const write = (values: Parameters<ReturnType<typeof store>['updateTabItem']>[2]) => store().updateTabItem(tab().id, 0, values);

describe('売りの控除 %：変異で見つかった穴', () => {
  beforeEach(() => { store().closeAllTabs(); });

  it('6250kg × 9.2% = 575kg はちょうど半分なので 580（浮動小数では 57.49999… になる所）', () => {
    expect(saleDeductionKg(6250, 0, 9.2)).toBe(580);
    expect(saleDeductionKg(12250, 1000, 2.8)).toBe(320);   // 11250 × 2.8% = 315 → 320
  });

  it('仕入の伝票では、行に売りの率が残っていても重量を変えたとき重量引を付けない', () => {
    store().updateTabField(tab().id, 'slipType', 'PURCHASE');
    write({ productName: '鉄くず', saleDeductionRate: '1', grossWeight: '8800', emptyWeight: '1210' });
    write({ grossWeight: '9800' });
    expect(tab().items[0].weightDeduction).toBe('');
  });
});
