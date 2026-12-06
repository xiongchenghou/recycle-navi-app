import { describe, expect, it } from 'vitest';
import type { DailyCashSummary } from '../types';
import { buildLedgerFormulaChip } from './ledgerSummaryStrip';
import { parseLedgerRange } from './ledgerRange';

const base: DailyCashSummary = {
  date: '2026-10-09',
  totalDeposits: 300_000,
  totalSlipPayments: 90_000,
  totalCashSlipPayments: 80_000,
  totalCashPayablePayments: 0,
  totalExpenses: 0,
  ledgerCount: 5,
  expectedRemaining: 340_000,
  openingBalance: 120_000,
  openingBalanceDate: '2026-10-08',
  cashCount: null,
} as DailyCashSummary;

describe('buildLedgerFormulaChip — 摘要条の算式は式の帯と同じ口径', () => {
  it('単日・繰越あり: 繰越＋補充−現金伝票＝理論残高（現金伝票は現金口径）', () => {
    const c = buildLedgerFormulaChip(base, false)!;
    expect(c.kind).toBe('tracked');
    expect(c.terms.map((t) => [t.op, t.label, t.amount])).toEqual([
      ['', 'carry', 120_000], ['＋', 'refill', 300_000], ['−', 'cashSlip', 80_000],
    ]);
    expect(c.result).toBe(340_000);
  });
  it('買掛金現金は発生した日だけ第 4 項に出る', () => {
    const c = buildLedgerFormulaChip({ ...base, totalCashPayablePayments: 5_000 }, false)!;
    expect(c.terms.at(-1)).toEqual({ op: '−', label: 'payableCash', amount: 5_000 });
    expect(buildLedgerFormulaChip(base, false)!.terms.some((t) => t.label === 'payableCash')).toBe(false);
  });
  it('月（範囲）は繰越の項が無く、結論は期間の増減', () => {
    const c = buildLedgerFormulaChip({ ...base, expectedRemaining: 220_000 }, true)!;
    expect(c.kind).toBe('range');
    expect(c.terms.map((t) => t.label)).toEqual(['refill', 'cashSlip']);
    expect(c.terms[0].op).toBe('');
    expect(c.result).toBe(220_000);
  });
  it('summary が無ければ null（チップを出さない）', () => {
    expect(buildLedgerFormulaChip(null, false)).toBeNull();
  });
});

describe('parseLedgerRange の既定', () => {
  it("fallback='day' は期間の無い入口を「今日」にする。明示した date/ym は必ず勝つ", () => {
    const today = '2026-10-09';
    expect(parseLedgerRange({}, today, 'day')).toMatchObject({ mode: 'day', dateFrom: today, dateTo: today });
    expect(parseLedgerRange({ date: 'xx', ym: null }, today, 'day').mode).toBe('day'); // 壊れた値も今日へ
    expect(parseLedgerRange({ ym: '2026-08' }, today, 'day')).toMatchObject({ mode: 'month', month: 8 });
    expect(parseLedgerRange({ date: '2026-08-18' }, today, 'day')).toMatchObject({ mode: 'day', dateFrom: '2026-08-18' });
  });
  it('既定（省略）は従来どおり今月 — /cash など他の呼び出し元を変えない', () => {
    expect(parseLedgerRange({}, '2026-10-09').mode).toBe('month');
  });
});
