import { toHalfWidthNum } from './toHalfWidth';

/** Cash entry accepts whole yen; never turn a pasted decimal or minus into another amount. */
export function parsePositiveYen(input: string): number | null {
  const text = toHalfWidthNum(input).replace(/，/g, ',').trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
  const value = Number(text.replace(/,/g, ''));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * 金額表示の一本化（売掛金ページから開始）。
 *
 * <p>全倉に `function yen(...)` が 11 箇所重複し、負数の書き方が
 * `¥-1,234` と `-¥1,234` の2系統に割れていた。ここでは<b>符号を前に</b>出す
 * （`-¥1,234`）— 「マイナスの金額」であって「¥マイナス1234」ではない。</p>
 *
 * <p>null/undefined は「値が無い」ので `-` を返す（0 とは区別する）。</p>
 */
export function formatYen(v: number | null | undefined): string {
  if (v == null) return '-';
  const n = Number(v);
  if (Number.isNaN(n)) return '-';
  const t = Math.trunc(n);
  const abs = Math.abs(t).toLocaleString('ja-JP');
  return t < 0 ? `-¥${abs}` : `¥${abs}`;
}

/**
 * 差額の表示。<b>プラスにも符号を出す</b>（`+¥200` / `-¥200` / `¥0`）。
 *
 * <p>「多い」と「少ない」を一目で分けるため。{@link formatYen} と同じく符号は前
 * （`¥+200` ではない）、小数は切り捨て、null/undefined は `-`。</p>
 *
 * <p>0 は `+¥0` でも `-¥0` でもなく `¥0` —— 符号の付かない0こそが
 * 「ぴったり合っている」の顔だから。</p>
 */
export function formatSignedYen(v: number | null | undefined): string {
  if (v == null) return '-';
  const n = Number(v);
  if (Number.isNaN(n)) return '-';
  const t = Math.trunc(n);
  const abs = Math.abs(t).toLocaleString('ja-JP');
  if (t > 0) return `+¥${abs}`;
  if (t < 0) return `-¥${abs}`;
  return '¥0';
}
