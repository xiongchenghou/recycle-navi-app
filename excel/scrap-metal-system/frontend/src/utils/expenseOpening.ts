/** 経費一覧の繰越の起点（V139）の入力検証・履歴の「旧→新」・表示。画面の判断はここに集める（JSX に埋めない）。 */
import type { ExpenseOpeningRow } from '../types';

export type ExpenseOpeningInputError = 'dateRequired' | 'dateFuture' | 'amountRequired' | 'amountNotInteger' | 'amountTooLarge';

export interface ExpenseOpeningValidation {
  dateError?: 'dateRequired' | 'dateFuture';
  amountError?: 'amountRequired' | 'amountNotInteger' | 'amountTooLarge';
  /** 入力が通ったときの整数円（ダメなら undefined） */
  amount?: number;
}

/** 全角マイナス・全角数字・カンマを許して整数円にする。小数は不可（後端と同じ） */
export function parseYenInteger(text: string): number | 'empty' | 'invalid' | 'large' {
  const normalized = text
    .trim()
    .replace(/[−－ー‐‑–—]/g, '-')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，\s]/g, '');
  if (normalized === '') return 'empty';
  if (!/^-?\d+$/.test(normalized)) return 'invalid';
  const n = Number(normalized);
  if (!Number.isSafeInteger(n) || Math.abs(n) >= 1e14) return 'large'; // NUMERIC(14,0)
  return n;
}

/** todayIso は 'YYYY-MM-DD'（業務日 JST）。日付は今日以前。 */
export function validateExpenseOpening(input: { asOfDate: string; amountText: string }, todayIso: string): ExpenseOpeningValidation {
  const out: ExpenseOpeningValidation = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.asOfDate)) out.dateError = 'dateRequired';
  else if (input.asOfDate > todayIso) out.dateError = 'dateFuture';
  const parsed = parseYenInteger(input.amountText);
  if (parsed === 'empty') out.amountError = 'amountRequired';
  else if (parsed === 'invalid') out.amountError = 'amountNotInteger';
  else if (parsed === 'large') out.amountError = 'amountTooLarge';
  else out.amount = parsed;
  if (out.dateError || out.amountError) delete out.amount;
  return out;
}

/** 符号の反転（「±」ボタン）。空や不正はそのまま */
export function flipSign(text: string): string {
  const parsed = parseYenInteger(text);
  if (typeof parsed !== 'number' || parsed === 0) return text;
  return String(-parsed);
}

export interface ExpenseOpeningHistoryEntry {
  row: ExpenseOpeningRow;
  /** 同じ起点日付のひとつ前の設定の金額（無ければ null＝「（なし）」） */
  previousAmount: number | null;
}

/** 新しい順の履歴に「旧→新」の旧値を付ける（同じ起点日付の、次に古い行） */
export function withPreviousAmounts(rowsNewestFirst: readonly ExpenseOpeningRow[]): ExpenseOpeningHistoryEntry[] {
  return rowsNewestFirst.map((row, i) => {
    const older = rowsNewestFirst.slice(i + 1).find((r) => r.asOfDate === row.asOfDate);
    return { row, previousAmount: older ? older.amount : null };
  });
}

/** 日本円の表示。負数は全角でなく "−"（画面の他の金額と揃える）。 */
export function yenText(n: number): string {
  const s = Math.abs(n).toLocaleString('ja-JP');
  return n < 0 ? `−${s}` : s;
}
