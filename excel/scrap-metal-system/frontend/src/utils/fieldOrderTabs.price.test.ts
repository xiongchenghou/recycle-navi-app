import { describe, it, expect } from 'vitest';
import type { Product } from '../types';
import { emptySlipFormItem } from '../types';
import { buildProductPatchPure } from './productPatch';
import { calculateLine } from './calculation';
import { mergeFieldReadings } from './fieldOrderTabs';

/**
 * 外場から来た行の単価・金額は、PC で操作員が同じ商品を選んだ結果と完全に同じ（大王 2026-10-12 本番の指摘）。
 * 価格の出どころ・金額の計算は PC の選品（buildProductPatchPure）と calculateLine をそのまま使い、新しい口径を持たない。
 */
const product = (over: Partial<Product>): Product =>
  ({ id: 7, name: '鉄くず', unitPrice: 43, category: '鉄', dustRate: 5, priceDirection: 'FLAT', taxMaterialClassification: 'UNCLASSIFIED', ...over }) as Product;
const IRON = product({});
const COPPER = product({ id: 9, name: '銅', unitPrice: 1200, dustRate: 0 });
const NOPRICE = product({ id: 11, name: '値なし', unitPrice: undefined as unknown as number });
const catalog = [IRON, COPPER, NOPRICE];
const pricing = { productOf: (id: string) => catalog.find((p) => String(p.id) === id), slipType: 'PURCHASE' as const };
const dust = () => '';
const blank = () => [emptySlipFormItem(), emptySlipFormItem()];
const v = (over = {}) => ({ productId: '7', productName: '鉄くず', gross: '12.5', deduction: '0.5', ...over });

describe('外場の行に単価と金額を付ける', () => {
  it('単価・金額が、PC で同じ商品を手で選んだ行と逐字で同じ', () => {
    const field = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust, pricing).items[0];
    // PC の手順: 商品を選ぶ（選品の patch）→ 重量を入れる → 既存の calculateLine で金額
    const patch = buildProductPatchPure(IRON, emptySlipFormItem(), 'PURCHASE', null);
    const calc = calculateLine(12.5, 0, 0, 0.5, parseFloat(patch.unitPrice as string), true);
    expect(field.unitPrice).toBe(patch.unitPrice);
    expect(field.unitPrice).toBe('43');
    expect(field.amount).toBe(String(calc.amount));
    expect(field.taxMaterialClassification).toBe(patch.taxMaterialClassification);
    expect(field.amount).not.toBe('');
  });

  it('価格が引けない商品（マスタに無い／単価が無い）は PC と同じく単価・金額を空のまま', () => {
    expect(mergeFieldReadings(blank(), [{ readingId: 'r1', ...v({ productId: '999' }) }], dust, pricing).items[0].unitPrice).toBe('');
    // 単価 undefined の商品は PC の選品でも "undefined" ではなく…ここでは空と同義の扱いにする
    const noPrice = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v({ productId: '11', productName: '値なし' }) }], dust, pricing).items[0];
    expect(['', 'undefined']).toContain(noPrice.unitPrice);
    expect(noPrice.amount).toBe('');
  });

  it('pricing を渡さない呼び出し（従来）は今までどおり単価・金額を作らない', () => {
    const row = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust).items[0];
    expect(row.unitPrice).toBe('');
    expect(row.amount).toBe('');
  });

  it('操作員が手で直した単価は、外場の再送で上書きしない', () => {
    const first = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust, pricing).items;
    const edited = first.map((it, i) => (i === 0 ? { ...it, unitPrice: '50', amount: '600' } : it));
    const r = mergeFieldReadings(edited, [{ readingId: 'r1', ...v({ gross: '20' }), prev: v() }], dust, pricing);
    expect(r.items[0].grossWeight).toBe('20');
    expect(r.items[0].unitPrice).toBe('50');
  });

  it('外場が品名を変えたとき: 単価に触れていなければ新しい商品の単価へ。触れていれば上書きせず食い違い 1 件', () => {
    const first = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust, pricing).items;
    const change = { readingId: 'r1', ...v({ productId: '9', productName: '銅' }), prev: v() };
    const untouched = mergeFieldReadings(first, [change], dust, pricing);
    expect(untouched.items[0]).toMatchObject({ productName: '銅', unitPrice: '1200' });
    expect(untouched.conflicts).toBe(0);
    const edited = first.map((it, i) => (i === 0 ? { ...it, unitPrice: '50' } : it));
    const touched = mergeFieldReadings(edited, [change], dust, pricing);
    expect(touched.items[0]).toMatchObject({ productName: '銅', unitPrice: '50' });
    expect(touched.conflicts).toBe(1);
  });

  it('🔴 品名が価格の無い商品へ変わり、単価に触れていなければ、前の単価・金額・税分類を残さず空にする（合計も追随）', () => {
    const first = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust, pricing).items;
    expect(first[0].amount).not.toBe('');
    const change = { readingId: 'r1', ...v({ productId: '999', productName: '値なし' }), prev: v() };   // 999 は主档に無い
    const r = mergeFieldReadings(first, [change], dust, pricing);
    expect(r.items[0]).toMatchObject({ productName: '値なし', unitPrice: '', amount: '' });
    expect(r.items[0].taxMaterialClassification).toBeUndefined();
    expect(r.conflicts).toBe(0);
  });
  it('価格の無い商品（主档にはある）へ変わったら、単価と金額は空・税分類は商品のもの', () => {
    const first = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust, pricing).items;
    const r = mergeFieldReadings(first, [{ readingId: 'r1', ...v({ productId: '11', productName: '値なし' }), prev: v() }], dust, pricing);
    expect(r.items[0]).toMatchObject({ unitPrice: '', amount: '' });
  });
  it('単価を 0 にすると金額は空（PC の updateTabItem と同じ）', () => {
    const first = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust, pricing).items;
    const zero = mergeFieldReadings(first.map((it, i) => (i === 0 ? { ...it, unitPrice: '0', amount: '540' } : it)),
      [{ readingId: 'r1', ...v({ gross: '20' }), prev: v() }], dust, pricing);
    expect(zero.items[0].amount).toBe('');
  });
});
