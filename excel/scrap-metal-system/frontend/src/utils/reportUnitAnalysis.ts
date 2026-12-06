import type { QuantityBreakdown } from '../types';
import { validQuantityBreakdown } from './quantityBreakdown';

/** The copper chart is a known-kg subset, never a relabelled legacy total. */
export function recordedKg(breakdown: QuantityBreakdown | undefined): number | null {
  if (!validQuantityBreakdown(breakdown)) return null;
  const kgRows = breakdown.quantities.filter(row => row.unit === 'kg');
  if (kgRows.length) return kgRows.reduce((sum, row) => sum + row.quantity, 0);
  return breakdown.missingDetailSlips > 0 ? null : 0;
}

export function reportRangeError(from: string, to: string): string | null {
  if (!from || !to) return '開始日と終了日を入力してください。';
  const validDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (!validDate(from) || !validDate(to)) return '有効な日付を入力してください。';
  return from > to ? '終了日は開始日以降にしてください。' : null;
}

/** 一押しの分段（`ui/Segmented`）で並べてよい単位の数の上限（Segmented 自身の「〜5」と同じ） */
export const UNIT_SEGMENTED_MAX = 5;

/**
 * 品目スプレッドの「比較する単位」をどの控件で選ばせるか（首页改版 P3・D 稿 DWEqpf2Bcgwf6Q75UatJiv「分段按钮に換える」）。
 * 単位が無ければ出さない／5 つまでは分段／それより多いときだけ下拉に残す（分段が横にはみ出して画面を押し広げないため）。
 */
export function unitPickerKind(unitCount: number): 'none' | 'segmented' | 'menu' {
  if (unitCount <= 0) return 'none';
  return unitCount <= UNIT_SEGMENTED_MAX ? 'segmented' : 'menu';
}
