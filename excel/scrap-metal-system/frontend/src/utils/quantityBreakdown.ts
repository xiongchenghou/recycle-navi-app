import type { QuantityBreakdown } from '../types';

// Keep order stable across browser languages and API/product row ordering.
const compareUnits = ([a]: [string, number], [b]: [string, number]) => a < b ? -1 : a > b ? 1 : 0;

/** Validate the new contract. A missing legacy field is not an empty kg total. */
export function validQuantityBreakdown(value: QuantityBreakdown | undefined | null): value is QuantityBreakdown {
  return !!value && Array.isArray(value.quantities)
    && Number.isSafeInteger(value.unknownUnitRows) && value.unknownUnitRows >= 0
    && Number.isSafeInteger(value.missingDetailSlips) && value.missingDetailSlips >= 0
    && value.quantities.every(row => typeof row.unit === 'string' && row.unit.trim().length > 0 && Number.isFinite(row.quantity));
}

export function mergeQuantityBreakdowns(values: (QuantityBreakdown | undefined)[]): QuantityBreakdown | undefined {
  const quantities = new Map<string, number>();
  let unknownUnitRows = 0; let missingDetailSlips = 0;
  for (const value of values) {
    if (!validQuantityBreakdown(value)) return undefined;
    for (const row of value.quantities) quantities.set(row.unit, (quantities.get(row.unit) ?? 0) + row.quantity);
    unknownUnitRows += value.unknownUnitRows; missingDetailSlips += value.missingDetailSlips;
  }
  return { quantities: [...quantities].sort(compareUnits).map(([unit, quantity]) => ({ unit, quantity })), unknownUnitRows, missingDetailSlips };
}

export function completeQuantityBreakdown(value: QuantityBreakdown | undefined | null): value is QuantityBreakdown {
  return validQuantityBreakdown(value) && value.missingDetailSlips === 0; // 単位は kg か 本 のみ: 「単位不明」は完全性の条件ではない
}

/** Compare only complete, same-unit populations; include units that dropped to zero. */
export function quantityComparisonRows(current: QuantityBreakdown, previous?: QuantityBreakdown | null) {
  const units = new Map(current.quantities.map(row => [row.unit, row.quantity]));
  const comparable = completeQuantityBreakdown(current) && completeQuantityBreakdown(previous);
  if (comparable) for (const row of previous.quantities) if (!units.has(row.unit)) units.set(row.unit, 0);
  return [...units].sort(compareUnits).map(([unit, quantity]) => ({ unit, quantity,
    delta: comparable ? quantity - (previous.quantities.find(row => row.unit === unit)?.quantity ?? 0) : null,
  }));
}
