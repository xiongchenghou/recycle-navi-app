import type { PurchasePeriodSummary, PurchasePeriodUnit } from '../api/statistics';

/**
 * 現金日結の「日／月／四半期／年」（大王 2026-10-25 問答卡・D 草稿 81QaHsgRBDSgEtiSK6jo2v「照这版做」）。
 * 判断は全部ここ（画面は並べるだけ）。日付は 'YYYY-MM-DD' の文字列のまま扱い、端末の時刻帯に左右されない（UTC で計算）。
 */

export type CashView = 'day' | 'month' | 'quarter' | 'year';

export const CASH_VIEWS: readonly CashView[] = ['day', 'month', 'quarter', 'year'];

const UNIT_OF: Record<Exclude<CashView, 'day'>, PurchasePeriodUnit> = { month: 'MONTH', quarter: 'QUARTER', year: 'YEAR' };

/** URL の view をどの表示にするか。管理者以外は必ず日（月／四半期／年は管理者だけ・大王 問答卡） */
export function resolveCashView(raw: string | null, isAdmin: boolean): CashView {
  if (!isAdmin) return 'day';
  return raw === 'month' || raw === 'quarter' || raw === 'year' ? raw : 'day';
}

export function unitOf(view: Exclude<CashView, 'day'>): PurchasePeriodUnit {
  return UNIT_OF[view];
}

/** 正しい暦日の 'YYYY-MM-DD' だけ通す（それ以外は今日） */
export function resolveAnchor(raw: string | null, today: string): string {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return today;
  const d = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) return today;
  return raw > today ? today : raw;
}

function parts(iso: string): { y: number; m: number; d: number } {
  return { y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) };
}

function iso(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}

const MONTHS: Record<PurchasePeriodUnit, number> = { MONTH: 1, QUARTER: 3, YEAR: 12 };

/** その日を含む期間の初日（四半期は暦年の 1-3／4-6／7-9／10-12 月） */
export function periodStart(unit: PurchasePeriodUnit, anchor: string): string {
  const { y, m } = parts(anchor);
  if (unit === 'MONTH') return iso(y, m, 1);
  if (unit === 'QUARTER') return iso(y, Math.floor((m - 1) / 3) * 3 + 1, 1);
  return iso(y, 1, 1);
}

/** 前（-1）・次（+1）の期間の初日 */
export function shiftPeriod(unit: PurchasePeriodUnit, anchor: string, dir: -1 | 1): string {
  const { y, m } = parts(periodStart(unit, anchor));
  return iso(y, m + dir * MONTHS[unit], 1);
}

/** 次の期間へ進めるか（まだ始まっていない期間へは行かない） */
export function canGoNext(unit: PurchasePeriodUnit, anchor: string, today: string): boolean {
  return shiftPeriod(unit, anchor, 1) <= today;
}

/** 期間の見出し: { key, params }。文言は i18n（cashPeriod.label.*） */
export function periodLabel(unit: PurchasePeriodUnit, anchor: string): { key: string; params: Record<string, string | number> } {
  const { y, m } = parts(periodStart(unit, anchor));
  if (unit === 'MONTH') return { key: 'cashPeriod.label.month', params: { year: y, month: m } };
  if (unit === 'QUARTER') return { key: 'cashPeriod.label.quarter', params: { year: y, q: (m - 1) / 3 + 1, from: m, to: m + 2 } };
  return { key: 'cashPeriod.label.year', params: { year: y } };
}

/** 'M/D' */
export function md(isoDate: string): string {
  const { m, d } = parts(isoDate);
  return `${m}/${d}`;
}

/** 円。負（調整行だけの期間など）は「−¥…」 */
export function periodYen(n: number): string {
  const s = `¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;
  return n < 0 ? `−${s}` : s;
}

export function num(n: number, digits = 0): string {
  return n.toLocaleString('ja-JP', { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** 前期間比の %（前が 0 なら比べられない＝null）。小数 1 桁 */
export function deltaPercent(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

/** 支払方法の 4 格（＋その他）。色は草稿のまま（現金＝唯一の青） */
export const PAYMENT_COLORS: Record<string, string> = {
  CASH: '#0071e3', MONTHLY: '#5ac8fa', TRANSFER: '#34c759', PAY_LATER: '#ff9f0a',
};
export const OTHER_PAYMENT_COLOR = '#aeaeb2';

/** 比率の帯の幅（%）。合計が 0 以下なら全部 0（帯は灰色の地だけ） */
export function shareWidths(amounts: number[]): number[] {
  const total = amounts.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0) return amounts.map(() => 0);
  return amounts.map(a => (Math.max(0, a) / total) * 100);
}

/** 柱の高さ（%・最大を 100）。0 の柱は 0、正の値は最低 1.5% で見えるように */
export function barHeights(values: number[]): number[] {
  const max = Math.max(0, ...values);
  if (max <= 0) return values.map(() => 0);
  return values.map(v => (v <= 0 ? 0 : Math.max(1.5, (v / max) * 100)));
}

export interface PeriodRow {
  start: string;
  /** 日の行: 日付と曜日。月の行: 月の数字 */
  day?: number;
  weekday?: number;
  month?: number;
  slipCount: number;
  amount: number;
  cashAmount: number;
  future: boolean;
  today: boolean;
}

/** 表と柱の行。月は日ごと（曜日つき）、四半期・年は月ごと。today＝今日の日・今日を含む月 */
export function periodRows(s: PurchasePeriodSummary, today: string): PeriodRow[] {
  const byMonth = s.unit !== 'MONTH';
  return s.buckets.map(b => {
    const { y, m, d } = parts(b.start);
    const isToday = byMonth ? b.start.slice(0, 7) === today.slice(0, 7) : b.start === today;
    return {
      start: b.start,
      ...(byMonth ? { month: m } : { day: d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }),
      slipCount: b.slipCount, amount: b.amount, cashAmount: b.cashAmount, future: b.future, today: isToday,
    };
  });
}

/** 集計の日数（from〜to の両端を含む） */
export function daysCounted(s: Pick<PurchasePeriodSummary, 'from' | 'to'>): number {
  return Math.round((Date.parse(`${s.to}T00:00:00Z`) - Date.parse(`${s.from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** 期間がまだ途中か（集計の最終日が期末より前） */
export function isPeriodInProgress(s: Pick<PurchasePeriodSummary, 'to' | 'periodEnd'>): boolean {
  return s.to < s.periodEnd;
}

/** 品目の占比（%）。分母は明細金額の合計 */
export function productShare(amount: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, (amount / total) * 100);
}
