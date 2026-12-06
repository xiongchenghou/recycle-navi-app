/**
 * 出納帳の統計区 — 「印刷済みだが支払確定されていない」伝票の一覧。
 *
 * <p>大王の実際の業務: 印刷した瞬間はまだ支払っていない。確認ダイアログを
 * 押して初めて現金が渡る。だから「印刷済み・未確定」は異常ではなく作業中の
 * 正常状態 — <b>ここで扱うのは「跨日」のものだけ</b>（当日中に処理される見込みが
 * 高いものを毎回警告に出すと、そのうち誰も見なくなる）。</p>
 *
 * <p>⚠️ 新しい後端 API は使わない（第二批 Step6 の方針）。既存の
 * `slipApi.searchPaged({ status: 'PRINTED', slipType: 'PURCHASE', ... })` で
 * 取得したものを、ここで「24時間経過」だけ絞る。</p>
 */

import type { Slip } from '../types';
import { buildHistoryUrl } from './historyLinks';

export interface PendingSlipRow {
  slipId: number;
  slipNo: number;
  customerName: string;
  plateNo: string;
  totalAmount: number;
  printedAt: string;
  /** 印刷からの経過時間（時間単位、小数可） */
  elapsedHours: number;
  /** Excel(VBA) 同期で作られた伝票か（一覧の「Excel／Web」札）。後端が言わない古い応答は undefined＝札なし */
  fromExcel?: boolean;
  /** 支払方法。記入の前に「現金か月結か」を見せる（旧版はここで落としていた） */
  paymentMethod?: Slip['paymentMethod'];
  /** 伝票の版数（楽観ロック）。作廃・記入の応答照合に使う */
  version?: number;
  /** 取引日 YYYY-MM-DD。🔴「出納帳へ記入」はこの日の分として入る（今日ではない） */
  transactionDate?: string;
}

const DEFAULT_THRESHOLD_HOURS = 24;

/**
 * 印刷済み・未確定の伝票から「跨日」のものだけを選ぶ。
 *
 * <p><b>`now` は引数で受け取る</b>（実時計を直接掴むとテストが実行日に依存して
 * 壊れる）。閾値ちょうど（例: 24時間0分0秒）は<b>含まない</b> — 「超過」は
 * 厳密に閾値より後。</p>
 */
export function selectPendingSlips(
  slips: readonly (Pick<Slip, 'id' | 'slipNo' | 'customerName' | 'plateNo' | 'totalAmount' | 'printedAt' | 'status' | 'slipType'> &
    Partial<Pick<Slip, 'paymentMethod' | 'version' | 'transactionDate'>> & { fromExcel?: boolean })[],
  now: Date,
  thresholdHours: number = DEFAULT_THRESHOLD_HOURS
): PendingSlipRow[] {
  const rows: PendingSlipRow[] = [];
  for (const s of slips) {
    if (s.status !== 'PRINTED') continue; // 支払確定済み・下書き・作廃は対象外
    if (s.slipType === 'SALE') continue; // 出納帳は買いのみ。売りは対象が違う
    if (!s.printedAt) continue;
    const elapsedMs = now.getTime() - new Date(s.printedAt).getTime();
    const elapsedHours = elapsedMs / (1000 * 60 * 60);
    if (elapsedHours <= thresholdHours) continue;
    rows.push({
      slipId: s.id,
      slipNo: s.slipNo,
      customerName: s.customerName,
      plateNo: s.plateNo,
      totalAmount: s.totalAmount,
      printedAt: s.printedAt,
      elapsedHours,
      fromExcel: s.fromExcel,
      paymentMethod: s.paymentMethod,
      version: s.version,
      transactionDate: s.transactionDate ? s.transactionDate.slice(0, 10) : undefined,
    });
  }
  // 経過時間が長い順 = 緊急度が高い順
  return rows.sort((a, b) => b.elapsedHours - a.elapsedHours);
}

/** 取引履歴で該当の伝票を開くリンク先。伝票Noで絞り込む（TransactionHistory が実際に読むのは `q`） */
export function pendingSlipHref(row: Pick<PendingSlipRow, 'slipNo'>): string {
  return buildHistoryUrl({ slipNo: row.slipNo });
}
