import test from 'node:test';
import assert from 'node:assert/strict';
import { readingTotals, readingDisplay } from './fieldReadingSummary.mjs';

const recorded = (ordinal, name, gross, deduction, net, unit = 'kg') => ({ key: `k${ordinal}`, ordinal, name, productId: `p-${name}`, recorded: true,
  raw: { itemId: `p-${name}`, unitCode: unit, weight: gross, deductionWeight: '' }, original: { gross, deduction, unit }, net: { value: net, unit } });
const draft = (ordinal, name, weight, unit = 'kg', deductionWeight = '') => ({ key: `d${ordinal}`, ordinal, name, productId: name ? `p-${name}` : null, recorded: false,
  raw: { itemId: name ? `p-${name}` : '', unitCode: unit, weight, deductionWeight } });

test('totals add the recorded kg rows as exact decimals (no floating point drift)', () => {
  const t = readingTotals([recorded(1, 'アルミ', '0.1', '0', '0.1'), recorded(2, 'アルミ', '0.2', '0.05', '0.15')]);
  assert.deepEqual(t, { items: 1, gross: '0.30', deduction: '0.05', net: '0.25', unit: 'kg' });
});
test('unrecorded drafts and counted (non-kg) rows are not part of the kg totals; the item count counts distinct products of the RECORDED rows only', () => {
  const t = readingTotals([recorded(1, '鉄', '12.5', '0', '12.5'), recorded(2, 'モーター', '3', '0', '3', '個'), draft(3, '銅', '8.0')]);
  assert.equal(t.gross, '12.5'); assert.equal(t.net, '12.5'); assert.equal(t.items, 2);
});
test('no recorded kg row means no totals line; an unparseable value hides it instead of showing a wrong number', () => {
  assert.equal(readingTotals([draft(1, '鉄', '5')]), null);
  assert.equal(readingTotals([]), null);
  assert.equal(readingTotals([recorded(1, '鉄', 'abc', '0', '0')]), null);
});
test('a recorded row shows the original gross, a deduction only when above zero, and the recorded net', () => {
  const d = readingDisplay(recorded(1, '鉄', '12.5', '2.0', '10.5'));
  assert.deepEqual({ gross: d.gross, unit: d.unit, deduction: d.deduction, net: d.net }, { gross: '12.5', unit: 'kg', deduction: '2.0', net: '10.5' });
  assert.equal(readingDisplay(recorded(1, '鉄', '12.5', '0', '12.5')).deduction, null);
  assert.equal(readingDisplay(recorded(1, '鉄', '12.5', '0.0', '12.5')).deduction, null);
});
test('a draft shows what was typed, a missing item is flagged, and a missing weight is flagged (never "0" or "原入力")', () => {
  const d = readingDisplay(draft(1, '', '74', ''));
  assert.equal(d.missingItem, true); assert.equal(d.gross, '74'); assert.equal(d.missingWeight, false); assert.equal(d.net, null);
  assert.equal(readingDisplay(draft(1, '鉄', '')).missingWeight, true);
  assert.equal(readingDisplay(draft(1, '鉄', '5', 'kg', '1.5')).deduction, '1.5');
  assert.equal(readingDisplay(draft(1, '鉄', '5', 'kg', '0')).deduction, null);
});
