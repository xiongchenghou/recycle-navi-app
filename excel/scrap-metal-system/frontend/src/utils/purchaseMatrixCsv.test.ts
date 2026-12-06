import { describe, it, expect } from 'vitest';
import { buildPurchaseMatrixCsv, purchaseMatrixCsvFileName } from './purchaseMatrixCsv';
import type { PurchaseMatrixResponse, PurchaseMatrixBreakdownRow } from '../types';

const data: PurchaseMatrixResponse = {
  products: ['鉄くず', '銅A'],
  rows: [
    {
      bucketLabel: '2026-09-01',
      bucketStart: '2026-09-01',
      bucketEnd: '2026-09-01',
      cells: {
        '鉄くず': { weight: 120.5, amount: 5400, count: 2, avgUnitPrice: 44.81, quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 120.5 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
        '銅A': { weight: 10, amount: 17930, count: 1, avgUnitPrice: 1793, quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 10 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
      },
      totalWeight: 130.5,
      totalAmount: 23330,
      totalCount: 3,
      avgUnitPrice: 178.77,
      quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 130.5 }], unknownUnitRows: 0, missingDetailSlips: 0 },
    },
    {
      bucketLabel: '2026-09-02',
      bucketStart: '2026-09-02',
      bucketEnd: '2026-09-02',
      cells: { '鉄くず': { weight: 80, amount: 3600, count: 1, avgUnitPrice: 45, quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 80 }], unknownUnitRows: 0, missingDetailSlips: 0 } } },
      totalWeight: 80,
      totalAmount: 3600,
      totalCount: 1,
      avgUnitPrice: 45,
      quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 80 }], unknownUnitRows: 0, missingDetailSlips: 0 },
    },
  ],
  productTotals: [
    { productName: '鉄くず', unit: 'kg', totalWeight: 200.5, totalAmount: 9000, avgUnitPrice: 44.89, prevPeriodDeltaPct: 5.2, prevPeriodUnitPriceDeltaPct: 1.1, unitPriceEligible: true, category: '鉄類', categoryConflict: false, quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 200.5 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
    { productName: '銅A', unit: 'kg', totalWeight: 10, totalAmount: 17930, avgUnitPrice: 1793, prevPeriodDeltaPct: null, prevPeriodUnitPriceDeltaPct: null, unitPriceEligible: true, category: '鉄類', categoryConflict: false, quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 10 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
  ],
  grand: { totalWeight: 210.5, totalAmount: 26930, totalCount: 4, prevPeriodDeltaPct: null, avgUnitPrice: 127.93, prevPeriodUnitPriceDeltaPct: null, quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 210.5 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
    categoryTotals: [],
};

const breakdown: PurchaseMatrixBreakdownRow[] = [
  { paymentMethod: 'CASH', totalWeight: 210.5, totalAmount: 26930, quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 210.5 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
];

function build(): string {
  return buildPurchaseMatrixCsv({
    periodLabel: '2026-09-01 〜 2026-09-02',
    granularityLabel: '日',
    data,
    breakdown,
  });
}

describe('buildPurchaseMatrixCsv', () => {
  it('BOM + CRLF(Excel が UTF-8 を取り違えないための前端の流儀)', () => {
    const csv = build();
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('\r\n');
    expect(csv.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('単位別数量・金額・件数を別々の表として出す', () => {
    const csv = build();
    // 日本語の記号は全角(V32/V33 の表記規約。fullWidthConvention.test.ts が全ソースを走査する)
    expect(csv).toContain('数量（kg）');
    expect(csv).toContain('金額（円）');
    expect(csv).toContain('件数');
  });

  it('取引の無い升目は 0 ではなく空欄(「取引が無い」と「0円で買った」は別物)', () => {
    const csv = build();
    // 2026-09-02 は銅Aの取引が無い → 行末が空欄で合計へ続く
    expect(csv).toContain('2026-09-02,80,,80');
  });

  it('平均単価が出せない品目は空欄(0 と区別する)', () => {
    const csv = buildPurchaseMatrixCsv({
      periodLabel: 'x', granularityLabel: '日', breakdown,
      data: {
        ...data,
        productTotals: [
          { productName: '鉄くず', unit: '本', totalWeight: 0, totalAmount: 500, avgUnitPrice: null, prevPeriodDeltaPct: null, prevPeriodUnitPriceDeltaPct: null, unitPriceEligible: false, category: '未分類', categoryConflict: false, quantityBreakdown: { quantities: [{ unit: '本', quantity: 2 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
        ],
        products: ['鉄くず'],
      },
    });
    expect(csv).toContain('鉄くず,2 本,500,,');
  });

  it('kg と 本を別々の数量マトリクスに出し、加算しない', () => {
    const mixedData: PurchaseMatrixResponse = {
      ...data,
      rows: [{
        ...data.rows[0], totalWeight: 122.5,
        cells: {
          ...data.rows[0].cells,
          タイヤ: { weight: 2, amount: 1000, count: 1, avgUnitPrice: null, quantityBreakdown: { quantities: [{ unit: '本', quantity: 2 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
        },
        quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 130.5 }, { unit: '本', quantity: 2 }], unknownUnitRows: 0, missingDetailSlips: 0 },
      }],
      products: [...data.products, 'タイヤ'],
      productTotals: [...data.productTotals, { productName: 'タイヤ', unit: '本', totalWeight: 2, totalAmount: 1000, avgUnitPrice: null, prevPeriodDeltaPct: null, prevPeriodUnitPriceDeltaPct: null, unitPriceEligible: false, category: 'タイヤ', categoryConflict: false, quantityBreakdown: { quantities: [{ unit: '本', quantity: 2 }], unknownUnitRows: 0, missingDetailSlips: 0 } }],
      grand: { ...data.grand, totalWeight: 212.5, totalAmount: 27930, totalCount: 5, quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 210.5 }, { unit: '本', quantity: 2 }], unknownUnitRows: 0, missingDetailSlips: 0 } },
    };
    const csv = buildPurchaseMatrixCsv({ periodLabel: 'x', granularityLabel: '日', data: mixedData, breakdown });
    expect(csv).toContain('数量（kg）');
    expect(csv).toContain('数量（本）');
    expect(csv).toContain('全体,210.5 kg · 2 本,27930');
    expect(csv).not.toContain('重量（kg）');
  });

  it('記録時単位を確認できない旧データを kg と推測しない', () => {
    const csv = buildPurchaseMatrixCsv({
      periodLabel: 'x', granularityLabel: '日', breakdown: [],
      data: { ...data, grand: { ...data.grand, quantityBreakdown: undefined } },
    });
    expect(csv).toContain('単位別数量を確認できません');
    expect(csv).not.toContain('数量（kg）');
  });

  it('見出しは画面の言語に関わらず固定の日本語(対外の取り決め)', () => {
    const csv = build();
    expect(csv).toContain('仕入記録');
    expect(csv).toContain('品目別の合計');
    expect(csv).toContain('支払方法内訳');
    expect(csv).toContain('現金');
  });

  it('カンマや引用符を含む品名は RFC4180 で囲う', () => {
    const csv = buildPurchaseMatrixCsv({
      periodLabel: 'x', granularityLabel: '日', breakdown: [],
      data: { ...data, products: ['雑線(銅率:70%),特別'], rows: [], productTotals: [] },
    });
    expect(csv).toContain('"雑線(銅率:70%),特別"');
  });

  it('支払方法内訳が空なら節ごと出さない(空の見出しだけ残さない)', () => {
    const csv = buildPurchaseMatrixCsv({
      periodLabel: 'x', granularityLabel: '日', data, breakdown: [],
    });
    expect(csv).not.toContain('支払方法内訳');
  });
});

describe('purchaseMatrixCsvFileName', () => {
  it('期間がファイル名に入る(複数期間を書き出しても上書きされない)', () => {
    expect(purchaseMatrixCsvFileName('2026-09-01', '2026-09-02'))
      .toBe('仕入記録_2026-09-01_2026-09-02.csv');
  });
});
