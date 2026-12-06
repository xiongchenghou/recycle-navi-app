import { describe, it, expect } from 'vitest';
import { zoneOf, gateLabel, buildProductRows } from './competitorZones';
import { quotesByOurProduct } from './competitorPrices';
import type { CompetitorPriceDTO } from '../api/competitorPrices';

/**
 * 3 つの区分けは「その数字で値段を決めてよいか」で切る。
 * 大阪の行を B 区に混ぜると、また地域差で自社価格を動かすことになる。
 */
const base = (over: Partial<CompetitorPriceDTO> = {}): CompetitorPriceDTO => ({
  id: 1, competitorCode: 'SHINEI', competitorName: '新栄通商',
  productName: '1号銅', mappedProductName: '銅A',
  price: 2050, previousPrice: null, priceChange: null,
  priceDate: '2026-08-29', ourPrice: 1810, priceDiff: 240, ourProductId: 7,
  prefecture: '神奈川県', taxBasis: 'INCLUSIVE', priceForm: 'EXACT',
  sourceUpdatedAt: '2026-08-29', normalizedPrice: 2050,
  comparable: true, failedGates: [],
  ...over,
});

describe('競合価格の 3 区分', () => {
  it('比較でき、かつ 8% 以上離れていれば A 区（今日見るもの）', () => {
    expect(zoneOf(base())).toBe('A');   // 1810 → 2050 は 13.3%
  });

  it('比較できるが差が小さければ B 区', () => {
    expect(zoneOf(base({ ourPrice: 2000, normalizedPrice: 2050 }))).toBe('B');  // 2.5%
  });

  it('ゲートを落ちた行は差が大きくても C 区', () => {
    expect(zoneOf(base({ comparable: false, failedGates: ['REGION'] }))).toBe('C');
  });

  it('自社価格が無い行は比較しようがないので C 区', () => {
    expect(zoneOf(base({ ourPrice: null }))).toBe('C');
  });

  it('落ちたゲートは日本語で理由を出す', () => {
    expect(gateLabel('REGION')).toContain('地域');
    expect(gateLabel('FRESHNESS')).toContain('更新');
    expect(gateLabel('PRICE_FORM')).toContain('下限');
    expect(gateLabel('MAPPING')).toContain('未確認');
    expect(gateLabel('UNIT')).toContain('単位');
  });
});

/**
 * 品目単位への畳み込み。1 つの自社品目に 3 社ぶんの列を並べる画面のために、
 * 「どの見積もりを判断の根拠にするか」「向きは掉貨源か耗利潤か」をここで決める。
 * JSX 側は畳んだ結果を並べるだけにする（並行窓口の作法 ⑦）。
 */
describe('品目単位の畳み込み（buildProductRows）', () => {
  const COMPETITOR_CODES = ['SHINEI', 'OHATA', 'SUNBEAM'] as const;

  it('比較できる見積もりが無ければ C 区・driver は null', () => {
    const rows = [
      base({ id: 1, competitorCode: 'OHATA', mappedProductName: '銅A', comparable: false, failedGates: ['REGION'] }),
    ];
    const [row] = buildProductRows(quotesByOurProduct(rows), COMPETITOR_CODES);
    expect(row.zone).toBe('C');
    expect(row.driver).toBeNull();
    expect(row.direction).toBeNull();
    expect(row.diffPercent).toBeNull();
    expect(row.failedGates).toEqual(['REGION']);
  });

  it('複数社が指していれば、比較できる中で正規化後価格が最も高いものを根拠にする（客は一番高い方へ行く）', () => {
    const rows = [
      base({ id: 1, competitorCode: 'SHINEI', mappedProductName: '銅A', ourPrice: 2000, normalizedPrice: 2100 }),
      base({ id: 2, competitorCode: 'OHATA', mappedProductName: '銅A', ourPrice: 2000, normalizedPrice: 2400, comparable: false, failedGates: ['REGION'] }),
      base({ id: 3, competitorCode: 'SUNBEAM', mappedProductName: '銅A', ourPrice: 2000, normalizedPrice: 2300 }),
    ];
    const [row] = buildProductRows(quotesByOurProduct(rows), COMPETITOR_CODES);
    // OHATA の 2400 は比較不可（大阪）なので候補から外れ、比較可能な中の最高値 SUNBEAM 2300 が根拠になる
    expect(row.driver?.id).toBe(3);
    expect(row.zone).toBe('A'); // (2300-2000)/2000 = 15%
    expect(row.direction).toBe('competitor_higher');
  });

  it('自社のほうが高ければ we_higher（耗利潤リスク）', () => {
    const rows = [base({ id: 1, mappedProductName: '銅A', ourPrice: 2000, normalizedPrice: 1700 })];
    const [row] = buildProductRows(quotesByOurProduct(rows), COMPETITOR_CODES);
    expect(row.direction).toBe('we_higher'); // (1700-2000)/2000 = -15%
    expect(row.zone).toBe('A');
  });

  it('差が 8% 未満なら B 区・向きは出るが警戒色にはしない（表示側の仕事）', () => {
    const rows = [base({ id: 1, mappedProductName: '銅A', ourPrice: 2000, normalizedPrice: 2050 })];
    const [row] = buildProductRows(quotesByOurProduct(rows), COMPETITOR_CODES);
    expect(row.zone).toBe('B');
    expect(row.direction).toBe('competitor_higher');
  });

  it('同じ競合から同じ品目に複数見積もりがあれば、選ばれなかった分を extra に残す', () => {
    const rows = [
      base({ id: 1, competitorCode: 'SUNBEAM', productName: 'A品', mappedProductName: '銅A', normalizedPrice: 1800, ourPrice: 2000 }),
      base({ id: 2, competitorCode: 'SUNBEAM', productName: 'B品', mappedProductName: '銅A', normalizedPrice: 1900, ourPrice: 2000 }),
    ];
    const [row] = buildProductRows(quotesByOurProduct(rows), COMPETITOR_CODES);
    expect(row.cells.SUNBEAM?.quote.id).toBe(2); // 高いほう(1900)が代表
    expect(row.cells.SUNBEAM?.extra.map((q) => q.id)).toEqual([1]);
  });

  it('その競合の見積もりが無い列は null', () => {
    const rows = [base({ id: 1, competitorCode: 'SHINEI', mappedProductName: '銅A' })];
    const [row] = buildProductRows(quotesByOurProduct(rows), COMPETITOR_CODES);
    expect(row.cells.OHATA).toBeNull();
    expect(row.cells.SUNBEAM).toBeNull();
  });

  it('自社品目名が無い見積もりは畳み込みの対象にしない（quotesByOurProduct が既に外す）', () => {
    const rows = [base({ id: 1, mappedProductName: null })];
    const result = buildProductRows(quotesByOurProduct(rows), COMPETITOR_CODES);
    expect(result).toHaveLength(0);
  });
});
