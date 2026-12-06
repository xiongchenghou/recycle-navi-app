import { catalog, unitOf } from './catalog.mjs';

// 大秤（トラックスケール）: a visit may hold ONE truck-scale sequence. The truck is weighed
// loaded, then again after each drop-off, until it leaves empty (`closed`). Each drop between
// two consecutive weighings is a "load" (荷下ろし); the field may assign it an item, mark it as
// garbage (excluded from the slip, weight only — INTEGRATION G15 deducts the fee at payment, not
// here), or leave it unassigned (「品目 未定」) until an 外場 worker confirms it on site.
//
// Every operation is pure: it returns a NEW visit and never mutates its argument. Every saved
// change appends one `{what, before, after, by, at}` entry to `visit.trail` (R16).

const ARCHIVED = 'この来場は作業一覧から外されています。';
const NOT_STARTED = '大秤の計量が開始されていません。';
const now = () => new Date().toLocaleString('ja-JP');

// Dust default: iron-family catalog categories get 5%, everything else 0% (INTEGRATION §6.1 #8).
// A load's own `dustRate` (when not null) always wins over this default.
export function defaultDustRate(item) {
  return catalog.find(product => product.name === item)?.category === '鉄類' ? 5 : 0;
}

// ダスト引 = Round(基礎重量 × 率 / 100, 2), half-up — must match the order system's formula.
const round2 = value => Math.round((value + 1e-9) * 100) / 100;

// The same formula for a rate that is only typed, not saved yet (S3-Big-Deduct live preview).
export function dustFor(kg, rate) {
  return round2(kg * rate / 100);
}

function assertKg(kg, message = '0 より大きい整数の重量を入力してください。') {
  if (!Number.isInteger(kg) || kg <= 0) throw new Error(message);
}

// `target` names what the change touched — 「計量 N」 or 「荷下ろし N」 — for the 計量・修正履歴 page (task-22).
function appendTrail(visit, what, before, after, actor, at, target) {
  return [...(visit.trail || []), { what, target, before, after, by: actor, at }];
}
const loadTarget = i => `荷下ろし ${i + 1}`;

// --- Derived reads (pure functions of the stored sequence; nothing here is stored) ---------

// The weight actually dropped between the two weighings that bracket load `i` (0-based: load 0
// is 荷下ろし 1, between weighings[0] and weighings[1]). Always > 0 in a valid sequence.
export function loadKg(bigScale, i) {
  return bigScale.weighings[i].kg - bigScale.weighings[i + 1].kg;
}

export function effectiveDustRate(load) {
  if (load.garbage) return 0;
  return load.dustRate != null ? load.dustRate : (load.item ? defaultDustRate(load.item) : 0);
}

export function dustKg(bigScale, i) {
  const load = bigScale.loads[i];
  return load.garbage ? 0 : dustFor(loadKg(bigScale, i), effectiveDustRate(load));
}

export function judgedKg(bigScale, i) {
  return bigScale.loads[i].garbage ? 0 : bigScale.loads[i].judgedKg || 0;
}

// 正味重量 = 荷下ろし重量 − ダスト引 − 認定控除 (never negative; guarded on every write below).
export function netKg(bigScale, i) {
  return loadKg(bigScale, i) - dustKg(bigScale, i) - judgedKg(bigScale, i);
}

// 「品目 未定」／ゴミ／assigned item name — the S3 draft's per-load chip text.
export function loadStatus(load) {
  if (load.garbage) return 'ゴミ';
  if (load.item) return load.item;
  return '品目 未定';
}

export function unassignedLoadCount(bigScale) {
  return bigScale?.loads.filter(load => !load.garbage && !load.item).length || 0;
}

// 明細 of a visit: small-scale items + assigned, non-garbage loads. The one count behind 「入力中 · N 品目」 and the
// one rule behind 内場へ送る / the D7 drag to the waiting zone (visitWorkflow `submit`) — task-22.
export function slipLineCount(visit) {
  return (visit.items?.length || 0) + assignedLoadCount(visit.bigScale);
}
export const hasSlipLines = visit => slipLineCount(visit) > 0;

export function assignedLoadCount(bigScale) {
  return bigScale?.loads.filter(load => !load.garbage && load.item).length || 0;
}

// ゴミの積み下ろしは伝票に入れず金額計算もしない。重量だけ合計して記録する（INTEGRATION G15）。
export function garbageTotalKg(bigScale) {
  if (!bigScale) return 0;
  return bigScale.loads.reduce((sum, load, i) => sum + (load.garbage ? loadKg(bigScale, i) : 0), 0);
}

// Assigned, non-garbage loads only, summed per item name — merges into the slip alongside the
// small-scale `N 回目` readings (`visitRecords.mjs` `unitTotals`); garbage never appears here.
export function slipItemTotals(bigScale) {
  if (!bigScale) return [];
  const totals = new Map();
  bigScale.loads.forEach((load, i) => {
    if (load.garbage || !load.item) return;
    totals.set(load.item, (totals.get(load.item) || 0) + netKg(bigScale, i));
  });
  return [...totals].map(([name, totalKg]) => ({ name, totalKg: round2(totalKg) }));
}

function assertNetNotNegative(bigScale) {
  bigScale.loads.forEach((load, i) => {
    if (!load.garbage && netKg(bigScale, i) < 0) throw new Error('正味重量が0未満になります。控除を確認してください。');
  });
}

// --- Operations (pure: return a new visit; each appends one trail entry) -------------------

export function startBigScale(visit, kg, actor, at = now()) {
  if (visit.archived) throw new Error(ARCHIVED);
  if (visit.bigScale) throw new Error('大秤の計量は既に開始されています。');
  assertKg(kg);
  const bigScale = { weighings: [{ kg, at, by: actor }], closed: false, loads: [] };
  return { ...visit, bigScale, trail: appendTrail(visit, '大秤 計量開始', null, { kg }, actor, at, '計量 1') };
}

function pushWeighing(visit, kg, actor, at, { closed, what }) {
  if (visit.archived) throw new Error(ARCHIVED);
  if (!visit.bigScale) throw new Error(NOT_STARTED);
  if (visit.bigScale.closed) throw new Error('大秤の計量は既に空車で終了しています。');
  assertKg(kg);
  const { weighings, loads } = visit.bigScale;
  const previous = weighings[weighings.length - 1];
  if (kg >= previous.kg) throw new Error('前の計量より重くなっています。計量を確認してください。');
  const bigScale = {
    weighings: [...weighings, { kg, at, by: actor }],
    loads: [...loads, { item: null, garbage: false, dustRate: null, judgedKg: 0, judgedReason: null, note: null }],
    closed,
  };
  return { ...visit, bigScale, trail: appendTrail(visit, what, { kg: previous.kg }, { kg }, actor, at, `計量 ${weighings.length + 1}`) };
}

// Next drop-off weighing; the sequence stays open for more loads (「順序は自由」— iron, aluminium,
// a motor… in any order, and a garbage-only drop may happen in between — owner 09-26 15:0x).
export function addWeighing(visit, kg, actor, at = now()) {
  return pushWeighing(visit, kg, actor, at, { closed: false, what: '大秤 計量追加' });
}

// The truck's final, empty weighing. Until this happens the sequence reads 「空車未計量」 and stays
// open — office may add the empty weight later (office edit flows are frozen in this prototype;
// this just keeps the state representable).
export function closeWithEmpty(visit, kg, actor, at = now()) {
  return pushWeighing(visit, kg, actor, at, { closed: true, what: '大秤 計量終了（空車）' });
}

function loadIndex(bigScale, i) {
  if (!bigScale || !Number.isInteger(i) || i < 0 || i >= bigScale.loads.length) throw new Error('対象の荷下ろしが見つかりません。');
}

export function assignItem(visit, i, item, actor, at = now()) {
  if (visit.archived) throw new Error(ARCHIVED);
  if (!visit.bigScale) throw new Error(NOT_STARTED);
  loadIndex(visit.bigScale, i);
  if (item !== null && !catalog.some(product => product.name === item)) throw new Error('商品マスタから品目を選択してください。');
  // A load is a weight difference: an item counted in 本 (tyres) cannot be one (task-22).
  if (item !== null && unitOf(item) !== 'kg') throw new Error('本数で数える品目は大秤に割り当てられません。');
  const before = visit.bigScale.loads[i];
  // A different item brings its own default dust rate: a rate set by hand for the old item resets to null
  // (= follow the item), and that reset is its own recorded change (task-22 ruling).
  const reset = item !== before.item && before.dustRate != null;
  const loads = visit.bigScale.loads.map((load, index) => index === i ? { ...load, item, garbage: false, ...(reset ? { dustRate: null } : {}) } : load);
  const bigScale = { ...visit.bigScale, loads };
  // The new item's default rate (or the reset) can raise the dust above what the judged deduction left (I-1).
  assertNetNotNegative(bigScale);
  let trail = appendTrail(visit, '大秤 品目割当', { item: before.item, garbage: before.garbage }, { item, garbage: false }, actor, at, loadTarget(i));
  if (reset) trail = appendTrail({ trail }, '大秤 ダスト率変更', { dustRate: before.dustRate }, { dustRate: null }, actor, at, loadTarget(i));
  return { ...visit, bigScale, trail };
}

// ゴミ（伝票に入れない・別途控除）: excludes the load from slip items; no dust/judged deduction
// applies (INTEGRATION G15 — the fee is deducted at payment by the order system, not here).
export function markGarbage(visit, i, garbage, actor, at = now()) {
  if (visit.archived) throw new Error(ARCHIVED);
  if (!visit.bigScale) throw new Error(NOT_STARTED);
  loadIndex(visit.bigScale, i);
  const before = visit.bigScale.loads[i];
  // Garbage carries no deductions: its judged deduction, reason, note and hand-set rate are cleared, each as its own
  // recorded change, so turning it back into an item starts clean (fix round 1, M-4 ruling).
  const clearJudged = garbage && Boolean(before.judgedKg || before.judgedReason || before.note);
  const clearRate = garbage && before.dustRate != null;
  const loads = visit.bigScale.loads.map((load, index) => index === i ? {
    ...load, garbage: !!garbage, item: garbage ? null : load.item,
    ...(clearJudged ? { judgedKg: 0, judgedReason: null, note: null } : {}), ...(clearRate ? { dustRate: null } : {}),
  } : load);
  const bigScale = { ...visit.bigScale, loads };
  let trail = appendTrail(visit, '大秤 ゴミ区分', { item: before.item, garbage: before.garbage }, { item: garbage ? null : before.item, garbage: !!garbage }, actor, at, loadTarget(i));
  if (clearJudged) trail = appendTrail({ trail }, '大秤 認定控除変更', { judgedKg: before.judgedKg, judgedReason: before.judgedReason, note: before.note }, { judgedKg: 0, judgedReason: null, note: null }, actor, at, loadTarget(i));
  if (clearRate) trail = appendTrail({ trail }, '大秤 ダスト率変更', { dustRate: before.dustRate }, { dustRate: null }, actor, at, loadTarget(i));
  return { ...visit, bigScale, trail };
}

// Dust rate defaults from the item (iron 5%, else 0%; 0–100), editable by whoever records it.
export function setDustRate(visit, i, rate, actor, at = now()) {
  if (visit.archived) throw new Error(ARCHIVED);
  if (!visit.bigScale) throw new Error(NOT_STARTED);
  loadIndex(visit.bigScale, i);
  if (rate !== null && !(Number.isFinite(rate) && rate >= 0 && rate <= 100)) throw new Error('率は 0〜100% の範囲で入力してください。');
  const before = visit.bigScale.loads[i];
  const loads = visit.bigScale.loads.map((load, index) => index === i ? { ...load, dustRate: rate } : load);
  const bigScale = { ...visit.bigScale, loads };
  assertNetNotNegative(bigScale);
  return { ...visit, bigScale, trail: appendTrail(visit, '大秤 ダスト率変更', { dustRate: before.dustRate }, { dustRate: rate }, actor, at, loadTarget(i)) };
}

// 認定控除（例: ゴミ混入など）— optional reason, one place to write it (owner 09-26 15:0x).
export function setJudged(visit, i, kg, reason, note, actor, at = now()) {
  if (visit.archived) throw new Error(ARCHIVED);
  if (!visit.bigScale) throw new Error(NOT_STARTED);
  loadIndex(visit.bigScale, i);
  if (!(Number.isFinite(kg) && kg >= 0)) throw new Error('0 以上の重量を入力してください。');
  const before = visit.bigScale.loads[i];
  const loads = visit.bigScale.loads.map((load, index) => index === i
    ? { ...load, judgedKg: kg, judgedReason: reason === undefined ? load.judgedReason : (reason || null), note: note === undefined ? load.note : (note || null) }
    : load);
  const bigScale = { ...visit.bigScale, loads };
  assertNetNotNegative(bigScale);
  const after = loads[i];
  return { ...visit, bigScale, trail: appendTrail(visit, '大秤 認定控除変更',
    { judgedKg: before.judgedKg, judgedReason: before.judgedReason, note: before.note }, { judgedKg: kg, judgedReason: after.judgedReason, note: after.note }, actor, at, loadTarget(i)) };
}

// 「この内訳で確定」 (S3-Big-Deduct): dust rate and judged deduction saved together — both applied, then the net checked
// once on the result (a valid combined change must not fail half-way, fix round 1 M-1). Each changed part is its own
// trail entry; the item's default rate is not written as a change. Returns the same visit when nothing changed.
export function setDeduction(visit, i, { rate, judgedKg: kg, reason = null, note = null }, actor, at = now()) {
  if (visit.archived) throw new Error(ARCHIVED);
  if (!visit.bigScale) throw new Error(NOT_STARTED);
  loadIndex(visit.bigScale, i);
  if (!(Number.isFinite(rate) && rate >= 0 && rate <= 100)) throw new Error('率は 0〜100% の範囲で入力してください。');
  if (!(Number.isFinite(kg) && kg >= 0)) throw new Error('0 以上の重量を入力してください。');
  const before = visit.bigScale.loads[i];
  const rateChanged = rate !== effectiveDustRate(before);
  const judged = { judgedKg: kg, judgedReason: reason || null, note: note || null };
  const judgedChanged = judged.judgedKg !== (before.judgedKg || 0) || judged.judgedReason !== (before.judgedReason || null) || judged.note !== (before.note || null);
  if (!rateChanged && !judgedChanged) return visit;
  const loads = visit.bigScale.loads.map((load, index) => index === i ? { ...load, ...(rateChanged ? { dustRate: rate } : {}), ...(judgedChanged ? judged : {}) } : load);
  const bigScale = { ...visit.bigScale, loads };
  assertNetNotNegative(bigScale);
  let trail = visit.trail;
  if (rateChanged) trail = appendTrail({ trail }, '大秤 ダスト率変更', { dustRate: before.dustRate }, { dustRate: rate }, actor, at, loadTarget(i));
  if (judgedChanged) trail = appendTrail({ trail }, '大秤 認定控除変更', { judgedKg: before.judgedKg, judgedReason: before.judgedReason, note: before.note }, judged, actor, at, loadTarget(i));
  return { ...visit, bigScale, trail };
}

// Corrects a weighing already recorded (mis-read scale, etc). The ORIGINAL value stays only in
// the trail entry — the sequence itself always holds the current value, and every load next to
// this weighing recomputes from it (loadKg / dustKg / netKg are derived, never stored).
export function correctWeighing(visit, n, kg, actor, at = now()) {
  if (visit.archived) throw new Error(ARCHIVED);
  if (!visit.bigScale) throw new Error(NOT_STARTED);
  const { weighings, loads } = visit.bigScale;
  if (!Number.isInteger(n) || n < 0 || n >= weighings.length) throw new Error('対象の計量が見つかりません。');
  assertKg(kg);
  const before = weighings[n].kg;
  if (before === kg) return visit;
  const nextWeighings = weighings.map((weighing, index) => index === n ? { ...weighing, kg } : weighing);
  const bigScale = { weighings: nextWeighings, loads, closed: visit.bigScale.closed };
  // The loads bracketing this weighing (n-1 and n) are the only ones affected; recheck both.
  [n - 1, n].forEach(i => {
    if (i < 0 || i >= loads.length) return;
    if (loadKg(bigScale, i) <= 0) throw new Error('前の計量より重くなっています。計量を確認してください。');
  });
  assertNetNotNegative(bigScale);
  return { ...visit, bigScale, trail: appendTrail(visit, '大秤 計量更正', { kg: before }, { kg }, actor, at, `計量 ${n + 1}`) };
}
