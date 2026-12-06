import test from 'node:test';
import assert from 'node:assert/strict';
import { addWeighing, assignItem, closeWithEmpty, correctWeighing, markGarbage, setDustRate, setJudged, startBigScale } from './bigScale.mjs';
import { applyDeduct, bigRailEntry, bigTrailRows, deductShown, bigSequenceRows, clockOf, deductForm, deductPreview, detailBlock, detailTotals, formatKgInput, formatNetKg, loadTarget, typeWeightKey, weighPage } from './bigScaleView.mjs';

const A = '外場・田中';
// The S3 drafts' numbers: 12,480 → 9,050 → 8,150 → 7,930 gives loads 3,430 / 900 / 220.
function draftVisit({ close = true } = {}) {
  let v = { id: 'V6', status: '現場作業中', items: [] };
  v = startBigScale(v, 12480, A, '2026/9/26 9:40:00');
  v = addWeighing(v, 9050, A, '2026/9/26 10:05:12');
  v = addWeighing(v, 8150, A, '2026/9/26 10:22:40');
  if (close) v = closeWithEmpty(v, 7930, A, '2026/9/26 10:41:03');
  return v;
}

test('page keypad: whole kg with 00, no leading zeros, 6 digits max; decimals only where allowed', () => {
  const type = (keys, opts) => keys.reduce((v, k) => typeWeightKey(v, k, opts), '');
  assert.equal(type(['1', '2', '4', '8', '0']), '12480');
  assert.equal(type(['1', '2', '00']), '1200');
  assert.equal(type(['00']), '', '00 on an empty field types nothing');
  assert.equal(type(['0', '0', '7']), '7');
  assert.equal(type(['9', '9', '9', '9', '9', '9', '9']), '999999');
  assert.equal(type(['1', '.', '5']), '15', 'whole-kg field ignores the decimal point');
  assert.equal(type(['2', '0', '.', '0', '5'], { decimals: 1 }), '20.0');
  assert.equal(type(['.', '5'], { decimals: 1 }), '0.5');
  assert.equal(type(['0', '0', '.', '5'], { decimals: 1 }), '0.5');
  assert.equal(type(['1', '.', '.', '5'], { decimals: 1 }), '1.5');
});

test('display: thousands separators while typing, nets with one or two decimals', () => {
  assert.equal(formatKgInput('12480'), '12,480');
  assert.equal(formatKgInput(''), '0');
  assert.equal(formatKgInput('1234.5'), '1,234.5');
  assert.equal(formatKgInput('20.'), '20.');
  assert.equal(formatNetKg(3238.5), '3,238.5');
  assert.equal(formatNetKg(900), '900.0');
  assert.equal(formatNetKg(35.86), '35.86');
  assert.equal(clockOf('2026/9/26 9:40:00'), '09:40');
  assert.equal(clockOf(undefined), '');
});

test('weigh page: start before the first weighing, then next / empty; the typed kg previews the load', () => {
  assert.deepEqual(weighPage(undefined, 'big-start', '12480'), { mode: 'start', reading: 1, label: '総重量', previous: null, loadKg: null, loadNumber: null });
  const open = draftVisit({ close: false }).bigScale;
  assert.deepEqual(weighPage(open, 'big-next', '7930'), { mode: 'next', reading: 4, label: '荷下ろし後の重量', previous: 8150, loadKg: 220, loadNumber: 3 });
  assert.deepEqual(weighPage(open, 'big-empty', ''), { mode: 'empty', reading: 4, label: '空車重量', previous: 8150, loadKg: null, loadNumber: 3 });
  // A heavier weighing shows no (negative) load; the save itself is rejected by the model.
  assert.equal(weighPage(open, 'big-next', '9000').loadKg, null);
});

test('sequence rows: 計量 n with the derived 荷下ろし between them; the last one is 最新 while open, 空車 once closed', () => {
  const open = bigSequenceRows(draftVisit({ close: false }).bigScale);
  assert.deepEqual(open.map(r => r.kind === 'weighing' ? `計量 ${r.n}${r.tag ? '・' + r.tag : ''} ${r.kg} ${r.time}` : `荷下ろし ${r.number} ${r.kg} ${r.status}`), [
    '計量 1 12480 09:40', '荷下ろし 1 3430 unassigned', '計量 2 9050 10:05', '荷下ろし 2 900 unassigned', '計量 3・最新 8150 10:22',
  ]);
  let v = draftVisit();
  v = assignItem(v, 0, '鉄くず', A);
  v = markGarbage(v, 2, true, A);
  const closed = bigSequenceRows(v.bigScale);
  assert.equal(closed.at(-1).tag, '空車');
  assert.deepEqual(closed.filter(r => r.kind === 'load').map(r => [r.status, r.item]), [['item', '鉄くず'], ['unassigned', null], ['garbage', null]]);
});

test('a load opens the assign page until it has an item; read-only always opens the breakdown to look at', () => {
  const v = markGarbage(assignItem(draftVisit(), 0, '鉄くず', A), 2, true, A);
  const [iron, open, garbage] = v.bigScale.loads;
  assert.equal(loadTarget(iron), 'big-deduct');
  assert.equal(loadTarget(open), 'big-assign');
  assert.equal(loadTarget(garbage), 'big-assign');
  assert.equal(loadTarget(open, true), 'big-deduct');
});

test('detail rail entry: 大秤で計量 opens the start page, then the sequence with where it stands', () => {
  assert.deepEqual(bigRailEntry(undefined), { page: 'big-start', note: null });
  assert.deepEqual(bigRailEntry(draftVisit({ close: false }).bigScale), { page: 'big-seq', note: '計量中 · 3 回目まで' });
  assert.deepEqual(bigRailEntry(draftVisit().bigScale), { page: 'big-seq', note: '品目未定 · 3 件' });
  let v = draftVisit();
  v = markGarbage(assignItem(assignItem(v, 0, '鉄くず', A), 1, 'アルミ缶', A), 2, true, A);
  assert.deepEqual(bigRailEntry(v.bigScale), { page: 'big-seq', note: '空車で終了' });
});

test('S3-Big-Done: the 大秤 block and the list total — garbage by weight only, never a deduction and never in the total', () => {
  let v = draftVisit();
  v = assignItem(v, 0, '鉄くず', A);
  v = setJudged(v, 0, 20, '水分', null, A);
  v = assignItem(v, 1, 'アルミ缶', A);
  v = markGarbage(v, 2, true, A);
  v = { ...v, items: [{ name: 'アルミサッシ', weights: [12.5, 13], by: A }, { name: 'モーターA', weights: [18], by: A }] };
  const block = detailBlock(v.bigScale);
  assert.deepEqual({ count: block.count, closed: block.closed, gross: block.gross, empty: block.empty }, { count: 4, closed: true, gross: 12480, empty: 7930 });
  assert.deepEqual(block.rows.map(r => [r.number, r.status, r.item, r.kg]), [[1, 'item', '鉄くず', 3238.5], [2, 'item', 'アルミ缶', 900], [3, 'garbage', null, 220]]);
  assert.deepEqual(detailTotals(v), { count: 4, units: [{ unit: 'kg', total: 4182 }], garbageKg: 220 });
  // Open sequence: no empty weight yet, loads still count once they have an item.
  const open = detailBlock(draftVisit({ close: false }).bigScale);
  assert.equal(open.empty, null);
  assert.equal(open.closed, false);
  assert.deepEqual(detailTotals({ items: [], bigScale: draftVisit({ close: false }).bigScale }), { count: 0, units: [], garbageKg: 0 });
  assert.deepEqual(detailTotals({ items: [{ name: 'タイヤ小（12-13インチ）', weights: [4], by: A }] }), { count: 1, units: [{ unit: '本', total: 4 }], garbageKg: 0 });
});

test('S3-Big-Deduct: dust from the item default, judged 20 kg 水分 → net 3,238.5 (preview = what is saved)', () => {
  let v = assignItem(draftVisit(), 0, '鉄くず', A);
  const form = deductForm(v.bigScale, 0);
  assert.deepEqual(form, { load: 0, judged: '', rate: '5', reason: null, note: '', field: 'judged' });
  const typed = { ...form, judged: '20.0', reason: '水分' };
  assert.deepEqual(deductPreview(v.bigScale, 0, typed), { loadKg: 3430, rate: 5, dust: 171.5, judged: 20, net: 3238.5, error: '' });
  const saved = applyDeduct(v, 0, typed, A, '10:50');
  assert.equal(saved.bigScale.loads[0].judgedKg, 20);
  assert.equal(saved.bigScale.loads[0].judgedReason, '水分');
  assert.equal(saved.bigScale.loads[0].dustRate, null, 'the default rate is not written as a change');
  assert.equal(saved.trail.length, v.trail.length + 1, 'one trail entry: the judged deduction');
  // Nothing changed → nothing saved, no trail entry.
  assert.equal(applyDeduct(saved, 0, deductForm(saved.bigScale, 0), A), saved);
  // A changed dust rate is its own recorded change (R16), before the judged deduction.
  const rate = applyDeduct(v, 0, { ...form, rate: '3' }, A, '10:51');
  assert.equal(rate.bigScale.loads[0].dustRate, 3);
  assert.deepEqual(rate.trail.at(-1).after, { dustRate: 3 });
  // A note alone is saved (one place to write the reason).
  assert.equal(applyDeduct(v, 0, { ...form, note: '濡れている' }, A).bigScale.loads[0].note, '濡れている');
});

test('deduct preview flags what the save would reject: net below zero, rate over 100', () => {
  const v = assignItem(draftVisit(), 2, 'アルミ缶', A); // 220 kg, dust 0 %
  assert.equal(deductPreview(v.bigScale, 2, { ...deductForm(v.bigScale, 2), judged: '221' }).error, '正味重量が0未満になります。控除を確認してください。');
  assert.throws(() => applyDeduct(v, 2, { ...deductForm(v.bigScale, 2), judged: '221' }, A), /正味重量が0未満/);
  assert.equal(deductPreview(v.bigScale, 2, { ...deductForm(v.bigScale, 2), rate: '101' }).error, '率は 0〜100% の範囲で入力してください。');
  // A stored rate that differs from the default is shown as it is (not reset to the default).
  const three = setDustRate(v, 2, 3, A);
  assert.equal(deductForm(three.bigScale, 2).rate, '3');
});

test('計量・修正履歴: every saved 大秤 change as a history row — what, which weighing/load, before → after, who, when (task-22)', () => {
  let v = draftVisit();                                   // start, 2 × add, empty (4 entries)
  v = correctWeighing(v, 1, 9000, '内場・佐藤', '2026/9/26 11:00:00');
  v = assignItem(v, 0, '鉄くず', A, 't1');
  v = setDustRate(v, 0, 3, A, 't2');
  v = setJudged(v, 0, 20, '水分', '濡れている', A, 't3');
  v = assignItem(v, 0, 'アルミ缶', A, 't4');               // item change → the dust rate resets (second entry)
  v = markGarbage(v, 2, true, A, 't5');
  const rows = bigTrailRows(v.trail);
  assert.deepEqual(rows.map(r => [r.title, r.target, r.before, r.after]), [
    ['計量開始', '計量 1', null, '12,480 kg'],
    ['計量追加', '計量 2', null, '9,050 kg'],
    ['計量追加', '計量 3', null, '8,150 kg'],
    ['空車で終了', '計量 4', null, '7,930 kg'],
    ['計量の修正', '計量 2', '9,050 kg', '9,000 kg'],
    ['品目の割り当て', '荷下ろし 1', '品目 未定', '鉄くず'],
    ['ダスト率の変更', '荷下ろし 1', '品目の既定', '3%'],
    ['認定控除の変更', '荷下ろし 1', '0.0 kg', '20.0 kg · 水分 · 濡れている'],
    ['品目の割り当て', '荷下ろし 1', '鉄くず', 'アルミ缶'],
    ['ダスト率の変更', '荷下ろし 1', '3%', '品目の既定'],
    ['品目の割り当て', '荷下ろし 3', '品目 未定', 'ゴミ'],
  ]);
  assert.deepEqual([rows[4].by, rows[4].at], ['内場・佐藤', '2026/9/26 11:00:00']);
  assert.deepEqual(bigTrailRows(undefined), []);
});

test('fix round 1: a combined dust + judged change is saved as a whole (M-1); read-only shows the stored truth, never the draft (I-2)', () => {
  let v = setJudged(assignItem(draftVisit(), 2, 'アルミ缶', A), 2, 215, null, null, A);
  const form = { ...deductForm(v.bigScale, 2), rate: '5', judged: '200' };
  assert.equal(deductPreview(v.bigScale, 2, form).net, 9);
  assert.equal(applyDeduct(v, 2, form, A).bigScale.loads[2].judgedKg, 200);
  const draft = { ...deductForm(v.bigScale, 2), judged: '999', reason: 'その他' };
  assert.equal(deductShown(draft, v.bigScale, 2, false), draft, 'editable: the draft');
  assert.deepEqual(deductShown(draft, v.bigScale, 2, true), deductForm(v.bigScale, 2), 'read-only: stored values');
  assert.deepEqual(deductShown({ ...draft, load: 0 }, v.bigScale, 2, false), deductForm(v.bigScale, 2), 'a draft of another load is not shown');
  assert.deepEqual(deductShown(null, v.bigScale, 2, false), deductForm(v.bigScale, 2));
});
