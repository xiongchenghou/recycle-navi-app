import { describe, it, expect } from 'vitest';
import type { DailyCashSummary } from '../types';
import { deriveBalanceStrip, type BalanceStrip } from './cashBalanceStrip';
import { cashFormulaTerms } from './cashFormulaTerms';

function summaryOf(over: Partial<DailyCashSummary> = {}): DailyCashSummary {
  return {
    date: '2026-09-02',
    totalDeposits: 0,
    totalSlipPayments: 0,
    totalExpenses: 0,
    ledgerCount: 0,
    expectedRemaining: 0,
    cashCount: null,
    ...over,
  };
}

/** 繰越の鎖が繋がっている日の帯 */
function trackedStrip(opening: number, expected: number): BalanceStrip {
  return { kind: 'tracked', carry: 'ok', carryDate: '2026-09-01', opening, expected };
}

describe('cashFormulaTerms（検算の式の項）', () => {
  it('繰越は tracked の帯からだけ取る', () => {
    const summary = summaryOf({
      openingBalance: 1_000_000,
      openingBalanceDate: '2026-09-01',
      expectedRemaining: 1_200_000,
    });
    const terms = cashFormulaTerms(summary, deriveBalanceStrip(summary, false)!);
    expect(terms.opening).toBe(1_000_000);
    expect(terms.expected).toBe(1_200_000);
    expect(terms.hasBaseline).toBe(true);
  });

  it('繰越の基準が無い日は繰越 0・hasBaseline=false（差額を出させない）', () => {
    // 本番の 2026-09-01 と同じ形: 開始残高の記録が無く、支払だけ大量にある日
    const summary = summaryOf({
      totalSlipPayments: 2_640_187,
      totalCashSlipPayments: 2_640_187,
      expectedRemaining: -2_640_187,
    });
    const strip = deriveBalanceStrip(summary, false)!;
    expect(strip.kind).toBe('no-baseline');

    const terms = cashFormulaTerms(summary, strip);
    expect(terms.opening).toBe(0);
    expect(terms.hasBaseline).toBe(false);
    // 数字そのものは出す（事実として存在する）
    expect(terms.cashSlipPayments).toBe(2_640_187);
    expect(terms.expected).toBe(-2_640_187);
  });

  it('期間モードの帯でも繰越は 0 に倒す', () => {
    const summary = summaryOf({ expectedRemaining: 500 });
    const terms = cashFormulaTerms(summary, { kind: 'range', net: 500 });
    expect(terms.opening).toBe(0);
  });

  it('totalCashSlipPayments が undefined（旧後端）なら totalSlipPayments へフォールバックする', () => {
    const summary = summaryOf({ totalSlipPayments: 80_000 });
    expect(summary.totalCashSlipPayments).toBeUndefined();

    const terms = cashFormulaTerms(summary, trackedStrip(100_000, 20_000));
    expect(terms.cashSlipPayments).toBe(80_000);
    expect(terms.nonCashSlipPayments).toBe(0);
  });

  it('現金以外の伝票支払は差し引きで出す（残高には効かない注記用）', () => {
    const summary = summaryOf({ totalSlipPayments: 100_000, totalCashSlipPayments: 60_000 });
    const terms = cashFormulaTerms(summary, trackedStrip(100_000, 40_000));
    expect(terms.cashSlipPayments).toBe(60_000);
    expect(terms.nonCashSlipPayments).toBe(40_000);
  });

  it('現金 > 全体という壊れた組み合わせでも非現金は負にならない', () => {
    const summary = summaryOf({ totalSlipPayments: 10_000, totalCashSlipPayments: 30_000 });
    const terms = cashFormulaTerms(summary, trackedStrip(0, 0));
    expect(terms.nonCashSlipPayments).toBe(0);
  });

  it('totalCashPayablePayments が undefined なら 0', () => {
    const summary = summaryOf({});
    expect(summary.totalCashPayablePayments).toBeUndefined();
    expect(cashFormulaTerms(summary, trackedStrip(0, 0)).cashPayablePayments).toBe(0);
  });

  it('買掛金の現金支払が 0 の日はその項を出さない', () => {
    const zero = summaryOf({ totalCashPayablePayments: 0 });
    expect(cashFormulaTerms(zero, trackedStrip(0, 0)).showPayableTerm).toBe(false);

    const missing = summaryOf({});
    expect(cashFormulaTerms(missing, trackedStrip(0, 0)).showPayableTerm).toBe(false);
  });

  it('買掛金の現金支払が発生した日だけ項が現れる', () => {
    const summary = summaryOf({ totalCashPayablePayments: 30_000 });
    const terms = cashFormulaTerms(summary, trackedStrip(0, -30_000));
    expect(terms.showPayableTerm).toBe(true);
    expect(terms.cashPayablePayments).toBe(30_000);
  });

  it('入金も 0 の日は項を出さない・入った日だけ出す', () => {
    expect(cashFormulaTerms(summaryOf({ totalDeposits: 0 }), trackedStrip(0, 0)).showDepositTerm).toBe(false);
    const withDeposit = cashFormulaTerms(summaryOf({ totalDeposits: 500_000 }), trackedStrip(0, 500_000));
    expect(withDeposit.showDepositTerm).toBe(true);
    expect(withDeposit.deposits).toBe(500_000);
  });

  it('式が閉じる: 繰越 ＋ 入金 − 現金支払 − 買掛金現金 ＝ 理論残高', () => {
    const summary = summaryOf({
      totalDeposits: 500_000,
      totalSlipPayments: 320_000,
      totalCashSlipPayments: 300_000,
      totalCashPayablePayments: 30_000,
      openingBalance: 1_000_000,
      openingBalanceDate: '2026-09-01',
      expectedRemaining: 1_170_000,
      totalExpenses: 9_999, // 経費は式に入らない（小口現金は別の財布）
    });
    const t = cashFormulaTerms(summary, deriveBalanceStrip(summary, false)!);
    expect(t.opening + t.deposits - t.cashSlipPayments - t.cashPayablePayments).toBe(t.expected);
  });
});

/**
 * 口径の二重実装を機械で禁じる。
 *
 * <p>この 4 行はもともと `components/cash/BalanceFormulaStrip.tsx` の冒頭にあった。
 * 現金日結の画面が自前で書き直すと、同じ会社の同じ日に理論残高が 2 つ生まれる。</p>
 *
 * <p>SPEC.md §8-C の最終形は「BalanceFormulaStrip も cashFormulaTerms を通す」なので、
 * <b>部品側が共有関数を使うようになったらそれで合格</b>とする（この守衛が
 * リファクタの邪魔をしないように、両方の姿を許す）。</p>
 */
const TERMS_SOURCE = import.meta.glob('./cashFormulaTerms.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const STRIP_SOURCE = import.meta.glob('../components/cash/BalanceFormulaStrip.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const CALIBER = [
  'summary.totalCashSlipPayments ?? summary.totalSlipPayments',
  // 新式の日は実付額ではなく出納帳の現金合計との差（2026-10-08・印紙代を非現金に化けさせない）
  'Math.max(0, summary.totalSlipPayments - cashLedgerAmount)',
  'summary.totalCashPayablePayments ?? 0',
  'summary.totalDeposits ?? 0',
];

function only(sources: Record<string, string>): string {
  const values = Object.values(sources);
  return values.length === 1 ? values[0] : '';
}

describe('cashFormulaTerms — 締め忘れの空白（carryStale）', () => {
  /** 繰越元は 8月30日。間の 8月31日 に現金が動いたので後端が警告を返している日 */
  const gappedSummary = () => summaryOf({
    openingBalance: 1_633_185,
    openingBalanceDate: '2026-08-30',
    totalSlipPayments: 500_000,
    totalCashSlipPayments: 500_000,
    expectedRemaining: 1_133_185,
    prevCloseWarning: '前回の締めは 8月30日 です。',
  });

  it('繰越元と今日の間に締め忘れがあれば carryStale・comparable=false', () => {
    const summary = gappedSummary();
    const strip = deriveBalanceStrip(summary, false) as BalanceStrip;
    const terms = cashFormulaTerms(summary, strip);

    // 基準そのものはある（開始残高は繰り越されている）
    expect(terms.hasBaseline).toBe(true);
    expect(terms.opening).toBe(1_633_185);
    // しかし引き算の両辺の日付が違うので比べてはいけない
    expect(terms.carryStale).toBe(true);
    expect(terms.comparable).toBe(false);
  });

  it('警告が無ければ carryStale ではない（休業日の空白で誤報しない）', () => {
    const summary = summaryOf({
      openingBalance: 1_633_185,
      openingBalanceDate: '2026-08-30',
      expectedRemaining: 1_633_185,
    });
    const strip = deriveBalanceStrip(summary, false) as BalanceStrip;
    const terms = cashFormulaTerms(summary, strip);

    expect(terms.carryStale).toBe(false);
    expect(terms.comparable).toBe(true);
  });

  it('繰越の基準がそもそも無い日は carryStale ではなく hasBaseline=false', () => {
    const summary = summaryOf({
      openingBalance: 0,
      openingBalanceDate: null,
      totalSlipPayments: 2_640_187,
      totalCashSlipPayments: 2_640_187,
      expectedRemaining: -2_640_187,
    });
    const strip = deriveBalanceStrip(summary, false) as BalanceStrip;
    const terms = cashFormulaTerms(summary, strip);

    expect(terms.hasBaseline).toBe(false);
    expect(terms.carryStale).toBe(false);
    expect(terms.comparable).toBe(false);
  });
});

describe('口径の一本化（BalanceFormulaStrip との二重実装を禁じる）', () => {
  it('cashFormulaTerms.ts が 4 つの口径をそのまま持っている', () => {
    const src = only(TERMS_SOURCE);
    expect(src, 'cashFormulaTerms.ts を読めていない').not.toBe('');
    for (const line of CALIBER) {
      expect(src, `口径が書き換わっている: ${line}`).toContain(line);
    }
  });

  it('BalanceFormulaStrip は同じ口径か、共有関数を通しているかのどちらか', () => {
    const src = only(STRIP_SOURCE);
    expect(src, 'BalanceFormulaStrip.tsx を読めていない').not.toBe('');

    const usesShared = src.includes('cashFormulaTerms');
    if (usesShared) return; // SPEC §8-C の最終形

    for (const line of CALIBER) {
      expect(src, `部品側の口径が日結側と食い違っている: ${line}`).toContain(line);
    }
  });
});

describe('cashFormulaTerms — 手で決めた開始残高（Q-20260926-16）', () => {
  it('繰越の記録が無い日でも、手で決めていれば基準あり・差額を出す', () => {
    const summary = summaryOf({
      openingBalance: 300_000,
      openingSource: 'MANUAL',
      carriedBalance: 0,
      expectedRemaining: 250_000,
    });
    const strip = deriveBalanceStrip(summary, false)!;
    expect(strip.kind).toBe('tracked');
    const terms = cashFormulaTerms(summary, strip);
    expect(terms.opening).toBe(300_000);
    expect(terms.hasBaseline).toBe(true);
    expect(terms.comparable).toBe(true);
  });

  it('手で 0 円と決めた日も「基準なし」に倒さない（0 は 0 として扱う）', () => {
    const summary = summaryOf({ openingBalance: 0, openingSource: 'MANUAL', expectedRemaining: -5_000 });
    const strip = deriveBalanceStrip(summary, false)!;
    expect(strip.kind).toBe('tracked');
    expect(cashFormulaTerms(summary, strip).comparable).toBe(true);
  });

  it('締め忘れの日があっても、手で決めた開始残高なら差額は出す（警告は残る）', () => {
    const summary = summaryOf({
      openingBalance: 300_000,
      openingBalanceDate: '2026-08-30',
      openingSource: 'MANUAL',
      prevCloseWarning: '前回の締めは 8月30日 です。…',
      expectedRemaining: 300_000,
    });
    const strip = deriveBalanceStrip(summary, false)!;
    const terms = cashFormulaTerms(summary, strip);
    expect(terms.carryStale).toBe(true);
    expect(terms.comparable).toBe(true);
  });

  it('引き継ぎ（CARRY）で締め忘れがあれば従来どおり差額を出さない', () => {
    const summary = summaryOf({
      openingBalance: 300_000,
      openingBalanceDate: '2026-08-30',
      openingSource: 'CARRY',
      prevCloseWarning: '前回の締めは 8月30日 です。…',
      expectedRemaining: 300_000,
    });
    const terms = cashFormulaTerms(summary, deriveBalanceStrip(summary, false)!);
    expect(terms.comparable).toBe(false);
  });

  it('新式の日: 非現金は出納帳の現金合計との差（印紙代を非現金に化けさせない）／買掛の現金支払は項に出さない', () => {
    const summary = summaryOf({
      formulaVersion: 2,
      totalSlipPayments: 100_000, // 全支払方法の伝票合計
      cashSlipLedgerAmount: 80_000, // 出納帳の現金合計
      totalCashSlipPayments: 79_800, // 実付額（印紙 200 を引いた後）
      stampDeductionTotal: 200,
      totalCashPayablePayments: 5_000,
      expectedRemaining: 20_200,
    });
    const terms = cashFormulaTerms(summary, deriveBalanceStrip(summary, false)!);
    expect(terms.cashSlipPayments).toBe(79_800);
    expect(terms.nonCashSlipPayments).toBe(20_000); // 100,000 − 80,000（79,800 との差の 20,200 ではない）
    expect(terms.showPayableTerm).toBe(false);
  });

  it('v3 の日（formulaVersion 3）も新式と同じく買掛の現金支払を項に出さない', () => {
    const summary = summaryOf({ formulaVersion: 3, totalSlipPayments: 100_000, totalCashSlipPayments: 80_000, totalCashPayablePayments: 5_000 });
    expect(cashFormulaTerms(summary, deriveBalanceStrip(summary, false)!).showPayableTerm).toBe(false);
  });

  it('旧式の日（formulaVersion 1・欠落）は従来どおり: 非現金＝総額−現金、買掛の現金支払は項に出る', () => {
    const summary = summaryOf({
      formulaVersion: 1,
      totalSlipPayments: 100_000,
      totalCashSlipPayments: 80_000,
      totalCashPayablePayments: 5_000,
    });
    const terms = cashFormulaTerms(summary, deriveBalanceStrip(summary, false)!);
    expect(terms.nonCashSlipPayments).toBe(20_000);
    expect(terms.showPayableTerm).toBe(true);
  });
});
