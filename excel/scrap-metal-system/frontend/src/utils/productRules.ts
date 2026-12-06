import type { Product } from '../types';
import type { ProductPriceRelation } from '../api/priceCenter';

/**
 * 商品管理の「固定控除 kg」と「関連価格」（大王 2026-09-29）の判定。
 * JSX に埋めると守れないので純関数に出す（並行窓口の作法 6）。
 */

/** 差額の表示（−2 / +3）。マイナスは全角でなく U+2212 で読みやすく */
export function formatSignedDelta(delta: number): string {
  if (delta < 0) return `−${Math.abs(delta)}`;
  return `+${delta}`;
}

/** 単価の下に出す「鉄くず −2」。基準商品が一覧に無ければ null */
export function relationCaption(
  relation: ProductPriceRelation | undefined,
  productsById: Map<number, Product>,
): string | null {
  if (!relation) return null;
  const base = productsById.get(relation.baseProductId);
  if (!base) return null;
  return `${base.name} ${formatSignedDelta(relation.fixedDelta)}`;
}

/** ダスト列の表示: 「5%」「10kg」「5% ＋10kg」、どちらも無ければ null */
export function deductionSummary(product: Pick<Product, 'dustRate' | 'defaultWeightDeduction'>): string | null {
  const parts: string[] = [];
  if (product.dustRate > 0) parts.push(`${product.dustRate}%`);
  if ((product.defaultWeightDeduction ?? 0) > 0) parts.push(`${product.defaultWeightDeduction}kg`);
  return parts.length ? parts.join(' ＋') : null;
}

/** 固定控除 kg の入力。空欄は 0。範囲外・数字でなければ null */
export function parseWeightDeduction(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed === '') return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 0 && value <= 99999 ? value : null;
}

export type RelationPlan =
  | { kind: 'none' }
  | { kind: 'delete' }
  | { kind: 'save'; baseProductId: number; fixedDelta: number }
  | { kind: 'invalid' };

/**
 * 編集行の「基準商品」「差額」から、関連価格をどうするかを決める。
 * 基準が空 → 規則があれば消す。基準あり → 差額は整数必須（マイナス可）で、変わっていれば保存。
 */
export function planRelationChange(
  existing: ProductPriceRelation | undefined,
  baseIdInput: string,
  deltaInput: string,
): RelationPlan {
  if (baseIdInput === '') return existing ? { kind: 'delete' } : { kind: 'none' };
  const baseProductId = Number(baseIdInput);
  const normalized = deltaInput.trim().replace(/[−ー－]/g, '-');
  if (!Number.isInteger(baseProductId) || baseProductId <= 0 || !/^-?\d+$/.test(normalized)) {
    return { kind: 'invalid' };
  }
  const fixedDelta = Number(normalized);
  if (Math.abs(fixedDelta) > 99_999_999) return { kind: 'invalid' };
  if (existing && existing.baseProductId === baseProductId && existing.fixedDelta === fixedDelta) {
    return { kind: 'none' };
  }
  return { kind: 'save', baseProductId, fixedDelta };
}
