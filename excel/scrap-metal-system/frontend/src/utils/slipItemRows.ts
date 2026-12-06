import { emptySlipFormItem, type PriceTaxMode, type SlipFormItem } from '../types';

export type DefaultItemRows = 3 | 5 | 7;
const STORAGE_KEY = 'slip-default-item-rows-v1';
export function isDefaultItemRows(value: unknown): value is DefaultItemRows {
  return value === 3 || value === 5 || value === 7;
}
export function readDefaultItemRows(): DefaultItemRows {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    return isDefaultItemRows(value) ? value : 3;
  } catch { return 3; }
}
export function saveDefaultItemRows(value: DefaultItemRows): void {
  try { localStorage.setItem(STORAGE_KEY, String(value)); } catch { /* Still usable for this session. */ }
}

/** Input, not save eligibility: entering a name or zero already earns the next row. */
export function itemRowHasInput(item: SlipFormItem | undefined): boolean {
  return !!item && [item.productName, item.grossWeight, item.emptyWeight, item.dustRate,
    item.weightDeduction, item.unitPrice, item.amount].some(value => value != null && String(value).trim() !== '');
}

/** Never truncate existing rows, including incomplete/OCR/draft content. */
export function padEntryItemRows(items: SlipFormItem[], minimum: number, mode: PriceTaxMode = 'EXCL', spare = true): SlipFormItem[] {
  const result = [...items];
  const count = Math.max(minimum, items.length + (spare && itemRowHasInput(items.at(-1)) ? 1 : 0));
  while (result.length < count) result.push({ ...emptySlipFormItem(), priceTaxMode: mode });
  return result;
}
