import { describe, it, expect } from 'vitest';
import { buildLedgerStatsCsv, ledgerStatsCsvFileName, type LedgerStatsCsvInput } from './cashLedgerStatsCsv';

function baseInput(overrides: Partial<LedgerStatsCsvInput> = {}): LedgerStatsCsvInput {
  return {
    periodLabel: '2026年8月',
    deltaLabel: '先月比',
    totals: { count: 10, cashOut: 100000, nonCashOut: 20000, grossOut: 120000, refill: 500000, weightKg: 3000, avgUnitPrice: 40 },
    deltas: null,
    paymentMix: [],
    customerShare: { rows: [], others: null, totalCustomers: 0, topShare: 0 },
    customerMix: { firstEverCount: 0, firstEverTotal: 0, firstInRangeCount: 0, firstInRangeTotal: 0, repeatCount: 0, repeatTotal: 0, unknownCount: 0 },
    weekdayBuckets: [],
    dailyPoints: [],
    productSummary: null,
    ...overrides,
  };
}

describe('buildLedgerStatsCsv', () => {
  it('BOM + CRLF で出す（明細CSVと同じ規則）', () => {
    const csv = buildLedgerStatsCsv(baseInput());
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('\r\n');
    expect(csv).not.toMatch(/[^\r]\n/); // 裸の \n が無い（すべて \r\n）
  });

  it('KPIセクションに件数・支出・重量・単価が出る', () => {
    const csv = buildLedgerStatsCsv(baseInput());
    expect(csv).toContain('件数,10');
    expect(csv).toContain('現金支出,100000');
    expect(csv).toContain('正味重量（kg）,3000');
    expect(csv).toContain('加重平均単価（円/kg）,40');
  });

  it('環比があれば括弧書きで添える。無ければ空欄', () => {
    const withDelta = buildLedgerStatsCsv(baseInput({
      deltas: { grossOut: { diff: 1000, percent: 10, tone: 'up', text: '+10%' } },
    }));
    expect(withDelta).toContain('+10%（先月比）');

    const withoutDelta = buildLedgerStatsCsv(baseInput({ deltas: null }));
    // 支出合計の行に環比欄が空で出る（末尾カンマの直後が改行）
    expect(withoutDelta).toMatch(/支出合計,120000,\r\n/);
  });

  it('品目別は productSummary が null なら丸ごと出さない', () => {
    const csv = buildLedgerStatsCsv(baseInput({ productSummary: null }));
    expect(csv).not.toContain('■ 品目別');
  });

  it('品目別は productSummary があればセクションごと出す（金額は按分せず実数のまま）', () => {
    const csv = buildLedgerStatsCsv(baseInput({
      productSummary: [{ productName: '銅線', unit: 'kg', count: 3, totalWeight: 300, totalAmount: 15000, avgUnitPrice: 50, slipIds: [1, 2, 3] }],
    }));
    expect(csv).toContain('■ 品目別');
    expect(csv).toContain('銅線,kg,3,300,15000,50');
  });

  it('カンマ・改行を含む顧客名はダブルクォートで囲む（明細CSVと同じエスケープ規則）', () => {
    const csv = buildLedgerStatsCsv(baseInput({
      customerShare: { rows: [{ key: 'A', label: '田中,商店', count: 1, total: 1000, sharePercent: 100 }], others: null, totalCustomers: 1, topShare: 100 },
    }));
    expect(csv).toContain('"田中,商店"');
  });
});

describe('ledgerStatsCsvFileName', () => {
  it('単日は1つの日付・接頭辞は「出納帳統計」（明細CSVの「出納帳」とは別物）', () => {
    expect(ledgerStatsCsvFileName('2026-08-18', '2026-08-18')).toBe('出納帳統計_2026-08-18.csv');
    expect(ledgerStatsCsvFileName('2026-08-18')).toBe('出納帳統計_2026-08-18.csv');
  });

  it('期間は両端', () => {
    expect(ledgerStatsCsvFileName('2026-08-01', '2026-08-31')).toBe('出納帳統計_2026-08-01_2026-08-31.csv');
  });
});
