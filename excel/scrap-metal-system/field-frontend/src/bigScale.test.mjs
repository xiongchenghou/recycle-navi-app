import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startBigScale, addWeighing, closeWithEmpty, assignItem, markGarbage, setDustRate, setJudged, correctWeighing,
  loadKg, dustKg, netKg, loadStatus, unassignedLoadCount, assignedLoadCount, garbageTotalKg, slipItemTotals, defaultDustRate,
  slipLineCount, hasSlipLines, setDeduction,
} from './bigScale.mjs';

const visit = (extra = {}) => ({ id: 'V1', status: '現場作業中', items: [], ...extra });

// The S3-Big-Sequence / S3-Big-Done draft numbers: 12,480 → 9,050 → 8,150 → 7,930 kg,
// giving drop-offs of 3,430 / 900 / 220 kg (task-21 brief "Tests").
function sequence() {
  let v = startBigScale(visit(), 12480, '外場・田中');
  v = addWeighing(v, 9050, '外場・田中');
  v = addWeighing(v, 8150, '外場・田中');
  v = closeWithEmpty(v, 7930, '外場・田中');
  return v;
}

test('load derivation matches the S3 draft numbers: 12,480 → 9,050 → 8,150 → 7,930 gives 3,430 / 900 / 220', () => {
  const v = sequence();
  assert.equal(loadKg(v.bigScale, 0), 3430);
  assert.equal(loadKg(v.bigScale, 1), 900);
  assert.equal(loadKg(v.bigScale, 2), 220);
  assert.equal(v.bigScale.loads.length, 3);
  assert.equal(v.bigScale.closed, true);
});

test('dust rounding: Round(基礎重量 × 率 / 100, 2) half-up, matching the order system', () => {
  let v = startBigScale(visit(), 4000, '外場');
  v = closeWithEmpty(v, 570, '外場'); // load 0 = 4000 − 570 = 3,430kg, iron default 5%
  v = assignItem(v, 0, '鉄くず', '外場');
  assert.equal(dustKg(v.bigScale, 0), 171.5); // 3430 * 5% = 171.5

  let v2 = startBigScale(visit(), 4000, '外場');
  v2 = closeWithEmpty(v2, 450, '外場'); // load 0 = 3,550kg
  v2 = assignItem(v2, 0, '鉄くず', '外場');
  assert.equal(dustKg(v2.bigScale, 0), 177.5); // 3550 * 5% = 177.5

  // Odd case: a non-default rate that lands exactly on .xx5 still rounds half-up.
  let v3 = startBigScale(visit(), 2000, '外場');
  v3 = closeWithEmpty(v3, 770, '外場'); // load 0 = 1,230kg
  v3 = assignItem(v3, 0, '鉄くず', '外場');
  v3 = setDustRate(v3, 0, 12.5, '外場'); // 1230 * 12.5% = 153.75
  assert.equal(dustKg(v3.bigScale, 0), 153.75);

  // Binary-float midpoints: a naive Math.round(x * 100) / 100 gives 35.85 and 1.00 here.
  for (const [loaded, empty, rate, expected] of [[8000, 829, 0.5, 35.86], [1000, 799, 0.5, 1.01]]) {
    let w = startBigScale(visit(), loaded, '外場');
    w = closeWithEmpty(w, empty, '外場'); // 7,171kg and 201kg
    w = assignItem(w, 0, '鉄くず', '外場');
    w = setDustRate(w, 0, rate, '外場');
    assert.equal(dustKg(w.bigScale, 0), expected);
  }
});

test('dust rate default comes from the catalog category: iron 5%, everything else 0%', () => {
  assert.equal(defaultDustRate('鉄くず'), 5);
  assert.equal(defaultDustRate('H鋼'), 5);
  assert.equal(defaultDustRate('ピカ銅'), 0);
  assert.equal(defaultDustRate('存在しない品目'), 0);
});

test('garbage is excluded from slip items but counted in the garbage total', () => {
  let v = startBigScale(visit(), 12480, '外場');
  v = addWeighing(v, 9050, '外場'); // load 0: 3430kg
  v = addWeighing(v, 8150, '外場'); // load 1: 900kg
  v = closeWithEmpty(v, 7930, '外場'); // load 2: 220kg
  v = assignItem(v, 0, '鉄くず', '外場');
  v = markGarbage(v, 1, true, '外場'); // the second drop was garbage only, no item
  v = assignItem(v, 2, 'モーターA', '外場');

  assert.equal(loadStatus(v.bigScale.loads[0]), '鉄くず');
  assert.equal(loadStatus(v.bigScale.loads[1]), 'ゴミ');
  assert.equal(loadStatus(v.bigScale.loads[2]), 'モーターA');
  assert.equal(assignedLoadCount(v.bigScale), 2); // load 1 (garbage) never counts
  assert.equal(unassignedLoadCount(v.bigScale), 0);
  assert.equal(garbageTotalKg(v.bigScale), 900);
  const totals = slipItemTotals(v.bigScale);
  assert.equal(totals.length, 2);
  assert.ok(!totals.some(row => row.name === undefined));
  assert.ok(totals.every(row => row.name !== 'ゴミ'));
});

test('marking a load garbage clears its item; un-marking leaves it unassigned (not restored)', () => {
  let v = startBigScale(visit(), 12480, '外場');
  v = addWeighing(v, 9050, '外場');
  v = assignItem(v, 0, '鉄くず', '外場');
  v = markGarbage(v, 0, true, '外場');
  assert.equal(v.bigScale.loads[0].item, null);
  assert.equal(v.bigScale.loads[0].garbage, true);
  v = markGarbage(v, 0, false, '外場');
  assert.equal(v.bigScale.loads[0].garbage, false);
  assert.equal(v.bigScale.loads[0].item, null); // 品目 未定 again, the field re-confirms on site
});

test('a weighing heavier than the previous one is rejected with a clear message', () => {
  let v = startBigScale(visit(), 9050, '外場');
  assert.throws(() => addWeighing(v, 9500, '外場'), /前の計量より重くなっています/);
  assert.throws(() => addWeighing(v, 9050, '外場'), /前の計量より重くなっています/); // equal is also rejected (no load)
});

test('net weight below zero is rejected: a judged deduction cannot overshoot the remaining net', () => {
  let v = startBigScale(visit(), 1100, '外場');
  v = addWeighing(v, 1000, '外場'); // load 0 = 100kg
  v = assignItem(v, 0, '鉄くず', '外場'); // dust default 5% = 5kg, net so far 95kg
  assert.throws(() => setJudged(v, 0, 500, '過大な認定控除', undefined, '外場'), /正味重量が0未満/);
  // A judged deduction that exactly consumes the remaining net is allowed (net === 0).
  const ok = setJudged(v, 0, 95, undefined, undefined, '外場');
  assert.equal(netKg(ok.bigScale, 0), 0);
});

test('correcting a weighing keeps the original in the trail and recomputes both neighbouring loads', () => {
  let v = sequence(); // 12,480 → 9,050 → 8,150 → 7,930
  v = assignItem(v, 0, '鉄くず', '外場・田中');
  v = assignItem(v, 1, 'モーターA', '外場・田中');
  v = assignItem(v, 2, 'アルミ缶', '外場・田中');
  const before = { loadKg0: loadKg(v.bigScale, 0), loadKg1: loadKg(v.bigScale, 1) };
  assert.equal(before.loadKg0, 3430);
  assert.equal(before.loadKg1, 900);

  const corrected = correctWeighing(v, 1, 9000, '内場・鈴木'); // weighing[1] 9,050 → 9,000 (scale mis-read)
  assert.equal(corrected.bigScale.weighings[1].kg, 9000);
  // Only the two loads bracketing weighing 1 change: load 0 (12,480−9,000) and load 1 (9,000−8,150).
  assert.equal(loadKg(corrected.bigScale, 0), 3480);
  assert.equal(loadKg(corrected.bigScale, 1), 850);
  assert.equal(loadKg(corrected.bigScale, 2), 220); // load 2 (weighings 2,3) untouched

  const entry = corrected.trail.at(-1);
  assert.equal(entry.what, '大秤 計量更正');
  assert.equal(entry.before.kg, 9050); // the ORIGINAL value is kept in the trail
  assert.equal(entry.after.kg, 9000);
  assert.equal(entry.by, '内場・鈴木');
});

test('a correction that would put a neighbouring load out of range is rejected', () => {
  let v = sequence();
  // Raising weighing 1 (9,050) above weighing 0 (12,480) would make load 0 <= 0.
  assert.throws(() => correctWeighing(v, 1, 13000, '内場'), /前の計量より重くなっています/);
});

test('every operation appends one {what, before, after, by, at} trail entry (R16)', () => {
  let v = startBigScale(visit(), 12480, '外場・田中', '09:40');
  assert.equal(v.trail.length, 1);
  assert.deepEqual(v.trail[0], { what: '大秤 計量開始', target: '計量 1', before: null, after: { kg: 12480 }, by: '外場・田中', at: '09:40' });

  v = addWeighing(v, 9050, '外場・田中', '10:05');
  assert.equal(v.trail.length, 2);
  assert.deepEqual(v.trail[1], { what: '大秤 計量追加', target: '計量 2', before: { kg: 12480 }, after: { kg: 9050 }, by: '外場・田中', at: '10:05' });

  v = closeWithEmpty(v, 8150, '外場・田中', '10:22');
  assert.equal(v.trail[2].what, '大秤 計量終了（空車）');

  v = assignItem(v, 0, '鉄くず', '外場・田中', '10:30');
  assert.equal(v.trail[3].what, '大秤 品目割当');
  assert.deepEqual(v.trail[3].after, { item: '鉄くず', garbage: false });

  v = markGarbage(v, 0, true, '外場・田中', '10:31');
  assert.equal(v.trail[4].what, '大秤 ゴミ区分');

  v = setDustRate(v, 0, 10, '外場・田中', '10:32'); // load 0 is garbage now, but the rate can still be set
  assert.equal(v.trail[5].what, '大秤 ダスト率変更');

  v = setJudged(v, 0, 0, '水分', 'メモ', '外場・田中', '10:33');
  assert.equal(v.trail[6].what, '大秤 認定控除変更');
  assert.equal(v.trail[6].after.judgedReason, '水分');

  v = correctWeighing(v, 0, 12000, '内場', '11:00');
  assert.equal(v.trail[7].what, '大秤 計量更正');
  assert.equal(v.trail.length, 8);
  // task-22: every entry names what it touched (the history page shows it); the judged entry carries the note too.
  assert.deepEqual(v.trail.map(e => e.target), ['計量 1', '計量 2', '計量 3', '荷下ろし 1', '荷下ろし 1', '荷下ろし 1', '荷下ろし 1', '計量 1']);
  assert.equal(v.trail[6].after.note, 'メモ');
});

test('starting, weighing, and correcting all reject an archived visit', () => {
  const archived = { ...visit(), archived: true };
  assert.throws(() => startBigScale(archived, 100, '外場'), /作業一覧から外されています/);
  const withScale = { ...startBigScale(visit(), 100, '外場'), archived: true };
  assert.throws(() => addWeighing(withScale, 50, '外場'), /作業一覧から外されています/);
  assert.throws(() => correctWeighing(withScale, 0, 90, '外場'), /作業一覧から外されています/);
});

test('operations before start(), and a second start(), are rejected', () => {
  assert.throws(() => addWeighing(visit(), 100, '外場'), /大秤の計量が開始されていません/);
  assert.throws(() => closeWithEmpty(visit(), 100, '外場'), /大秤の計量が開始されていません/);
  assert.throws(() => correctWeighing(visit(), 0, 100, '外場'), /大秤の計量が開始されていません/);
  const started = startBigScale(visit(), 12480, '外場');
  assert.throws(() => startBigScale(started, 100, '外場'), /既に開始されています/);
});

test('adding a weighing after closeWithEmpty is rejected', () => {
  const v = sequence();
  assert.throws(() => addWeighing(v, 7000, '外場'), /既に空車で終了しています/);
});

test('assignItem rejects an item not in the catalog; garbage may still be assigned later', () => {
  let v = startBigScale(visit(), 12480, '外場');
  v = addWeighing(v, 9050, '外場');
  assert.throws(() => assignItem(v, 0, '存在しない品目', '外場'), /商品マスタから品目を選択/);
  v = assignItem(v, 0, '鉄くず', '外場');
  assert.equal(v.bigScale.loads[0].item, '鉄くず');
});

test('an out-of-range load or weighing index is rejected', () => {
  const v = sequence();
  assert.throws(() => assignItem(v, 9, '鉄くず', '外場'), /対象の荷下ろしが見つかりません/);
  assert.throws(() => correctWeighing(v, 9, 100, '外場'), /対象の計量が見つかりません/);
});

test('setDustRate rejects an out-of-range rate; null resets to the item default', () => {
  let v = startBigScale(visit(), 12480, '外場');
  v = addWeighing(v, 9050, '外場');
  v = assignItem(v, 0, '鉄くず', '外場');
  assert.throws(() => setDustRate(v, 0, 101, '外場'), /率は 0〜100%/);
  assert.throws(() => setDustRate(v, 0, -1, '外場'), /率は 0〜100%/);
  v = setDustRate(v, 0, 20, '外場');
  assert.equal(dustKg(v.bigScale, 0), 686); // 3430 * 20%
  v = setDustRate(v, 0, null, '外場'); // back to the item default (5%)
  assert.equal(dustKg(v.bigScale, 0), 171.5);
});

test('a truck-scale load is weighed in kg: counted items (本) cannot be assigned to it (task-22)', () => {
  const v = sequence();
  assert.throws(() => assignItem(v, 0, 'タイヤ小（12-13インチ）', '外場'), /本数で数える品目は大秤に割り当てられません/);
  assert.equal(assignItem(v, 0, 'アルミ缶', '外場').bigScale.loads[0].item, 'アルミ缶');
});

test('changing the item of a load resets a hand-set dust rate to the new item default, recorded in the trail (task-22)', () => {
  let v = assignItem(sequence(), 0, '鉄くず', '外場', '10:30');
  v = setDustRate(v, 0, 3, '外場', '10:31');
  const n = v.trail.length;
  v = assignItem(v, 0, 'アルミ缶', '外場', '10:32');
  assert.equal(v.bigScale.loads[0].dustRate, null, 'null = follow the item');
  assert.equal(dustKg(v.bigScale, 0), 0, 'アルミ缶 default 0 %');
  assert.equal(v.trail.length, n + 2, 'the assignment and the reset are two recorded changes');
  assert.deepEqual(v.trail.at(-1), { what: '大秤 ダスト率変更', target: '荷下ろし 1', before: { dustRate: 3 }, after: { dustRate: null }, by: '外場', at: '10:32' });
  // Same item again, or a rate that already follows the item: nothing to reset, one entry only.
  const m = v.trail.length;
  assert.equal(assignItem(v, 0, '鉄くず', '外場').trail.length, m + 1);
  // Garbage → item: a rate left from before the garbage mark is reset as well.
  let g = setDustRate(assignItem(sequence(), 1, '鉄くず', '外場'), 1, 8, '外場');
  g = assignItem(markGarbage(g, 1, true, '外場'), 1, '鉄くず', '外場');
  assert.equal(g.bigScale.loads[1].dustRate, null);
});

test('明細 for 内場へ送る: small items plus assigned, non-garbage loads — the same count as 入力中 · N 品目 (task-22)', () => {
  const v = sequence();
  assert.equal(slipLineCount(v), 0);
  assert.equal(hasSlipLines(v), false, 'unassigned loads are not 明細');
  assert.equal(hasSlipLines(markGarbage(v, 0, true, '外場')), false, 'garbage is not 明細');
  const assigned = assignItem(v, 1, 'アルミ缶', '外場');
  assert.equal(slipLineCount(assigned), 1);
  assert.equal(hasSlipLines(assigned), true);
  assert.equal(slipLineCount({ ...assigned, items: [{ name: '銅A', weights: [1] }] }), 2);
  assert.equal(hasSlipLines({ items: [{ name: '銅A', weights: [1] }] }), true);
  assert.equal(hasSlipLines({ items: [] }), false);
});

test('fix round 1 (I-1): an item change that would drive the net below zero is rejected and the load keeps its state', () => {
  let v = assignItem(sequence(), 2, 'アルミ缶', '外場');        // 220 kg, dust 0 %
  v = setJudged(v, 2, 215, null, null, '外場');                  // net 5
  const before = JSON.stringify(v);
  assert.throws(() => assignItem(v, 2, '鉄くず', '外場'), /正味重量が0未満になります/); // 5 % = 11 → net −6
  assert.equal(JSON.stringify(v), before);
  // A hand-set rate being reset to a higher default is checked the same way.
  let w = setJudged(setDustRate(assignItem(sequence(), 2, '鉄くず', '外場'), 2, 0, '外場'), 2, 215, null, null, '外場');
  assert.throws(() => assignItem(w, 2, 'H鋼', '外場'), /正味重量が0未満になります/);
});

test('fix round 1 (M-4): marking a load as garbage clears its judged deduction, reason, note and hand-set rate — each recorded', () => {
  let v = assignItem(sequence(), 0, '鉄くず', '外場');
  v = setJudged(setDustRate(v, 0, 3, '外場'), 0, 20, '水分', '濡れている', '外場');
  const n = v.trail.length;
  v = markGarbage(v, 0, true, '外場', '11:00');
  const load = v.bigScale.loads[0];
  assert.deepEqual([load.garbage, load.item, load.judgedKg, load.judgedReason, load.note, load.dustRate], [true, null, 0, null, null, null]);
  assert.deepEqual(v.trail.slice(n).map(e => e.what), ['大秤 ゴミ区分', '大秤 認定控除変更', '大秤 ダスト率変更']);
  assert.deepEqual(v.trail.at(-2).after, { judgedKg: 0, judgedReason: null, note: null });
  // Back to an item: starts clean (no resurrected deduction).
  v = assignItem(v, 0, '鉄くず', '外場');
  assert.equal(netKg(v.bigScale, 0), 3430 - 171.5);
  // Nothing to clear → only the garbage entry.
  const clean = markGarbage(sequence(), 1, true, '外場');
  assert.deepEqual(clean.trail.slice(-1).map(e => e.what), ['大秤 ゴミ区分']);
  assert.equal(clean.trail.filter(e => e.what === '大秤 認定控除変更').length, 0);
});

test('fix round 1 (M-1): dust rate and judged deduction saved together, the net checked once on the result', () => {
  let v = assignItem(sequence(), 2, 'アルミ缶', '外場');        // 220 kg, 0 %
  v = setJudged(v, 2, 215, null, null, '外場');                  // net 5
  // rate 5 % (11) with judged 200 → net 9: valid as a whole, although "rate first" alone would be −6.
  const saved = setDeduction(v, 2, { rate: 5, judgedKg: 200, reason: 'ゴミ混入', note: null }, '外場', '12:00');
  assert.equal(netKg(saved.bigScale, 2), 9);
  assert.deepEqual(saved.trail.slice(-2).map(e => e.what), ['大秤 ダスト率変更', '大秤 認定控除変更']);
  assert.throws(() => setDeduction(v, 2, { rate: 5, judgedKg: 215, reason: null, note: null }, '外場'), /正味重量が0未満になります/);
  assert.throws(() => setDeduction(v, 2, { rate: 101, judgedKg: 0, reason: null, note: null }, '外場'), /率は 0〜100%/);
  // Unchanged fields add no entry; the item default is not written as a change.
  assert.equal(setDeduction(v, 2, { rate: 0, judgedKg: 215, reason: null, note: null }, '外場'), v);
});
