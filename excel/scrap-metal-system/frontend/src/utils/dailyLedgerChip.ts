import type { LedgerDailyTotalRow, SlipTabState } from '../types';

/**
 * 開単頁の「本日の出納帳」（Q-20260927-04・大王 09-27 問答卡: 標签栏の右・金額はふだん隠して、
 * マウスを乗せたときだけ出す）。数字は出納帳ページの日合計と同じ接口 {@code /cash/ledger/daily-totals}。
 */
export interface DailyLedgerSummary {
  count: number;
  cash: number;
  nonCash: number;
  total: number;
}

/** 日合計の行（今日 1 日なら 0〜1 行）を 1 つにまとめる。行が無い＝今日はまだ 0 件（取れなかったのとは別） */
export function summarizeDailyTotals(rows: readonly LedgerDailyTotalRow[]): DailyLedgerSummary {
  let count = 0, cash = 0, nonCash = 0;
  for (const r of rows) {
    count += r.count ?? 0;
    cash += Number(r.cashOut ?? 0);
    nonCash += Number(r.nonCashOut ?? 0);
  }
  return { count, cash, nonCash, total: cash + nonCash };
}

/** 金額を隠すときの見せ方。桁数も出さない（桁で大体の額が分かってしまう） */
export const MASKED_AMOUNT = '¥ ･･･';

export function yen(n: number): string {
  return `¥${Math.round(n).toLocaleString('ja-JP')}`;
}

/**
 * 出納帳へ記入した伝票が増えたかの目印。開いているタブのうち記入済の伝票 id を並べる —
 * これが変わったら取り直す（1 分ごとの取り直しを待たずに、記入した直後に数字が動く）。
 */
export function ledgerConfirmedSignature(tabs: readonly Pick<SlipTabState, 'slipStatus' | 'savedSlipId'>[]): string {
  return tabs
    .filter(t => t.slipStatus === 'LEDGER_CONFIRMED' && t.savedSlipId != null)
    .map(t => t.savedSlipId)
    .sort((a, b) => (a as number) - (b as number))
    .join(',');
}
