import test from 'node:test';
import assert from 'node:assert/strict';
import { appendVisitReading, editBlockedReason, formatAmount, itemReadings, nextReading, recordError, unitTotals } from './visitRecords.mjs';

test('both operators append to the same item without losing readings or their authors', () => {
  const original = {status:'内場待ち', hasBeenSubmitted:true, items:[]};
  const first = appendVisitReading(original, '鉄くず', '12', '外場・田中');
  const next = appendVisitReading(first, '鉄くず', '3', '内場・佐藤');
  assert.deepEqual(next.items[0].weights, [12,3]);
  assert.deepEqual(next.items[0].recorders, ['外場・田中','内場・佐藤']);
  assert.equal(next.status, '内場待ち');
  assert.equal(next.changedAfterHandoff, true);
  assert.deepEqual(original.items, []);
});
test('invalid and out-of-catalog entries cannot be appended', () => {
  for (const value of ['', '0', '-1', 'Infinity', '1.2.3']) assert.throws(()=>appendVisitReading({items:[]}, '鉄くず', value, '内場・佐藤'));
  assert.throws(()=>appendVisitReading({items:[]}, '架空商品', '1', '外場・田中'));
  assert.throws(()=>appendVisitReading({items:[],archived:true}, '鉄くず', '1', '外場・田中'));
});
test('shared save gate rejects offline, conflict and formal processing for either operator', () => {
  assert.equal(recordError({}), '');
  for (const flag of ['offline','conflict','editBlocked']) assert.ok(recordError({[flag]:true}));
});
test('read-only reason names office handling, not formal processing, when the office has started (C-F2b)', () => {
  assert.equal(editBlockedReason({}), '');
  assert.equal(editBlockedReason({fieldReadOnly:true, editBlocked:true}), '内場対応中です。外場は閲覧のみです。');
  assert.equal(editBlockedReason({editBlocked:true}), '正式単の処理中です。更正方法は旧注文コアとの連携確認待ちです。');
});
test('each reading of an item is listed as N 回目 with its own recorder (C-F2c / C-F5)', () => {
  const row = {name:'アルミサッシ', weights:[12.5,13], by:'外場・田中', recorders:['外場・田中','内場・佐藤']};
  assert.deepEqual(itemReadings(row), [{number:1, weight:12.5, recorder:'外場・田中'}, {number:2, weight:13, recorder:'内場・佐藤'}]);
  // Rows saved before per-reading recorders existed fall back to the item's recorder.
  assert.deepEqual(itemReadings({name:'銅A', weights:['12'], by:'内場・佐藤'}), [{number:1, weight:12, recorder:'内場・佐藤'}]);
});
test('the weight screen previews the next reading number and the total after saving (C-Weight)', () => {
  const items = [{name:'アルミサッシ', weights:[12.5,13], by:'外場・田中'}];
  assert.deepEqual(nextReading(items, 'アルミサッシ', '14.5'), {number:3, total:40});
  assert.deepEqual(nextReading(items, 'ピカ銅', ''), {number:1, total:0});
  assert.deepEqual(nextReading(items, 'アルミサッシ', '.'), {number:3, total:25.5});
});
test('list totals never add kg and 本 together (C-Detail heading)', () => {
  const items = [{name:'アルミサッシ', weights:[12.5,13]}, {name:'タイヤ小（12-13インチ）', weights:[4]}, {name:'ピカ銅', weights:[3.2]}];
  assert.deepEqual(unitTotals(items), [{unit:'kg', total:28.7}, {unit:'本', total:4}]);
  assert.deepEqual(unitTotals([]), []);
});
test('amounts: kg with one decimal and thousands separators, counted units as entered', () => {
  assert.equal(formatAmount(1237, 'kg'), '1,237.0');
  assert.equal(formatAmount('13', 'kg'), '13.0');
  assert.equal(formatAmount(4, '本'), '4');
});
