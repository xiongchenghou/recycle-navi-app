import { unitOf } from './catalog.mjs';
import { unitTotals } from './visitRecords.mjs';
import {
  dustFor, setDeduction, slipLineCount, effectiveDustRate, garbageTotalKg, loadKg, netKg, unassignedLoadCount,
} from './bigScale.mjs';

// 大秤 field screens (task-22, S3-Big-*): every decision the screens make, as pure functions of the
// stored sequence (bigScale.mjs) and of what is typed. The screens only lay these out.

export const JUDGED_REASONS = ['水分', 'ゴミ混入', '付着物', 'その他'];
export const WEIGH_PAGES = ['big-start', 'big-next', 'big-empty'];
const MAX_INT_DIGITS = 6; // 999,999 kg — no truck scale reads more.
const round2 = value => Math.round((value + 1e-9) * 100) / 100;

// Page keypad typing. Whole kg (weighings): '00' key, the decimal point is ignored, no leading zeros
// (a field of only zeros stays empty). `decimals` > 0 (deductions, the dust rate): one point, at most
// that many decimals.
export function typeWeightKey(value, key, { decimals = 0 } = {}) {
  const v = String(value || '');
  if (key === '.') return !decimals || v.includes('.') ? v : `${v || '0'}.`;
  const [int, dec] = v.split('.');
  if (dec !== undefined) return dec.length + key.length > decimals ? v : v + key;
  let next = (int + key).replace(/^0+(?=\d)/, '');
  if (!decimals && /^0+$/.test(next)) next = '';
  return next.length > MAX_INT_DIGITS ? v : next;
}

const grouped = int => int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
// What the value box shows while typing: thousands separators, the typed decimals kept as they are.
export function formatKgInput(value) {
  const v = String(value || '');
  if (!v) return '0';
  const [int, dec] = v.split('.');
  return dec === undefined ? grouped(int || '0') : `${grouped(int || '0')}.${dec}`;
}
// Weighings and drops are whole kg; derived weights (dust, judged, net) keep one or two decimals.
export const formatKg = kg => Number(kg).toLocaleString('en-US', { maximumFractionDigits: 0 });
export const formatNetKg = kg => Number(kg).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 });

// 'HH:MM' of a stored `at` (toLocaleString('ja-JP'): '2026/9/26 9:40:00').
export function clockOf(at) {
  const match = String(at || '').match(/(\d{1,2}):(\d{2})/);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : '';
}

// S3-Big-Start (first, loaded weighing) / next weighing after a drop-off / the final empty weighing.
// Once a sequence exists the start page can only add the next weighing (a second start is never offered).
// `loadKg` previews the drop the typed weight would record (null until it is a real, positive drop).
export function weighPage(bigScale, page, typed) {
  const count = bigScale?.weighings.length || 0;
  if (!count) return { mode: 'start', reading: 1, label: '総重量', previous: null, loadKg: null, loadNumber: null };
  const previous = bigScale.weighings[count - 1].kg, kg = Number(typed);
  const mode = page === 'big-empty' ? 'empty' : 'next';
  return {
    mode, reading: count + 1, label: mode === 'empty' ? '空車重量' : '荷下ろし後の重量', previous,
    loadKg: typed && kg > 0 && kg < previous ? previous - kg : null, loadNumber: count,
  };
}

const statusOf = load => load.garbage ? 'garbage' : load.item ? 'item' : 'unassigned';

// S3-Big-Sequence: 計量 1, 荷下ろし 1, 計量 2, … — the last weighing is 最新 while the truck is still
// being unloaded, 空車 once the empty weighing closed the sequence.
export function bigSequenceRows(bigScale) {
  const last = bigScale.weighings.length - 1, rows = [];
  bigScale.weighings.forEach((weighing, n) => {
    rows.push({ kind: 'weighing', n: n + 1, kg: weighing.kg, time: clockOf(weighing.at), tag: n === last ? (bigScale.closed ? '空車' : '最新') : null });
    if (n < last) rows.push({ kind: 'load', i: n, number: n + 1, kg: loadKg(bigScale, n), status: statusOf(bigScale.loads[n]), item: bigScale.loads[n].item });
  });
  return rows;
}

// Where tapping a load goes: the item choice until it has one (garbage too — it can be changed back),
// then its breakdown. Read-only: always the breakdown, to look at.
export function loadTarget(load, readOnly = false) {
  if (readOnly) return 'big-deduct';
  return load.item && !load.garbage ? 'big-deduct' : 'big-assign';
}

// The detail rail's 大秤で計量 and its grey second line.
export function bigRailEntry(bigScale) {
  if (!bigScale) return { page: 'big-start', note: null };
  if (!bigScale.closed) return { page: 'big-seq', note: `計量中 · ${bigScale.weighings.length} 回目まで` };
  const unassigned = unassignedLoadCount(bigScale);
  return { page: 'big-seq', note: unassigned ? `品目未定 · ${unassigned} 件` : '空車で終了' };
}

// S3-Big-Done: the 大秤 block inside the item list. An assigned load shows its net; garbage and an
// unassigned load show the drop itself (garbage is recorded by weight only — the fee is taken at
// payment by the order system, never as a weight deduction here).
export function detailBlock(bigScale) {
  const { weighings } = bigScale;
  return {
    count: weighings.length, closed: bigScale.closed, gross: weighings[0].kg,
    empty: bigScale.closed ? weighings[weighings.length - 1].kg : null,
    rows: bigScale.loads.map((load, i) => {
      const status = statusOf(load);
      return { i, number: i + 1, status, item: load.item, kg: status === 'item' ? round2(netKg(bigScale, i)) : loadKg(bigScale, i) };
    }),
  };
}

// The item-list heading: small-scale items + assigned loads (as bubbleLines counts them); the loads'
// nets join the kg total. Garbage is only named beside it, never added.
export function detailTotals(visit) {
  const bigScale = visit.bigScale;
  const units = unitTotals(visit.items || []);
  const loads = bigScale ? bigScale.loads.reduce((sum, load, i) => sum + (load.item && !load.garbage ? netKg(bigScale, i) : 0), 0) : 0;
  const kg = units.find(u => u.unit === 'kg');
  if (loads) { if (kg) kg.total = round2(kg.total + loads); else units.unshift({ unit: 'kg', total: round2(loads) }); }
  return { count: slipLineCount(visit), units, garbageKg: garbageTotalKg(bigScale) };
}

// Only kg items can be a load (tyres are counted in 本).
export const assignable = name => unitOf(name) === 'kg';

// S3-Big-Deduct: the form starts from what is stored for the load. `field` = which value the page keypad types.
export function deductForm(bigScale, i) {
  const load = bigScale.loads[i];
  return { load: i, judged: load.judgedKg ? String(load.judgedKg) : '', rate: String(effectiveDustRate(load)), reason: load.judgedReason || null, note: load.note || '', field: 'judged' };
}

const RATE_ERROR = '率は 0〜100% の範囲で入力してください。';
const NET_ERROR = '正味重量が0未満になります。控除を確認してください。';
// Live breakdown of the typed form, computed exactly as the save will be. `error` = what the save would reject.
export function deductPreview(bigScale, i, form) {
  const kg = loadKg(bigScale, i), rate = Number(form.rate || 0), judged = Number(form.judged || 0);
  const rateOk = Number.isFinite(rate) && rate >= 0 && rate <= 100;
  const dust = rateOk ? dustFor(kg, rate) : 0;
  const net = round2(kg - dust - judged);
  return { loadKg: kg, rate, dust, judged, net, error: !rateOk ? RATE_ERROR : net < 0 ? NET_ERROR : '' };
}

// 「この内訳で確定」: save only what changed (bigScale.setDeduction — both parts applied, net checked once, one trail
// entry per changed part). Throws what the model rejects.
export function applyDeduct(visit, i, form, actor, at) {
  return setDeduction(visit, i, { rate: Number(form.rate || 0), judgedKg: Number(form.judged || 0), reason: form.reason || null, note: form.note?.trim() || null }, actor, at);
}

// What the deduct page shows: the per-visit draft of this load while editing; read-only (office took over, formal
// slips) always the stored values — a draft is never shown as if recorded, and is left untouched (fix round 1, I-2).
export function deductShown(draft, bigScale, i, readOnly) {
  return !readOnly && draft?.load === i ? draft : deductForm(bigScale, i);
}

// 計量・修正履歴 (task-22): one row per saved 大秤 change, oldest first. Japanese source strings; free notes stay as typed.
const TRAIL_TITLES = {
  '大秤 計量開始': '計量開始', '大秤 計量追加': '計量追加', '大秤 計量終了（空車）': '空車で終了', '大秤 計量更正': '計量の修正',
  '大秤 品目割当': '品目の割り当て', '大秤 ゴミ区分': '品目の割り当て', '大秤 ダスト率変更': 'ダスト率の変更', '大秤 認定控除変更': '認定控除の変更',
};
const itemText = value => value.garbage ? 'ゴミ' : value.item || '品目 未定';
const rateText = rate => rate == null ? '品目の既定' : `${rate}%`;
const judgedText = value => [`${formatNetKg(value.judgedKg || 0)} kg`, value.judgedReason, value.note].filter(Boolean).join(' · ');
export function bigTrailRows(trail) {
  return (trail || []).map(entry => {
    const { what, before, after } = entry;
    let from = null, to;
    if (what === '大秤 計量更正') { from = `${formatKg(before.kg)} kg`; to = `${formatKg(after.kg)} kg`; }
    else if (after && 'kg' in after) to = `${formatKg(after.kg)} kg`;
    else if (after && 'garbage' in after) { from = itemText(before); to = itemText(after); }
    else if (after && 'dustRate' in after) { from = rateText(before.dustRate); to = rateText(after.dustRate); }
    else if (after && 'judgedKg' in after) { from = judgedText(before); to = judgedText(after); }
    return { title: TRAIL_TITLES[what] || what, target: entry.target || '', before: from, after: to, by: entry.by, at: entry.at };
  });
}
