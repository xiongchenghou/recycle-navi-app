import type { Product, SlipFormItem } from '../types';
import { contentWidthPx } from './slipItemColumns';
import { snapshotUnit } from './slipItemSummary';

/**
 * Existing records keep their unit snapshot; only new items resolve today's master.
 * An empty unit falls back through snapshotUnit — the same rule as the printed slip (UnitRule) and the OCR detail,
 * so an unrecorded tyre row reads 本 on all three screens.
 */
export function entryItemUnit(item: Pick<SlipFormItem, 'productName' | 'itemId' | 'unit'>, products: readonly Pick<Product, 'name' | 'unit'>[]): string {
  if (item.itemId !== undefined) return snapshotUnit(item);
  const master = item.productName ? products.find(product => product.name === item.productName)?.unit : undefined;
  return snapshotUnit({ unit: master, productName: item.productName });
}

/** A mixed table cannot promise one unit in its shared column headings. */
export function entryTableUnit(items: readonly SlipFormItem[], products: readonly Pick<Product, 'name' | 'unit'>[]): string | null {
  const populated = items.filter(item => item.productName || item.grossWeight || item.emptyWeight || item.dustRate
    || item.dustDeduction || item.weightDeduction || item.netWeight || item.unitPrice || item.amount);
  const units = new Set(populated.map(item => entryItemUnit(item, products)));
  return units.size > 1 ? null : units.values().next().value ?? 'kg';
}

/** Reuse the established translated label while replacing only its unit. */
export function withEntryUnit(label: string, unit: string): string {
  return label.replace(/kg/g, () => unit);
}

/** The existing price clear band has 22px before its 6px inset; longer units go below the input. */
export function compactEntryUnit(unit: string): boolean {
  return contentWidthPx(`/${unit}`) * 12 / 16 <= 22;
}

/** Display-only totals: quantities with different units must never be added together. */
export function entryQuantityTotals(items: readonly SlipFormItem[], products: readonly Pick<Product, 'name' | 'unit'>[]): { unit: string; quantity: number }[] {
  return entryFieldTotals(items, products, 'netWeight');
}

/**
 * 総重量の単位ごとの和（新しい配置の明細の「合計」行・裁定 287〔仮番〕）。正味と同じ数え方で、列だけが総重量。
 * 正味だけ直接入れた行（総重量が空・0）は足さない —— 総重量の列に見えている数だけを足す。
 */
export function entryGrossTotals(items: readonly SlipFormItem[], products: readonly Pick<Product, 'name' | 'unit'>[]): { unit: string; quantity: number }[] {
  return entryFieldTotals(items, products, 'grossWeight');
}

/**
 * 列ごとの単位別の和（新しい配置の「合計」行は全部の列に和を出す・D 稿 v2 ①）。皮重・ダスト引・重量引も同じ数え方。
 * 空の欄は足さない —— その列に見えている数だけを足す。
 */
export function entryColumnTotals(items: readonly SlipFormItem[], products: readonly Pick<Product, 'name' | 'unit'>[],
  field: EntryTotalField): { unit: string; quantity: number }[] {
  return entryFieldTotals(items, products, field);
}
export type EntryTotalField = 'netWeight' | 'grossWeight' | 'emptyWeight' | 'dustDeduction' | 'weightDeduction';

function entryFieldTotals(items: readonly SlipFormItem[], products: readonly Pick<Product, 'name' | 'unit'>[],
  field: EntryTotalField): { unit: string; quantity: number }[] {
  const totals = new Map<string, number>();
  for (const item of items) {
    const raw = item[field];
    if (!raw || !String(raw).trim()) continue;
    const quantity = Number(raw);
    if (!Number.isFinite(quantity)) continue;
    const unit = entryItemUnit(item, products);
    totals.set(unit, (totals.get(unit) ?? 0) + quantity);
  }
  return [...totals].filter(([, quantity]) => Number.isFinite(quantity)).map(([unit, quantity]) => ({ unit, quantity }));
}

/** 単位ごとの和を 1 行の字に（「1,315.0 kg · 3 個」）。kg は小数 1 桁を必ず出す。空なら「0.0 kg」 */
export function formatEntryTotals(groups: readonly { unit: string; quantity: number }[]): string {
  const list = groups.length ? groups : [{ unit: 'kg', quantity: 0 }];
  return list.map(({ unit, quantity }) =>
    `${quantity.toLocaleString(undefined, { minimumFractionDigits: unit === 'kg' ? 1 : 0, maximumFractionDigits: 2 })} ${unit}`).join(' · ');
}

/**
 * 合計行の数（D 稿 v2 ①「数字に kg を付けない」）。表の単位が 1 つ（列の見出しに単位が出ている）なら数だけ。
 * 単位が混ざる表（見出しに単位が無い）は今までどおり単位つきで並べる —— 違う単位の数を裸で並べない。
 */
export function formatEntryTotalsBare(groups: readonly { unit: string; quantity: number }[], tableUnit: string | null): string {
  if (tableUnit === null || groups.some(g => g.unit !== tableUnit)) return formatEntryTotals(groups);
  const quantity = groups.reduce((sum, g) => sum + g.quantity, 0);
  return quantity.toLocaleString(undefined, { minimumFractionDigits: tableUnit === 'kg' ? 1 : 0, maximumFractionDigits: 2 });
}
