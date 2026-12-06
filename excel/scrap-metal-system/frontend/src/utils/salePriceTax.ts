import type { PriceTaxMode } from '../types';

/** 旧行の未指定を税抜として読む。単価そのものは変換しない。 */
export function priceTaxMode(mode?: PriceTaxMode | null): PriceTaxMode {
  return mode === 'INCL' ? 'INCL' : 'EXCL';
}

export function splitPriceTaxAmounts(items: { amount: string; priceTaxMode?: PriceTaxMode | null }[]) {
  let exclusive = 0; let inclusive = 0; let inclusiveRows = 0;
  for (const item of items) {
    const amount = parseInt(item.amount) || 0;
    if (priceTaxMode(item.priceTaxMode) === 'INCL') { inclusive += amount; if (amount) inclusiveRows += 1; }
    else exclusive += amount;
  }
  return { exclusive, inclusive, inclusiveRows };
}

/** 反対区分の単価は画面の参考値だけ。保存・計算は打った原価のまま。 */
export function oppositeUnitPrice(unitPrice: number, mode: PriceTaxMode, taxRate = 10): string {
  const factor = 1 + taxRate / 100;
  return (mode === 'INCL' ? unitPrice / factor : unitPrice * factor).toFixed(2);
}
