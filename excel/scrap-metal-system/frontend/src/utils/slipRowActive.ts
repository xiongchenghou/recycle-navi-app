import type { SlipFormItem } from '../types';

/** 行に入力扱いの値が 1 つでもあるか（行の解禁の判断だけに使う） */
const rowHasEntry = (item: SlipFormItem | undefined): boolean => !!(item && (
  item.productName || item.grossWeight || item.emptyWeight ||
  item.dustRate || item.weightDeduction || item.unitPrice
));

/**
 * 明細行が入力できるか: <b>中身のある最後の行の次の行まで</b>はすべて入力できる。
 *
 * <p>旧判断は「すぐ前の行に中身があれば次を解禁」だった。1 行目の品名と総重量を ✕ で
 * 消すと、中身の残っている 2 行目が灰色の入力不可になり、3 行目だけ入力できる
 * —— 大王 11-08 の報告（スクショ 4 枚）。行は詰めない（裁定 111：画面の物を動かさない）
 * ので、途中に空いた行も中身のある行も、そのまま直せなければならない。</p>
 */
export function isRowActive(index: number, items: readonly SlipFormItem[]): boolean {
  if (index === 0) return true;
  // 前の行から最後の行までのどこかに中身があれば入力できる（= 中身のある最後の行 + 1 まで）
  for (let i = index - 1; i < items.length; i++) {
    if (rowHasEntry(items[i])) return true;
  }
  return false;
}
