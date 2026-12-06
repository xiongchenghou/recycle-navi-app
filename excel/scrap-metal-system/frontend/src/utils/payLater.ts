/**
 * 後日払い（PAY_LATER）の判断（大王 2026-09-27 11:1x 問答卡「可以，开始做」）。
 *
 * <p>今日は現金を渡さず、お客様が伝票を持って来た日に払う。後端の正本は
 * `util/PayLaterRule.java`（既定＝翌日・最長 30 日・紙の印）で、ここは画面側の写し。
 * 日付の上限・下限を片方だけ直すと「画面で選べるのに保存で 400」になるので、両方を同時に直すこと。</p>
 *
 * <p>JSX に条件を書かない（並行窓口の作法 ⑦）—— 期日の状態・並び・文言の材料はここだけが持つ。</p>
 */

import type { ContinuationGroup } from '../api/slipContinuation';
import { stampDutyDeductible } from './slipCashAdjustments';

export const PAY_LATER = 'PAY_LATER' as const;

/** お支払予定日は伝票の日から最長この日数まで（大王 09-27：0 窓の判断「最长 30 天」） */
export const PAY_LATER_MAX_DAYS = 30;

export function isPayLater(method?: string | null): boolean {
  return method === PAY_LATER;
}

/** yyyy-MM-dd を暦日として足し引きする（時区に触れない） */
export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** 2 つの yyyy-MM-dd の差（b − a、日数） */
export function daysBetween(a: string, b: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

/** 既定のお支払予定日 = 伝票の日の翌日 */
export function defaultPayLaterDueDate(slipDate: string): string {
  return addDays(slipDate, 1);
}

/** 選べる範囲: 伝票の日〜 30 日後（両端を含む） */
export function payLaterDueBounds(slipDate: string): { min: string; max: string } {
  return { min: slipDate, max: addDays(slipDate, PAY_LATER_MAX_DAYS) };
}

/** 範囲外・形の崩れた値は null（＝保存させない）。空は既定（翌日）として通す */
export function validatePayLaterDueDate(slipDate: string, raw?: string | null): string | null {
  if (!raw) return defaultPayLaterDueDate(slipDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const { min, max } = payLaterDueBounds(slipDate);
  return raw < min || raw > max ? null : raw;
}

// 曜日は自前の表で持つ（toLocaleDateString の weekday は Node の ICU 版で揺れる）
const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

/** 「9/28（月）」—— 紙の印（PayLaterRule.paperMark）と同じ形 */
export function formatPayLaterDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = WEEKDAYS_JA[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}/${d}（${wd}）`;
}

/** 「9/26 14:05」（支払った時刻の表示） */
export function formatPaidAt(paidAt?: string | null): string {
  if (!paidAt) return '';
  const m = paidAt.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return paidAt;
  return `${Number(m[2])}/${Number(m[3])} ${m[4]}:${m[5]}`;
}

export type PayLaterDueKind = 'overdue' | 'today' | 'upcoming';

export interface PayLaterDueState {
  kind: PayLaterDueKind;
  /** overdue なら過ぎた日数、upcoming ならあと何日、today は 0 */
  days: number;
}

export function payLaterDueState(dueDate: string, today: string): PayLaterDueState {
  const diff = daysBetween(today, dueDate);
  if (diff < 0) return { kind: 'overdue', days: -diff };
  if (diff === 0) return { kind: 'today', days: 0 };
  return { kind: 'upcoming', days: diff };
}

export interface PayLaterRowLike {
  slipId: number;
  dueDate?: string | null;
  status?: string | null;
}

/** 未払い一覧の並び: 期限切れ（古い順）→ 今日 → これから（近い順）。後端の ORDER BY due_date と同じ */
export function sortPayLaterRows<T extends PayLaterRowLike>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) =>
    (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') || a.slipId - b.slipId);
}

/** 伝票番号の入力を数字だけへ（全角→半角・空白と No. を落とす）。数字でなければ null */
export function parseSlipNoInput(raw: string): number | null {
  const half = raw.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/^\s*(no\.?|№)\s*/i, '').trim();
  return /^\d{1,9}$/.test(half) ? Number(half) : null;
}

export interface PayLaterSummary {
  dueToday: number;
  overdue: number;
}

/** 首頁・出納帳の提醒を出すか: どちらも 0 なら出さない（常駐「0 件」は有る日の重さを消す） */
export function shouldShowPayLaterBanner(s?: PayLaterSummary | null): boolean {
  return !!s && (s.dueToday > 0 || s.overdue > 0);
}

export type PayLaterPayBlock = 'paid' | 'cancelled' | 'notPrinted' | null;

/**
 * 「支払う」を押させない理由。null なら押せる。後端（PayLaterService.pay / CashManagementService.payLater）も
 * 同じ所で止めるので、ここは画面で先に言うだけ —— 押してから 409 を見せるより前に出口を示す。
 */
export function payLaterPayBlock(row: { status?: string | null; slipStatus?: string | null }): PayLaterPayBlock {
  if (row.status === 'PAID') return 'paid';
  if (row.status === 'CANCELLED' || row.slipStatus === 'VOID') return 'cancelled';
  if (!row.slipStatus || row.slipStatus === 'SAVED') return 'notPrinted';
  return null;
}

/**
 * 後日払いの支払で、この 1 枚から印紙代を引くか（裁定 73: 判定は束の合計・控除は束に 1 回・1 枚目の行）。
 * 後端 CashSpentService.stampDeduction と同じ口径（出納帳へは 1 枚ずつ払った日に入る）。
 * - single: 束でない・読めない → この 1 枚で判定
 * - deduct: この 1 枚から ¥200 引く
 * - stampOnHeadNo: 束としては対象だが引くのは 1 枚目（その伝票番号）。1 枚目が作廃なら null
 * - bundleTotal: 判定に使った束の合計。後端 SlipBundleSql と同じく印刷済以上の枚だけを足す（groupTotal は未印刷も含むので使わない）
 */
export function payLaterBundleStamp(
  slip: { slipId: number; amount: number; slipType?: string | null; slipStatus?: string | null },
  group: Pick<ContinuationGroup, 'rootSlipId' | 'slips'> | null,
): { deduct: boolean; bundleTotal: number | null; stampOnHeadNo: number | null } {
  // 1 枚目が作廃で続きが 1 枚だけ残ったものは束のまま扱う（ledgerGroupFrom と同じ形。後端はこの 1 枚から引かない）
  const bundled = !!group && group.slips.length > 0 && !(group.slips.length === 1 && group.slips[0].id === group.rootSlipId);
  const basis = bundled ? group.slips.filter(s => s.status === 'PRINTED' || s.status === 'LEDGER_CONFIRMED').reduce((sum, s) => sum + s.totalAmount, 0) : slip.amount;
  const eligible = stampDutyDeductible({ totalAmount: basis, slipType: slip.slipType, slipStatus: slip.slipStatus, paymentMethod: 'CASH' });
  if (!bundled) return { deduct: eligible, bundleTotal: null, stampOnHeadNo: null };
  const head = slip.slipId === group.rootSlipId;
  return {
    deduct: eligible && head,
    bundleTotal: basis,
    stampOnHeadNo: eligible && !head ? group.slips.find(s => s.id === group.rootSlipId)?.slipNo ?? null : null,
  };
}
