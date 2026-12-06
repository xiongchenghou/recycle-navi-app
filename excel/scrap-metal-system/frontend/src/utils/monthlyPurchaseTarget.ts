import { toHalfWidthNum } from './toHalfWidth';

/**
 * 会社設定 →「今月の仕入目標」（日報メールの進み % に使う・大王 2026-10-22 Q1）。
 * 空欄＝未設定（保存すると目標を消す。日報は「目標 未設定」で先月同日比だけ出す）。
 */
export type TargetInput =
  | { kind: 'empty' }
  | { kind: 'amount'; value: number }
  | { kind: 'invalid' };

/** 後端 BusinessMonthlyTargetService.MAX と同じ上限（14 桁）。 */
export const TARGET_MAX = 99_999_999_999_999;

/** 入力欄の文字列を解釈する。全角数字・「,」「¥」「円」・空白を許す。0 以下・小数・桁あふれは invalid。 */
export function parseTargetInput(raw: string): TargetInput {
  const s = toHalfWidthNum(raw).replace(/[,，、\s¥￥円]/g, '');
  if (s === '') return { kind: 'empty' };
  if (!/^\d+$/.test(s)) return { kind: 'invalid' };
  const value = Number(s);
  if (!Number.isSafeInteger(value) || value <= 0 || value > TARGET_MAX) return { kind: 'invalid' };
  return { kind: 'amount', value };
}

/** 保存済みの値を入力欄へ戻す形（3 桁区切り）。未設定は空欄。 */
export function formatTargetInput(amount: number | null | undefined): string {
  return amount == null ? '' : amount.toLocaleString('ja-JP');
}

/** 当月（JST）の "YYYY-MM"。 */
export function currentMonth(now: Date = new Date()): string {
  const jst = new Date(now.getTime() + 9 * 3600_000);
  return `${jst.getUTCFullYear()}-${String(jst.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** "YYYY-MM" を前後へ n か月ずらす。 */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}
