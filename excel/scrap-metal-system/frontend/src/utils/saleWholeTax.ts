import type { PriceTaxMode, SlipFormItem } from '../types';
import { priceTaxMode } from './salePriceTax';

/**
 * 販売伝票の「整単」税別（大王 2026-10-05: 含税／不含税の二択・行ごとに混ぜない・別税別は別伝票）。
 *
 * 判断は全部ここ（JSX に書かない）。後端の `SaleOrderPriceTaxMode.prepare` と同じ約束:
 * - 中身のある行が全部同じ税別ならそれが整単の値
 * - 中身のある行に税抜と税込が両方あれば `MIXED`（旧画面の「行ごと抜/込」で作られた旧伝票）
 * - 空行の値は見ない（空行は入力ではない）
 */
export type WholeSaleTaxState = PriceTaxMode | 'MIXED';

type Row = Pick<SlipFormItem, 'productName' | 'grossWeight' | 'emptyWeight' | 'dustRate' | 'unitPrice' | 'amount' | 'priceTaxMode'>
  & { weightDeduction?: string };

function hasInput(item: Row): boolean {
  return [item.productName, item.grossWeight, item.emptyWeight, item.dustRate, item.weightDeduction, item.unitPrice, item.amount]
    .some(value => value != null && String(value).trim() !== '');
}

export function wholeSaleTaxState(items: Row[], fallback: PriceTaxMode = 'EXCL'): WholeSaleTaxState {
  let mode: PriceTaxMode | null = null;
  for (const item of items) {
    if (!hasInput(item)) continue;
    const next = priceTaxMode(item.priceTaxMode);
    if (mode != null && mode !== next) return 'MIXED';
    mode = next;
  }
  return mode ?? fallback;
}

/** 読み込んだ伝票・下書き・複製から、タブが持つ整単の値を決める。混在なら既定（後で操作員が選ぶ）。 */
export function wholeSaleTaxModeOf(items: Row[], fallback: PriceTaxMode = 'EXCL'): PriceTaxMode {
  const state = wholeSaleTaxState(items, fallback);
  return state === 'MIXED' ? fallback : state;
}

/**
 * 保存要求の頭字段 `salePriceTaxMode`。販売（旧内税を除く）で、混在していないときだけ送る。
 * 旧混在単はヘッダ無しで送る —— 明細を触らない再保存は後端が原値のまま通し、明細を直していれば 400 で止まる。
 */
export function saleTaxHeader(tab: { slipType?: string; legacySaleInternalTax?: boolean; salePriceTaxMode?: PriceTaxMode;
  items: Row[] }): PriceTaxMode | undefined {
  if (tab.slipType !== 'SALE' || tab.legacySaleInternalTax) return undefined;
  const state = wholeSaleTaxState(tab.items, tab.salePriceTaxMode ?? 'EXCL');
  return state === 'MIXED' ? undefined : state;
}

/**
 * タブの整単の値を明細から決め直し、<b>空行</b>の税別をそれに合わせる（中身のある行は触らない）。
 * 読み込み直後に使う —— 空行が既定の EXCL のままだと、税込の伝票で新しく打った行だけ税抜になって混在が生まれる。
 */
export function withWholeSaleTaxMode<T extends { items: Row[]; salePriceTaxMode?: PriceTaxMode }>(tab: T): T {
  const mode = wholeSaleTaxModeOf(tab.items, tab.salePriceTaxMode ?? 'EXCL');
  return { ...tab, salePriceTaxMode: mode,
    items: tab.items.map(item => (hasInput(item) ? item : { ...item, priceTaxMode: mode })) };
}
