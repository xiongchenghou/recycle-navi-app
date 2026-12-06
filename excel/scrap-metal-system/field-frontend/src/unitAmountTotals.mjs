import { unitOf } from './catalog.mjs';
import { deductionAmounts } from './visitRecords.mjs';

// Display projection only; legacy unitTotals remains the original gross total.
export function unitAmountTotals(items) {
  const totals = new Map();
  for (const row of items) {
    const unit = unitOf(row.name), amounts = deductionAmounts(row);
    const total = totals.get(unit) || { unit, gross: 0, deduction: 0, net: 0 };
    total.gross += amounts.gross;
    total.deduction += unit === 'kg' ? amounts.deduction : 0;
    totals.set(unit, total);
  }
  const round = value => Math.round(value * 1000) / 1000;
  return [...totals.values()].map(({ unit, gross, deduction }) => ({
    unit, gross: round(gross), deduction: round(deduction), net: round(gross - deduction),
  }));
}
