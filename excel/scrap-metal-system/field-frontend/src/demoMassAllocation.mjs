import { catalog, unitOf } from './catalog.mjs';
import { projectMassAllocation } from './massAllocation.mjs';
import { unitAmountTotals } from './unitAmountTotals.mjs';
import { deductionAmounts } from './visitRecords.mjs';

// Local demonstration only. This ledger is not sent through FIELD/producer and
// is not a substitute for the order owner's transactional adoption contract.
// Catalog names below are explicitly local snapshot keys, never backend IDs.
export const demoMassSnapshot = visit => JSON.stringify([visit.id, visit.items, visit.fieldDraftReadings || [], visit.massAllocations || {}]);
export function demoMassTotals(visit) {
  const totals = unitAmountTotals(visit.items || []).map(row => ({ ...row, recovered: 0, remeasured: 0 }));
  const kg = totals.find(row => row.unit === 'kg');
  if (kg) for (const id of Object.keys(visit.massAllocations || {})) {
    const view = demoMassReading(visit, id), original = originalReading(visit, id);
    kg.deduction += Number(view.garbageDecimal) - Number(original.deductionRaw);
    kg.recovered += Number(view.recoverableDecimal);
    kg.remeasured += view.children.filter(child => child.measured).reduce((sum, child) => sum + Number(child.amountRaw), 0);
  }
  return totals.map(row => ({ ...row, deduction: round(row.deduction), recovered: round(row.recovered), remeasured: round(row.remeasured), net: round(row.gross - row.deduction - row.remeasured) }));
}
const round = value => Math.round(value * 1000) / 1000;
export function demoMassBound(visit, id) {
  return Boolean(visit.massAllocations?.[id]) || Object.values(visit.massAllocations || {}).some(ledger => acceptedEntries(ledger.events).some(event => event.kind === 'recoverable' && event.targetReadingId === id));
}
export function demoMassAmounts(visit, row, index) {
  const indices = index == null ? row.weights.map((_, i) => i) : [index];
  const values = indices.map(i => {
    const id = row.readingIds?.[i];
    if (!visit.massAllocations?.[id]) return deductionAmounts(row, i);
    const view = demoMassReading(visit, id);
    return { gross: Number(view.grossRaw), deduction: Number(view.garbageDecimal), net: Number(view.originalNetDecimal) };
  });
  return Object.fromEntries(['gross', 'deduction', 'net'].map(key => [key, round(values.reduce((sum, value) => sum + value[key], 0))]));
}
const fail = message => { throw new Error(message); };
const canonical = value => String(value).replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
function originalReading(visit, id) {
  if (typeof id !== 'string' || !id) fail('元の計量を選択してください。');
  const found = [];
  for (const row of visit.items || []) row.readingIds?.forEach((value, index) => { if (value === id) found.push({ row, index }); });
  if (found.length !== 1) fail('元の計量が見つからないか、識別が重複しています。');
  const { row, index } = found[0];
  if (!catalog.some(product => product.name === row.name) || unitOf(row.name) !== 'kg') fail('重量品目の計量を選択してください。');
  return { row, index, grossRaw: String(row.weights[index]), deductionRaw: String(row.deductions?.[index] || 0) };
}
function opening(visit, id) {
  const { row, grossRaw, deductionRaw } = originalReading(visit, id);
  const source = { readingId: id, grossRaw, measurementUnit: 'kg', productId: null };
  const events = Number(deductionRaw) ? [{ eventId: `local-opening:${id}`, sourceReadingId: id, entryId: `local-opening:${id}`, kind: 'garbage', amountRaw: deductionRaw, targetReadingId: null, productId: null, reason: null, supersedes: null, outcome: 'accepted' }] : [];
  return { source, sourceName: row.name, openingDeductionRaw: deductionRaw, events };
}
function ledgerFor(visit, id) {
  const original = originalReading(visit, id), ledger = visit.massAllocations?.[id] || opening(visit, id);
  if (ledger.sourceName !== original.row.name || ledger.source.grossRaw !== original.grossRaw || ledger.openingDeductionRaw !== original.deductionRaw) fail('元の実称・品目が変わっています。割り当て履歴を確認してください。');
  return ledger;
}
function acceptedEntries(history) {
  const entries = new Map(), applied = new Set();
  for (const event of history) if (event.outcome === 'accepted' && !applied.has(event.eventId)) {
    applied.add(event.eventId); entries.set(event.entryId, event);
  }
  return [...entries.values()];
}
export function demoMassReading(visit, id) {
  const ledger = ledgerFor(visit, id), view = projectMassAllocation(ledger.source, ledger.events);
  return { ...view, sourceName: ledger.sourceName, entries: acceptedEntries(view.history), children: view.recoverable.map(event => ({
    id: event.targetReadingId, entryId: event.entryId, sourceReadingId: id, name: event.productId.slice('demo-name:'.length), amountRaw: event.amountRaw,
    measured: (visit.items || []).some(row => row.readingIds?.includes(event.targetReadingId)),
  })) };
}
export function applyDemoMassEntry(visit, input) {
  if (visit.archived) fail('この来場は作業一覧から外されています。');
  if (demoMassSnapshot(visit) !== input.expectedSnapshot) fail('記録が更新されました。現在の明細を開き直してください。');
  if (!['garbage', 'recoverable'].includes(input.kind)) fail('割り当て先を確認してください。');
  for (const other of Object.values(visit.massAllocations || {})) if (acceptedEntries(other.events).some(event => event.kind === 'recoverable' && event.targetReadingId === input.sourceReadingId)) fail('分出先からの再分出には未対応です。元の計量から指定してください。');
  const ledger = ledgerFor(visit, input.sourceReadingId);
  const previous = acceptedEntries(projectMassAllocation(ledger.source, ledger.events).history).find(event => event.entryId === input.entryId);
  const replay = ledger.events.find(event => event.eventId === input.eventId);
  let productId = null;
  if (input.kind === 'recoverable') {
    const product = catalog.find(row => row.name === input.targetName);
    if (!product || product.unit !== 'kg') fail('分出先は商品マスタの重量品目から選択してください。');
    productId = `demo-name:${product.name}`;
    if (input.targetReadingId === input.sourceReadingId) fail('分出先に元の計量は使えません。');
    if (visit.fieldDraftReadings?.some(row => row.id === input.targetReadingId)) fail('未完成の明細は分出先計量に使えません。');
    const measured = (visit.items || []).flatMap(row => (row.readingIds || []).map((id, index) => ({ id, name: row.name, raw: String(row.weights[index]), deduction: row.deductions?.[index] || 0 }))).filter(row => row.id === input.targetReadingId);
    if (measured.length && (measured.length !== 1 || measured[0].name !== product.name || measured[0].deduction || canonical(measured[0].raw) !== canonical(input.amountRaw))) fail('既存の分出先計量と品目・重量が一致していません。');
    for (const [sourceId, other] of Object.entries(visit.massAllocations || {})) {
      if (sourceId === input.targetReadingId) fail('別の割り当て元は分出先にできません。');
      for (const event of other.events) if (event.kind === 'recoverable' && event.targetReadingId === input.targetReadingId && (sourceId !== input.sourceReadingId || event.entryId !== input.entryId)) fail('分出先は別の割り当てで使用されています。');
    }
  } else if (input.targetReadingId !== null || input.targetName !== null) fail('ゴミ控除に商品や分出先計量は指定できません。');
  for (const [sourceId, other] of Object.entries(visit.massAllocations || {})) if (sourceId !== input.sourceReadingId && other.events.some(event => event.eventId === input.eventId)) fail('原イベントの識別が重複しています。');
  const event = { eventId: input.eventId, sourceReadingId: input.sourceReadingId, entryId: input.entryId, kind: input.kind, amountRaw: input.amountRaw,
    targetReadingId: input.targetReadingId, productId, reason: null, supersedes: replay ? replay.supersedes : previous?.eventId || null, outcome: 'accepted' };
  const events = [...ledger.events, event];
  try { projectMassAllocation(ledger.source, events); } // Validate each accepted prefix before publishing any change.
  catch (error) {
    if (error instanceof TypeError) fail('重量と元の記録を確認してください。控除と材料分出の合計は原実称を超えられません。');
    throw error;
  }
  return { ...visit, massAllocations: { ...(visit.massAllocations || {}), [input.sourceReadingId]: { ...ledger, events } }, changedAfterHandoff: visit.hasBeenSubmitted || visit.changedAfterHandoff };
}
