import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import type { Slip } from '../types';
import { RESTORED_SCALE_SEQ } from '../utils/scaleSource';

const store = () => useSlipTabStore.getState();
const tab = () => store().tabs.find(t => t.id === store().activeTabId)!;
const slipFormSrc = readFileSync(new URL('../components/SlipForm.tsx', import.meta.url), 'utf8');
const newSlipSrc = readFileSync(new URL('../pages/NewSlip.tsx', import.meta.url), 'utf8');

function fixture(): Slip {
  return { id: 91, slipNo: 100091, customerName: 'テスト', plateNo: '1234', slipType: 'PURCHASE', status: 'SAVED',
    totalAmount: 1000, taxAmount: 0, items: [
      { id: 3, productName: '鉄', grossWeight: 5600, emptyWeight: 2380, dustRate: 0, weightDeduction: 0, unitPrice: 30, netWeight: 3220, amount: 96600,
        grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeId: 41, tareScaleSource: 'TRUCK', tareScaleValue: 2380, tareScaleTakeId: 42 },
      { id: 4, productName: '銅', grossWeight: 10, emptyWeight: 0, dustRate: 0, weightDeduction: 0, unitPrice: 900, netWeight: 10, amount: 9000 },
    ] } as Slip;
}

beforeEach(() => { store().closeAllTabs(); });

describe('保存済み伝票を開き直すと格の大秤の出所が戻る（第 3 条〔仮番〕）', () => {
  it('同じ値の格は印・直した格は「秤 → 手」の元値・出所の無い行は今までどおり', () => {
    store().addTabFromSlip(fixture());
    const [a, b] = tab().items;
    expect(a.scaleMarks).toEqual({ tare: { kind: 'scale', source: 'truck', seq: RESTORED_SCALE_SEQ, value: 2380, takeId: 42 } });
    expect(a.scaleWas).toEqual({ gross: 5620 });
    expect(b.scaleMarks).toBeUndefined();
    expect(b.scaleWas).toBeUndefined();
  });

  it('伝票の複写（新しい伝票）には出所を持ち込まない', () => {
    store().addTabFromSlipCopy(fixture());
    expect(tab().items[0].scaleMarks).toBeUndefined();
    expect(tab().items[0].scaleWas).toBeUndefined();
  });

  it('保存する 2 経路（開単の保存・「保存して閉じる」）とも同じ utils/slipItemRequest で明細を組む（手で組まない）', () => {
    for (const src of [slipFormSrc, newSlipSrc]) {
      expect(src).toContain('toSlipItemRequest(it, ');
      expect(src).not.toMatch(/grossWeight: parseFloat\(it\.grossWeight\)/);
    }
  });
});
