import test from 'node:test';
import assert from 'node:assert/strict';
import { unitAmountTotals } from './unitAmountTotals.mjs';
import { unitTotals } from './visitRecords.mjs';

test('fifteen readings retain gross and expose the net total after one deduction', () => {
  const items = Array.from({ length: 15 }, (_, i) => ({ name: '鉄くず', weights: [100 + (i + 1) / 10], ...(i === 14 ? { deductions: [0.5] } : {}) }));
  const before = JSON.stringify(items);
  assert.deepEqual(unitTotals(items), [{ unit: 'kg', total: 1512 }]);
  assert.deepEqual(unitAmountTotals(items), [{ unit: 'kg', gross: 1512, deduction: 0.5, net: 1511.5 }]);
  assert.equal(JSON.stringify(items), before);
});

test('multiple readings use each original deduction, not the latest deduction twice', () => {
  assert.deepEqual(unitAmountTotals([{ name: '銅A', weights: [10, 20], deductions: [0.5, 1] }, { name: '鉄くず', weights: [8], deductions: [2] }]),
    [{ unit: 'kg', gross: 38, deduction: 3.5, net: 34.5 }]);
});

test('counted units stay separate and never acquire mass deductions', () => {
  assert.deepEqual(unitAmountTotals([{ name: 'タイヤ小（12-13インチ）', weights: [4] }, { name: '銅A', weights: [10], deductions: [0.5] }]),
    [{ unit: '本', gross: 4, deduction: 0, net: 4 }, { unit: 'kg', gross: 10, deduction: 0.5, net: 9.5 }]);
});

test('legacy weights with no deductions keep the same amount without a made-up deduction entry', () => {
  const row = { name: '鉄くず', weights: [0.1, 0.2] };
  assert.deepEqual(unitAmountTotals([row]), [{ unit: 'kg', gross: 0.3, deduction: 0, net: 0.3 }]);
  assert.equal(Object.hasOwn(row, 'deductions'), false);
});

test('empty completed list stays empty instead of inventing a zero kg measurement', () => {
  assert.deepEqual(unitAmountTotals([]), []);
});
