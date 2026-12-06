import { withFieldReadingOrder } from './fieldReadingOrder.mjs';
import { catalog, unitOf } from './catalog.mjs';

export const READ_ONLY_REASON = '内場対応中です。外場は閲覧のみです。';
const FORMAL_REASON = '正式単の処理中です。更正方法は旧注文コアとの連携確認待ちです。';

export function recordError({offline, conflict, editBlocked}) {
  if (offline) return '通信断：変更はまだ保存されていません。入力は保持しています。';
  if (conflict) return '別の端末で更新されています。自動上書きせず、現在の記録を確認してください。';
  if (editBlocked) return FORMAL_REASON;
  return '';
}

// Why the visit cannot be edited right now. Office handling (field view) is named as such;
// it is not a formal order being processed (C-F2b).
export function editBlockedReason({fieldReadOnly, editBlocked}) {
  if (fieldReadOnly) return READ_ONLY_REASON;
  return editBlocked ? FORMAL_REASON : '';
}

// Readings of one item, each with its own number (N 回目) and recorder.
export function itemReadings(row) {
  return row.weights.map((weight, index) => ({number:index + 1, weight:Number(weight), recorder:row.recorders?.[index] || row.by}));
}

// Weight entry preview: the number the next reading gets and the item total once it is saved.
export function nextReading(items, name, input) {
  const row = items.find(item => item.name === name);
  const sum = row ? row.weights.reduce((total, value) => total + Number(value), 0) : 0;
  const value = Number(input);
  return {number:(row?.weights.length || 0) + 1, total:sum + (Number.isFinite(value) && input !== '' ? value : 0)};
}

export function validateDeduction(name, gross, input = '') {
  const value = input === '' ? 0 : Number(input);
  if (!Number.isFinite(value) || value < 0 || value > gross) throw new Error('控除重量は0以上、実称重量以下で入力してください。');
  if (unitOf(name) !== 'kg' && value !== 0) throw new Error('数量品目には重量控除を入力できません。');
  return value;
}

// Gross stays untouched. Legacy readings without deductions mean zero deduction.
export function deductionAmounts(row, index) {
  const indices = index == null ? row.weights.map((_, i) => i) : [index];
  const gross = indices.reduce((sum, i) => sum + Number(row.weights[i]), 0);
  const deduction = indices.reduce((sum, i) => sum + Number(row.deductions?.[i] || 0), 0);
  const round = value => Math.round(value * 1000) / 1000;
  return {gross:round(gross),deduction:round(deduction),net:round(gross - deduction)};
}

export function appendVisitReading(visit, name, input, actor, deductionInput = '') {
  if (visit.archived) throw new Error('この来場は作業一覧から外されています。');
  if (!catalog.some(product => product.name === name)) throw new Error('商品マスタから品目を選択してください。');
  const value = Number(input);
  if (!Number.isFinite(value) || value <= 0) throw new Error('0 より大きい重量・数量を入力してください。');
  const deduction = validateDeduction(name, value, deductionInput);
  const found = visit.items.some(row => row.name === name);
  const items = found ? visit.items.map(row => row.name === name ? {...row,
    weights:[...row.weights,value], recorders:[...row.weights.map((_,index)=>row.recorders?.[index]||row.by),actor],
    ...(row.deductions || deduction ? {deductions:[...row.weights.map((_,index)=>row.deductions?.[index]||0),deduction]} : {})
  } : row) : [...visit.items,{name,weights:[value],by:actor,recorders:[actor],...(deduction ? {deductions:[deduction]} : {})}];
  return {...visit,items,changedAfterHandoff:visit.hasBeenSubmitted||visit.changedAfterHandoff};
}

// Demo raw drafts belong to the visit, not to a product name. Empty/malformed numeric
// text stays text here; only the explicit finish action can create a recorded reading.
export function putVisitDraftReading(visit, id, raw, actor) {
  if (visit.archived) throw new Error('この来場は作業一覧から外されています。');
  if (typeof id !== 'string' || !id || !raw || Object.keys(raw).sort().join(',') !== 'deduction,name,weight' ||
    ['name','weight','deduction'].some(key => typeof raw[key] !== 'string')) throw new Error('明細と原入力を確認してください。');
  if (raw.name && !catalog.some(product => product.name === raw.name)) throw new Error('商品マスタから品目を選択してください。');
  if (visit.fieldReadingSources?.some(row => row.id === id)) throw new Error('記録済みの計量です。修正入口から開いてください。');
  visit = withFieldReadingOrder(visit);
  const previous = visit.fieldDraftReadings || [], found = previous.some(row => row.id === id);
  const row = {id,...raw,by:previous.find(row => row.id === id)?.by || actor};
  return withFieldReadingOrder({...visit,fieldDraftReadings:found ? previous.map(value => value.id === id ? row : value) : [...previous,row]});
}

export function finishVisitDraftReading(visit, id, actor) {
  visit = withFieldReadingOrder(visit);
  const draft = visit.fieldDraftReadings?.find(row => row.id === id);
  if (!draft) throw new Error('対象の未入力明細が見つかりません。');
  const next = appendVisitReading(visit,draft.name,draft.weight,actor,draft.deduction);
  // Existing item totals are a display projection. Each appended weight keeps its
  // own stable identity; picking a product never selects a different draft by name.
  const items = next.items.map(row => row.name !== draft.name ? row : {...row,
    readingIds:[...(visit.items.find(value => value.name === draft.name)?.weights || []).map((_,index) =>
      visit.items.find(value => value.name === draft.name)?.readingIds?.[index] ?? null),id]});
  return {...next,items,fieldDraftReadings:visit.fieldDraftReadings.filter(row => row.id !== id),
    fieldReadingSources:[...(visit.fieldReadingSources || []),{...draft}]};
}

export function discardVisitDraftReading(visit, id, expectedDrafts, actor) {
  if (visit.archived || JSON.stringify(visit.fieldDraftReadings) !== expectedDrafts) throw new Error('記録が更新されました。現在の明細を確認してください。');
  const draft=visit.fieldDraftReadings?.find(row=>row.id===id);
  if(!draft)throw new Error('対象の未入力明細が見つかりません。');
  return {...visit,fieldDraftReadings:visit.fieldDraftReadings.filter(row=>row.id!==id),
    removedFieldDraftReadings:[...(visit.removedFieldDraftReadings||[]),{...draft,removedBy:actor,time:new Date().toLocaleString('ja-JP')}]};
}

// Heading totals per unit, in first-seen order: kg and 本 are never summed together.
export function unitTotals(items) {
  const totals = new Map();
  for (const row of items) {
    const unit = unitOf(row.name);
    totals.set(unit, (totals.get(unit) || 0) + row.weights.reduce((sum, value) => sum + Number(value), 0));
  }
  return [...totals].map(([unit, total]) => ({unit, total:Math.round(total * 1000) / 1000}));
}

// Display only: kg always shows one decimal (with thousands separators); counted units (本) as entered.
export function formatAmount(value, unit) {
  const number = Number(value);
  return unit === 'kg' ? number.toLocaleString('en-US', {minimumFractionDigits:1, maximumFractionDigits:1}) : String(number);
}
