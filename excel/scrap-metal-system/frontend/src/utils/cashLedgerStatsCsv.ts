/**
 * 出納帳の統計区 — 統計 CSV 出力。
 *
 * <p><b>明細 CSV（{@link ./cashLedgerCsv}）とは完全に独立したモジュール</b>。
 * 大王の要望「統計 CSV は新しいボタンで、明細 CSV とは別に出す」をそのままファイルの
 * 独立として表す — 同じファイルに機能を足すと、統計の都合で明細の列やエスケープ規則を
 * うっかり変えてしまう経路が生まれる（税理士向け3本の教訓と同じ理由）。</p>
 *
 * <p>複数の表（KPI・支払方法構成・顧客別・新旧客・曜日別・毎日の推移・品目別）を
 * 1本の CSV に「見出し行＋空行」で連ねる、大王が Excel で見開く前提の人間向け形式。
 * プログラムでの再解析は想定しない（各表の列数が違うため）。</p>
 */

import type { CashDeposit } from '../types';
import type {
  LedgerTotals,
  LedgerShareRow,
  LedgerCustomerShare,
  LedgerCustomerMix,
  LedgerWeekdayBucket,
  LedgerDailyPoint,
} from './cashLedgerStats';
import type { LedgerDelta } from './cashLedgerDelta';
import type { LedgerProductSummaryRow } from '../types';

const cell = (v: string | number | null | undefined): string => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const row = (...cells: (string | number | null | undefined)[]): string => cells.map(cell).join(',');

/**
 * CSV に書く環比基準のラベル。<b>対外の取り決め — 画面の言語で変えない</b>。
 *
 * <p>三言語化（2026-09-01）で画面側の同名ラベルは {@code t()} 経由になった。
 * CSV 側の文言はこのモジュールが自分で持ち、呼び出し側は
 * {@code CSV_DELTA_LABELS[range.mode]} を渡す —— 画面で何語を選んでいても
 * CSV には常に同じ日本語が入る（言語で内容が変わったら回帰テストが落ちる）。</p>
 */
export const CSV_DELTA_LABELS = { day: '普段より', month: '先月比' } as const;

export interface LedgerStatsCsvInput {
  /** 見出しに出す期間の呼び名（例: '2026年8月' / '2026-08-18'） */
  periodLabel: string;
  deltaLabel: string;
  totals: LedgerTotals;
  deltas: { count?: LedgerDelta; grossOut?: LedgerDelta } | null;
  paymentMix: readonly LedgerShareRow[];
  customerShare: LedgerCustomerShare;
  customerMix: LedgerCustomerMix;
  weekdayBuckets: readonly LedgerWeekdayBucket[];
  dailyPoints: readonly LedgerDailyPoint[];
  /** 後端がまだ来ていなければ null（セクション自体を出さない） */
  productSummary: readonly LedgerProductSummaryRow[] | null;
  /** 未使用（将来 refill の内訳を出す拡張余地として型だけ受けておく） */
  deposits?: readonly CashDeposit[];
}

/** 出納帳の統計CSV本体を組み立てる。純関数 — React・DOM に一切触れない */
export function buildLedgerStatsCsv(input: LedgerStatsCsvInput): string {
  const lines: string[] = [];

  lines.push(row('出納帳統計', input.periodLabel));
  lines.push('');

  lines.push(row('■ 現金は足りているか'));
  lines.push(row('件数', input.totals.count, input.deltas?.count ? `${input.deltas.count.text}（${input.deltaLabel}）` : ''));
  lines.push(row('現金支出', input.totals.cashOut));
  lines.push(row('非現金支出（月結・振込）', input.totals.nonCashOut));
  lines.push(row('支出合計', input.totals.grossOut, input.deltas?.grossOut ? `${input.deltas.grossOut.text}（${input.deltaLabel}）` : ''));
  lines.push(row('現金補充', input.totals.refill));
  lines.push(row('正味重量（kg）', input.totals.weightKg ?? ''));
  lines.push(row('加重平均単価（円/kg）', input.totals.avgUnitPrice ?? ''));
  lines.push('');

  lines.push(row('■ 支払方法の構成'));
  lines.push(row('方法', '件数', '金額', '構成比（％）'));
  for (const r of input.paymentMix) {
    lines.push(row(r.label, r.count, r.total, r.sharePercent.toFixed(1)));
  }
  lines.push('');

  lines.push(row('■ 顧客別（上位）'));
  lines.push(row('顧客', '件数', '金額', '構成比（％）'));
  for (const r of input.customerShare.rows) {
    lines.push(row(r.label, r.count, r.total, r.sharePercent.toFixed(1)));
  }
  if (input.customerShare.others) {
    lines.push(row(input.customerShare.others.label, input.customerShare.others.count, input.customerShare.others.total, input.customerShare.others.sharePercent.toFixed(1)));
  }
  lines.push('');

  lines.push(row('■ 新規・リピート'));
  lines.push(row('今期はじめて（通算）', input.customerMix.firstEverCount, input.customerMix.firstEverTotal));
  lines.push(row('今期はじめて（この期間内）', input.customerMix.firstInRangeCount, input.customerMix.firstInRangeTotal));
  lines.push(row('リピート', input.customerMix.repeatCount, input.customerMix.repeatTotal));
  lines.push(row('顧客不明', input.customerMix.unknownCount));
  lines.push('');

  lines.push(row('■ 曜日別（直近90日・1日平均）'));
  lines.push(row('曜日', '該当日数', '件数合計', '現金支出合計', '1日平均件数', '1日平均現金支出'));
  for (const b of input.weekdayBuckets) {
    lines.push(row(b.label, b.dayCount, b.count, b.total, b.avgCount.toFixed(1), b.avgTotal.toFixed(0)));
  }
  lines.push('');

  lines.push(row('■ 毎日の推移'));
  lines.push(row('日付', '件数', '現金支出', '非現金支出', '現金補充'));
  for (const p of input.dailyPoints) {
    lines.push(row(p.date, p.count, p.cashOut, p.nonCashOut, p.refill));
  }

  if (input.productSummary) {
    lines.push('');
    lines.push(row('■ 品目別'));
    lines.push(row('品目', '単位', '件数', '正味重量', '金額', '加重平均単価（円/kg）'));
    for (const r of input.productSummary) {
      lines.push(row(r.productName, r.unit, r.count, r.totalWeight, r.totalAmount, r.avgUnitPrice ?? ''));
    }
  }

  // BOM + CRLF。Excel が UTF-8 と気付かず文字化けするのを防ぐ（cashLedgerCsv.ts と同じ規則）
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** ファイル名。単日は1つの日付、期間は両端。明細CSVの `出納帳_*` とは別の接頭辞にする */
export function ledgerStatsCsvFileName(dateFrom: string, dateTo?: string | null): string {
  if (!dateTo || dateTo === dateFrom) return `出納帳統計_${dateFrom}.csv`;
  return `出納帳統計_${dateFrom}_${dateTo}.csv`;
}
