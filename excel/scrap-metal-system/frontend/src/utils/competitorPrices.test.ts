import { describe, it, expect } from 'vitest';
import type { CompetitorPriceDTO } from '../api/competitorPrices';
import {
  freshnessOf,
  quotesByOurProduct,
  groupDateLabel,
} from './competitorPrices';

function q(over: Partial<CompetitorPriceDTO> & { id: number }): CompetitorPriceDTO {
  return {
    competitorCode: 'SHINEI',
    competitorName: '新栄通商',
    productName: '品目',
    mappedProductName: null,
    price: 1000,
    previousPrice: null,
    priceChange: null,
    priceDate: '2026-08-08',
    ourPrice: null,
    priceDiff: null,
    ourProductId: null,
    prefecture: null,
    taxBasis: null,
    priceForm: null,
    sourceUpdatedAt: null,
    normalizedPrice: null,
    comparable: true,
    failedGates: [],
    ...over,
  };
}

describe('競合価格の信頼性', () => {
  describe('取得日の陳腐度', () => {
    const today = new Date(2026, 7, 8); // 2026-08-08（月は 0 始まり）

    it('当日と前日は印を出さない — 毎行に「0日前」と出しても邪魔なだけ', () => {
      expect(freshnessOf('2026-08-08', today)).toMatchObject({ days: 0, level: 'fresh', label: null });
      expect(freshnessOf('2026-08-07', today)).toMatchObject({ days: 1, level: 'fresh', label: null });
    });

    it('週末を挟んだ 3 日前は警告にしない — 定時取得は平日だけなので月曜の朝は必ずこうなる', () => {
      // 金曜 08-07 の次の営業日は月曜 08-10。その朝に見える最新は 3 日前
      const monday = new Date(2026, 7, 10);
      expect(freshnessOf('2026-08-07', monday)).toMatchObject({ level: 'aging', label: '3日前' });
    });

    it('7 日を超えたら stale — 取得が止まったか、相手のサイトから消えたかのどちらか', () => {
      expect(freshnessOf('2026-08-01', today)).toMatchObject({ days: 7, level: 'stale', label: '7日前' });
      expect(freshnessOf('2026-07-18', today)).toMatchObject({ days: 21, level: 'stale', label: '21日前' });
    });

    it('境界: 6 日は aging、7 日から stale', () => {
      expect(freshnessOf('2026-08-02', today).level).toBe('aging');
      expect(freshnessOf('2026-08-01', today).level).toBe('stale');
    });

    it('日付が無い・壊れているときは stale として扱う（黙って新鮮に見せない）', () => {
      expect(freshnessOf(null, today)).toMatchObject({ level: 'stale', label: '取得日不明' });
      expect(freshnessOf('', today)).toMatchObject({ level: 'stale' });
      expect(freshnessOf('壊れた値', today)).toMatchObject({ level: 'stale' });
    });

    it('時刻を混ぜない — 同じ日は時刻によらず 0 日前', () => {
      const lateNight = new Date(2026, 7, 8, 23, 59);
      const earlyMorning = new Date(2026, 7, 8, 0, 1);
      expect(freshnessOf('2026-08-08', lateNight).days).toBe(0);
      expect(freshnessOf('2026-08-08', earlyMorning).days).toBe(0);
    });
  });

  describe('同じ自社品目を指す複数の見積もり', () => {
    // 真鍮A（付物無）は実際に 3 行から指されている
    const rows = [
      q({ id: 1, competitorCode: 'SHINEI', productName: '真鍮A（付き物なし）', mappedProductName: '真鍮A（付物無）', price: 1380 }),
      q({ id: 2, competitorCode: 'OHATA', productName: '真鍮コイン(メダル)', mappedProductName: '真鍮A（付物無）', price: 1340 }),
      q({ id: 3, competitorCode: 'OHATA', productName: '真鍮/黄銅', mappedProductName: '真鍮A（付物無）', price: 1450 }),
      q({ id: 4, competitorCode: 'SHINEI', productName: '鉄くず', mappedProductName: '鉄くず', price: 46 }),
      q({ id: 5, competitorCode: 'SHINEI', productName: '基盤A', mappedProductName: null, price: 800 }),
    ];

    it('自社品目ごとに束ねる', () => {
      const m = quotesByOurProduct(rows);
      expect(m.get('真鍮A（付物無）')).toHaveLength(3);
      expect(m.get('鉄くず')).toHaveLength(1);
    });

    it('対応なしの行は束ねない（null をキーにしない）', () => {
      const m = quotesByOurProduct(rows);
      expect(m.has('null')).toBe(false);
      expect([...m.keys()]).toEqual(['真鍮A（付物無）', '鉄くず']);
    });
  });

  describe('グループ見出しの日付', () => {
    it('揃っていればその日付', () => {
      expect(groupDateLabel([q({ id: 1 }), q({ id: 2 })])).toBe('2026-08-08');
    });

    it('割れていれば範囲で出す — 1 個だけ貼ると混在に気づけない', () => {
      const items = [
        q({ id: 1, priceDate: '2026-08-08' }),
        q({ id: 2, priceDate: '2026-07-18' }),
        q({ id: 3, priceDate: '2026-08-01' }),
      ];
      expect(groupDateLabel(items)).toBe('2026-07-18 〜 2026-08-08');
    });

    it('日付が 1 つも無ければ null', () => {
      expect(groupDateLabel([])).toBeNull();
    });
  });
});
