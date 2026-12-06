import { describe, it, expect } from 'vitest';
import {
  fiscalYearOf, fiscalYearLabel, fiscalMonthOf, taxRateLabel, isInclusiveUnitPrice,
  unitPriceInclTax, unitPriceExclTax, grossMinusEmpty, salesRowsToCsv, SALES_CSV_HEADER,
  salesCsvFileName, salesSlipHref,
} from './salesRecords';
import type { SalesRecordRow } from '../api/salesRecords';

function row(p: Partial<SalesRecordRow> = {}): SalesRecordRow {
  return {
    slipId: 1, slipNo: 100, transactionDate: '2026-06-01T10:00:00',
    customerId: 1, customerName: '富山繫', lineNo: 1, productName: '鉄くず', category: '鉄',
    grossWeight: 22220, emptyWeight: 15470, dustRate: null, dustDeduction: 70,
    weightDeduction: null, netWeight: 6680, unitPrice: 49, amount: 327320,
    recordedUnit: 'kg', taxRate: 10, explicitSale: true, ...p,
  };
}

describe('会計年度（9月起算）', () => {
  it('8/31 は前年度、9/1 から新年度', () => {
    expect(fiscalYearOf(new Date(2026, 7, 31))).toBe(2025);  // 8月
    expect(fiscalYearOf(new Date(2026, 8, 1))).toBe(2026);   // 9月
  });

  it('1〜8月は前年度に属する', () => {
    expect(fiscalYearOf(new Date(2026, 0, 15))).toBe(2025);
    expect(fiscalYearOf(new Date(2026, 3, 1))).toBe(2025);
  });

  it('年度ラベル', () => {
    expect(fiscalYearLabel(2026)).toBe('2026年9月 〜 2027年8月');
  });

  it('年度内 index → 実年月（4 で年をまたぐ）', () => {
    expect(fiscalMonthOf(2026, 0)).toEqual({ year: 2026, month: 9 });
    expect(fiscalMonthOf(2026, 3)).toEqual({ year: 2026, month: 12 });
    expect(fiscalMonthOf(2026, 4)).toEqual({ year: 2027, month: 1 });
    expect(fiscalMonthOf(2026, 11)).toEqual({ year: 2027, month: 8 });
  });
});

describe('税率の扱い（旧内税伝票を壊さない）', () => {
  it('null は「10%（内税・旧）」と表示する', () => {
    expect(taxRateLabel(null)).toBe('10%（内税・旧）');
    expect(taxRateLabel(10)).toBe('10%');
    expect(taxRateLabel(8)).toBe('8%');
  });

  it('null の行は単価が税込', () => {
    expect(isInclusiveUnitPrice(null)).toBe(true);
    expect(isInclusiveUnitPrice(10)).toBe(false);
  });

  it('外税なら税込単価を算出できる', () => {
    expect(unitPriceInclTax(49, 10)).toBeCloseTo(53.9, 5);
    expect(unitPriceInclTax(100, 8)).toBeCloseTo(108, 5);
  });

  it('旧内税の単価はそのまま（すでに税込）', () => {
    expect(unitPriceInclTax(53.9, null)).toBe(53.9);
  });

  it('旧内税の税抜単価は算出しない — ÷1.1 は禁止', () => {
    expect(unitPriceExclTax(53.9, null)).toBeNull();
    // 外税ならそのまま税抜
    expect(unitPriceExclTax(49, 10)).toBe(49);
  });

  it('単価が無い行は null のまま', () => {
    expect(unitPriceInclTax(null, 10)).toBeNull();
    expect(unitPriceExclTax(null, null)).toBeNull();
  });
});

describe('重量の導出', () => {
  it('重量 = 総重量 − 空車重量（Excel の式）', () => {
    expect(grossMinusEmpty(22220, 15470)).toBe(6750);
  });

  it('空車重量が無ければ総重量そのまま（小物は直接計量）', () => {
    expect(grossMinusEmpty(100, null)).toBe(100);
  });

  it('総重量が無ければ null', () => {
    expect(grossMinusEmpty(null, 100)).toBeNull();
  });
});

describe('CSV 出力（Excel と同じ列・同じ順）', () => {
  it('見出しが Excel の売鉄記録と逐字一致', () => {
    expect(SALES_CSV_HEADER).toEqual([
      '日付', '品名', '空車重量', '総重量', '重量', 'ダスト引き', '正味重量',
      '単価(税抜き)', '単価(税込み)', '金額計', '買主', '単位',
    ]);
  });

  it('BOM 付き・CRLF（Excel で文字化けしない）', () => {
    const csv = salesRowsToCsv([row()]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('\r\n');
  });

  it('外税行は税抜・税込の両方が入る', () => {
    const csv = salesRowsToCsv([row({ unitPrice: 49, taxRate: 10 })]);
    const line = csv.split('\r\n')[1];
    expect(line).toContain('49.00');   // 税抜
    expect(line).toContain('53.90');   // 税込
  });

  it('旧内税行は税抜欄が空・税込欄に単価（VBA が書いた列と同じ形）', () => {
    const csv = salesRowsToCsv([row({ unitPrice: 53.9, taxRate: null })]);
    const cells = csv.split('\r\n')[1].split(',');
    expect(cells[7]).toBe('');        // 単価(税抜き) は空
    expect(cells[8]).toBe('53.90');   // 単価(税込み)
  });

  it('カンマや引用符を含む品名/買主をエスケープする', () => {
    const csv = salesRowsToCsv([row({ productName: '鉄, くず', customerName: '"テスト"商店' })]);
    expect(csv).toContain('"鉄, くず"');
    expect(csv).toContain('"""テスト""商店"');
  });

  it('日付は Excel と同じく 0 埋めしない', () => {
    const csv = salesRowsToCsv([row({ transactionDate: '2026-06-01T10:00:00' })]);
    expect(csv.split('\r\n')[1]).toMatch(/^2026\/6\/1,/);
  });

  it('既存11列を動かさず記録時単位を末尾に出し、欠損を kg と推測しない', () => {
    const csv = salesRowsToCsv([
      row({ recordedUnit: '本', netWeight: 2 }),
      row({ recordedUnit: null, productName: '旧明細' }),
    ]);
    const lines = csv.replace('﻿', '').trimEnd().split('\r\n');
    expect(lines[1].split(',')[10]).toBe('富山繫');
    expect(lines[1].split(',')[11]).toBe('本');
    expect(lines[2].split(',')[11]).toBe('kg'); // 単位は kg か 本 のみ。空は kg
  });

  it('空配列でも見出しだけの CSV になる', () => {
    const csv = salesRowsToCsv([]);
    expect(csv).toBe('﻿' + SALES_CSV_HEADER.join(',') + '\r\n');
  });
});

describe('ファイル名', () => {
  it('年度指定と単月で名前が変わる', () => {
    expect(salesCsvFileName(2026)).toBe('売鉄記録_FY2026.csv');
    expect(salesCsvFileName(2026, 6)).toBe('売鉄記録_2026年6月.csv');
  });
});

describe('salesSlipHref', () => {
  it('取引履歴へのリンクは q パラメータで作る（slipNo は履歴側の誰も読まない）', () => {
    expect(salesSlipHref(38853)).toBe('/history?q=38853');
  });
});
