import type { DailyCashSummary } from '../types';
import { deriveBalanceStrip } from './cashBalanceStrip';

/**
 * 出納帳（/ledger）の摘要条 40px に載せる一行算式。
 *
 * <p>式の 4 項は {@link BalanceFormulaStrip} と<b>同じ口径</b>（現金伝票は
 * `totalCashSlipPayments`、無ければ `totalSlipPayments`／買掛金現金は発生した日だけ）。
 * 口径をここで作り直さない — 展開したときの 4 枚と 1 円も違えてはいけない。</p>
 */

export interface LedgerFormulaTerm {
  op: '' | '＋' | '−';
  label: 'carry' | 'refill' | 'cashSlip' | 'payableCash';
  amount: number;
}

export interface LedgerFormulaChip {
  /** 範囲（月）か、単日か */
  kind: 'range' | 'tracked' | 'no-baseline';
  terms: LedgerFormulaTerm[];
  /** 右端の結論（繰越込みの理論残高／期間の増減／本日の現金の動き） */
  result: number;
}

export function buildLedgerFormulaChip(
  summary: DailyCashSummary | null,
  isRangeMode: boolean
): LedgerFormulaChip | null {
  const strip = deriveBalanceStrip(summary, isRangeMode);
  if (!summary || !strip) return null;
  const cashSlip = summary.totalCashSlipPayments ?? summary.totalSlipPayments;
  const payableCash = summary.totalCashPayablePayments ?? 0;
  const deposits = summary.totalDeposits ?? 0;

  const terms: LedgerFormulaTerm[] = [];
  if (strip.kind === 'tracked') terms.push({ op: '', label: 'carry', amount: strip.opening });
  terms.push({ op: terms.length ? '＋' : '', label: 'refill', amount: deposits });
  terms.push({ op: '−', label: 'cashSlip', amount: cashSlip });
  if (payableCash !== 0) terms.push({ op: '−', label: 'payableCash', amount: payableCash });

  const result = strip.kind === 'tracked' ? strip.expected : strip.net;
  return { kind: strip.kind, terms, result };
}
