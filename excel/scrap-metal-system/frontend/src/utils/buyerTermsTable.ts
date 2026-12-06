/**
 * 支払条件を一表で揃える窓の判断（線主 11-20・第 4 便③）。画面は並べるだけ（JSX に判断を書かない＝並行窓口の作法⑦）。
 *
 * 1 行 = 1 買主。打った締め日・支払日を読んで「変わっていない／保存できる／空へ戻す／直す所がある」を決める。
 * 口径は既存の 1 社ずつの窓（SalesLedgerPayment の TermsDialog）と同じ: 両方入れるか両方空・1〜31（31＝末日）。
 */
import type { BuyerTermsRow } from '../api/salesRecords';
import { toHalfWidthNum } from './toHalfWidth';

export interface TermsDraft { closing: string; payment: string }

export type TermsDraftState =
  /** 前と同じ（何も送らない） */
  | 'unchanged'
  /** 入れた条件を保存できる */
  | 'ready'
  /** 両方空にした＝未設定へ戻す */
  | 'clear'
  /** 片方だけ */
  | 'needBoth'
  /** 1〜31 の整数ではない */
  | 'invalidRange';

export interface ReadDraft { state: TermsDraftState; closingDay: number | null; paymentDay: number | null }

export const draftOf = (row: Pick<BuyerTermsRow, 'closingDay' | 'paymentDay'>): TermsDraft => ({
  closing: row.closingDay == null ? '' : String(row.closingDay),
  payment: row.paymentDay == null ? '' : String(row.paymentDay),
});

/** 空＝null・1〜31 の整数＝その数・それ以外＝NaN（全角数字も読む） */
function readDay(v: string): number | null {
  const s = toHalfWidthNum(v).trim();
  if (s === '') return null;
  if (!/^\d{1,2}$/.test(s)) return Number.NaN;
  const n = Number(s);
  return n >= 1 && n <= 31 ? n : Number.NaN;
}

export function readDraft(row: Pick<BuyerTermsRow, 'closingDay' | 'paymentDay'>, d: TermsDraft): ReadDraft {
  // 開いたまま触っていない欄は「変わっていない」。DB に片方だけ入った買主（顧客主档で片方だけ直した等・制約は 1〜31 だけ）を
  // 開いた瞬間から「打ちかけ」に数えない
  const orig = draftOf(row);
  if (toHalfWidthNum(d.closing).trim() === orig.closing && toHalfWidthNum(d.payment).trim() === orig.payment) {
    return { state: 'unchanged', closingDay: row.closingDay ?? null, paymentDay: row.paymentDay ?? null };
  }
  const c = readDay(d.closing);
  const p = readDay(d.payment);
  if (Number.isNaN(c) || Number.isNaN(p)) return { state: 'invalidRange', closingDay: null, paymentDay: null };
  if ((c == null) !== (p == null)) return { state: 'needBoth', closingDay: null, paymentDay: null };
  if (c === (row.closingDay ?? null) && p === (row.paymentDay ?? null)) return { state: 'unchanged', closingDay: c, paymentDay: p };
  if (c == null) return { state: 'clear', closingDay: null, paymentDay: null };
  return { state: 'ready', closingDay: c, paymentDay: p };
}

/** 保存へ送れる状態か（「まとめて保存」と行の保存釦が同じ判断を読む） */
export const isSendable = (s: TermsDraftState): boolean => s === 'ready' || s === 'clear';

/** 打ちかけ（送れない物も含む＝閉じる前に聞く数） */
export const isDirty = (s: TermsDraftState): boolean => s !== 'unchanged';

export const isUnset = (row: Pick<BuyerTermsRow, 'closingDay' | 'paymentDay'>): boolean =>
  row.closingDay == null || row.paymentDay == null;

export type TermsTableFilter = 'unset' | 'all';

/** 並びは後端のまま（最近売った順）。絞るだけ */
export function filterTermsRows<T extends Pick<BuyerTermsRow, 'closingDay' | 'paymentDay'>>(rows: readonly T[], f: TermsTableFilter): T[] {
  return f === 'unset' ? rows.filter(isUnset) : [...rows];
}
