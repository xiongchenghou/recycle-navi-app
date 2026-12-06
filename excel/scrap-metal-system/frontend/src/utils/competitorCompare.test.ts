import { describe, it, expect } from 'vitest';
import type { CompetitorPriceDTO } from '../api/competitorPrices';
import type { ProductRow } from './competitorZones';
import { referenceQuote, diffOf, matchesFilter, groupByCategory } from './competitorCompare';

const q = (over: Partial<CompetitorPriceDTO>): CompetitorPriceDTO => ({
  id: 1, competitorCode: 'SHINEI', competitorName: '新栄通商', productName: '銅',
  mappedProductName: '銅', price: 900, previousPrice: null, priceChange: null, priceDate: '2026-12-03',
  ourPrice: 870, priceDiff: null, ourProductId: 7, prefecture: '神奈川県', taxBasis: 'INCLUSIVE',
  priceForm: 'LOWER_BOUND', sourceUpdatedAt: '2026-12-02', normalizedPrice: 900,
  comparable: false, failedGates: ['PRICE_FORM'], ...over,
});

const row = (cells: ProductRow['cells'], driver: CompetitorPriceDTO | null = null): ProductRow => ({
  productName: '銅', ourProductId: 7, ourPrice: 870, cells, driver,
  zone: driver ? 'B' : 'C', direction: null, diffPercent: null, failedGates: [],
});

describe('referenceQuote: 何と比べるか', () => {
  it('新栄の下限表示（PRICE_FORM だけで落ちた）は下限札つきで比べる', () => {
    const ref = referenceQuote(row({ SHINEI: { quote: q({}), extra: [] } }));
    expect(ref?.quote.price).toBe(900);
    expect(ref?.lowerBound).toBe(true);
  });

  it('地域・鮮度など他のゲートでも落ちていれば比べない', () => {
    const ref = referenceQuote(row({ SHINEI: { quote: q({ failedGates: ['PRICE_FORM', 'FRESHNESS'] }), extra: [] } }));
    expect(ref).toBeNull();
  });

  it('全ゲートを通った根拠（driver）があればそれを優先する', () => {
    const driver = q({ id: 2, competitorCode: 'SUNBEAM', priceForm: 'EXACT', comparable: true, failedGates: [], normalizedPrice: 950, price: 950 });
    const ref = referenceQuote(row({ SHINEI: { quote: q({}), extra: [] }, SUNBEAM: { quote: driver, extra: [] } }, driver));
    expect(ref?.quote.id).toBe(2);
    expect(ref?.lowerBound).toBe(false);
  });

  it('対応する見積もりが無ければ null', () => {
    expect(referenceQuote(row({ SHINEI: null }))).toBeNull();
  });
});

describe('diffOf: 差の色', () => {
  it('競合が高い＝赤側・8% 以上は big', () => {
    expect(diffOf(800, 870)).toMatchObject({ yen: 70, tone: 'competitor_higher', big: true });
  });
  it('自社が高い＝橙側', () => {
    expect(diffOf(900, 870)).toMatchObject({ yen: -30, tone: 'we_higher', big: false });
  });
  it('1% 未満はほぼ同じ（灰）', () => {
    expect(diffOf(1000, 1005)?.tone).toBe('even');
  });
  it('自社価格が無い・0 なら比べない', () => {
    expect(diffOf(null, 900)).toBeNull();
    expect(diffOf(0, 900)).toBeNull();
  });
});

describe('matchesFilter', () => {
  it('差が無い行は「全部」にだけ出る', () => {
    expect(matchesFilter(null, 'all')).toBe(true);
    expect(matchesFilter(null, 'competitor_higher')).toBe(false);
    expect(matchesFilter(null, 'big')).toBe(false);
  });
  it('big は向きを問わない', () => {
    expect(matchesFilter(diffOf(1000, 900), 'big')).toBe(true);
    expect(matchesFilter(diffOf(1000, 900), 'we_higher')).toBe(true);
    expect(matchesFilter(diffOf(1000, 900), 'competitor_higher')).toBe(false);
  });
});

describe('groupByCategory', () => {
  it('分類は商品管理の順・分からない品目は最後の「その他」', () => {
    const rows = [
      { productName: 'アルミ缶', ourProductId: 3 },
      { productName: '謎', ourProductId: null },
      { productName: '並銅', ourProductId: 2 },
      { productName: 'ピカ線', ourProductId: 1 },
    ];
    const cat: Record<number, string> = { 1: '銅', 2: '銅', 3: 'アルミ' };
    const groups = groupByCategory(rows, (id) => (id == null ? null : cat[id]), ['銅', 'アルミ'], (id) => id ?? 99, 'その他');
    expect(groups.map((g) => g.category)).toEqual(['銅', 'アルミ', 'その他']);
    expect(groups[0].rows.map((r) => r.productName)).toEqual(['ピカ線', '並銅']);
  });
});
