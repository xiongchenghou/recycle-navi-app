import type { SlipFormItem } from '../types';
import { rowHasAnyInput } from './entryEnterRoute';

/**
 * 記入済・打印完（ロック中）の閲覧ページに出す明細の行数（Q-20261008-12・大王 2026-10-08）。
 * 行数＝操作員の「初期行数」（3/5/7）。実データがそれより多いときは、最後に入力のある行まで全部出す。
 * 足りない分は空行で補う（普通の行高）。⚠️ 空行を畳んで 1 行だけ残すと、残った 1 行が表の高さいっぱいに伸びて太く見える（#604 の副作用）。
 */
export function lockedItemRowPlan(items: readonly SlipFormItem[], defaultRows: number): { rowCount: number; padCount: number } {
  const floor = defaultRows === 3 || defaultRows === 5 || defaultRows === 7 ? defaultRows : 3;
  let last = -1;
  items.forEach((it, i) => { if (rowHasAnyInput(it) || it.weightDeduction) last = i; });
  const total = Math.max(floor, last + 1);
  return { rowCount: Math.min(total, items.length), padCount: Math.max(0, total - items.length) };
}
