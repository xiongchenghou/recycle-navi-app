import type { QuantityBreakdown, SlipItem } from '../types';
import { snapshotUnit } from './slipItemSummary';

type DetailItem = Pick<SlipItem, 'netWeight' | 'unit'> & { productName?: string | null };

/**
 * 明細の単位。記録された単位を使い、空なら kg（品名に「タイヤ」なら本）。
 * 単位は kg か 本 のみ（大王 2026-10-09）。「単位未記録」という第三の類は無い。現在の商品マスタは見ない。
 */
export function recordedDetailUnit(item: { unit?: string | null; productName?: string | null }): string {
  return snapshotUnit(item);
}

/** Same missing-detail definition as the recorded-unit statistics API (empty units count as kg / 本). */
export function detailQuantityBreakdown(
  items: readonly DetailItem[] | null | undefined,
  headerNetWeight: number,
): QuantityBreakdown | undefined {
  const quantities = new Map<string, number>();
  for (const item of items ?? []) {
    const quantity = item.netWeight ?? 0;
    if (!Number.isFinite(quantity)) return undefined;
    if (quantity === 0) continue;
    const unit = recordedDetailUnit(item);
    quantities.set(unit, (quantities.get(unit) ?? 0) + quantity);
  }
  return {
    quantities: [...quantities].map(([unit, quantity]) => ({ unit, quantity })),
    unknownUnitRows: 0,
    missingDetailSlips: !items?.length && Number.isFinite(headerNetWeight) && headerNetWeight !== 0 ? 1 : 0,
  };
}

/** Gross, tare and both deductions are quantities; dustRate is a percentage and is not passed here. */
export function detailQuantityLabel(value: number | null | undefined, item: { unit?: string | null; productName?: string | null }): string {
  if (value == null || !Number.isFinite(value) || value === 0) return '—';
  const number = value.toLocaleString('ja-JP', { maximumFractionDigits: 2 });
  return `${number} ${recordedDetailUnit(item)}`;
}
