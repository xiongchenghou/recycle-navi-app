import type { QuantityAnalysis, UnitAverage } from '../types';
import { validQuantityBreakdown } from './quantityBreakdown';

/** 未記録の単位はゼロと見なさず、並べ替えの末尾へ送る。 */
export function matrixQuantityForUnit(value: QuantityAnalysis | undefined, unit: string): number | null {
  if (!validQuantityBreakdown(value?.quantityBreakdown)) return null;
  const rows = value.quantityBreakdown.quantities.filter(row => row.unit === unit);
  return rows.length ? rows.reduce((sum, row) => sum + row.quantity, 0) : null;
}

export function sortMatrixProducts(products: readonly string[], totals: readonly (QuantityAnalysis & { productName: string })[], unit: string): string[] {
  const values = new Map(totals.map(total => [total.productName, matrixQuantityForUnit(total, unit)]));
  return products.map((name, index) => ({ name, index, value: values.get(name) ?? null }))
    .sort((a, b) => a.value === null ? (b.value === null ? a.index - b.index : 1)
      : b.value === null ? -1 : b.value - a.value || a.index - b.index).map(row => row.name);
}

/** API の同単位平均だけを比較する。前期なし・ゼロ・計算不能を 0% にしない。 */
export function matrixUnitPriceChanges(current?: readonly UnitAverage[], previous?: readonly UnitAverage[]) {
  if (!current) return undefined;
  return current.map(row => {
    const prior = previous?.find(item => item.unit === row.unit);
    const now = row.avgUnitPrice; const before = prior?.avgUnitPrice;
    const valid = row.quantity > 0 && prior != null && prior.quantity > 0
      && now != null && before != null && Number.isFinite(now) && Number.isFinite(before) && before !== 0;
    return { unit: row.unit, delta: valid ? ((now - before) / Math.abs(before)) * 100 : null };
  });
}

export function validMatrixPeriod(from: string, to: string): boolean {
  const valid = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  return valid(from) && valid(to) && from <= to;
}
