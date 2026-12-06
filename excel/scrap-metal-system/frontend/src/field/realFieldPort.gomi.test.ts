import { describe, expect, it } from 'vitest';
import { fieldWireProduct } from './realFieldPort';
import { historyTotals, type FieldLaunchHistoryItem } from './realFieldLaunch';
import type { FieldWireCatalogItem } from './protocol/fieldWorkConnection.mjs';

const iron: FieldWireCatalogItem = {
  productId: '7', name: '鉄くず', categoryId: null, category: null, unitCode: 'kg', unitState: 'RESOLVED',
  defaultWeightDeductionRaw: '0', masterRevision: 'b'.repeat(64), defaultDustRateRaw: '5',
};

describe('ゴミの書き込み用の品目（外場ゴミ 案 1・契約 §1）', () => {
  it('gomi は一覧に無くても予約の品目（kg・版 0×63＋1・ダスト／重量引 0・名前ゴミ）', () => {
    const g = fieldWireProduct('gomi', new Map([['7', iron]]));
    expect(g).toMatchObject({ productId: 'gomi', name: 'ゴミ', unitCode: 'kg', masterRevision: '0'.repeat(63) + '1', defaultDustRateRaw: '0', defaultWeightDeductionRaw: '0' });
  });
  it('普通の品目は一覧から・無い品目は無い', () => {
    const cat = new Map([['7', iron]]);
    expect(fieldWireProduct('7', cat)).toBe(iron);
    expect(fieldWireProduct('8', cat)).toBeUndefined();
  });
});

describe('履歴の品目数・重量にゴミを入れない（明細の合計と揃える）', () => {
  it('鉄 100kg＋ゴミ 20kg は 1 品目・100kg', () => {
    const rd = (readingId: string, itemId: string, kg: string) => ({ readingId, inputs: { itemId }, recordedDecimal: kg, unitCode: 'kg' });
    const item = { lines: [{ lineId: 'l1', readings: [rd('r1', '7', '100'), rd('r2', 'gomi', '20')] }] } as unknown as FieldLaunchHistoryItem;
    expect(historyTotals(item)).toEqual({ count: 1, net: 100 });
  });
});
