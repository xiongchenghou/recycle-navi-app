import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDemoMassEntry, demoMassSnapshot, demoMassReading, demoMassTotals, demoMassBound } from './demoMassAllocation.mjs';

const source = () => ({ id: 'visit-1', items: [{ name: '銅A', weights: [10], readingIds: ['copper-original'], by: 'existing-demo' }], fieldReadingSources: [{ id: 'copper-original', name: '銅A', weight: '10', deduction: '' }] });
const operation = (visit, overrides = {}) => ({ sourceReadingId: 'copper-original', entryId: 'entry-1', eventId: 'event-1', kind: 'recoverable', amountRaw: '0.5', targetReadingId: 'brass-derived', targetName: '真鍮A（付物無）', expectedSnapshot: demoMassSnapshot(visit), ...overrides });

test('copper split retains original measurement and a separate non-measured brass identity', () => {
  const before = source(), after = applyDemoMassEntry(before, operation(before));
  assert.deepEqual(after.items, before.items);
  assert.deepEqual(after.fieldReadingSources, before.fieldReadingSources);
  const view = demoMassReading(after, 'copper-original');
  assert.equal(view.grossRaw, '10'); assert.equal(view.originalNetDecimal, '9.5');
  assert.equal(view.garbageDecimal, '0'); assert.equal(view.children[0].name, '真鍮A（付物無）');
  assert.equal(view.children[0].id, 'brass-derived'); assert.equal(view.children[0].amountRaw, '0.5');
  assert.equal(view.children[0].measured, false);
  assert.equal(after.items.length, 1);
});

test('garbage is an additional entry, not a second subtraction of recoverable metal', () => {
  let visit = source(); visit = applyDemoMassEntry(visit, operation(visit));
  visit = applyDemoMassEntry(visit, operation(visit, { entryId: 'dust-1', eventId: 'dust-event-1', kind: 'garbage', amountRaw: '0.2', targetReadingId: null, targetName: null }));
  const view = demoMassReading(visit, 'copper-original');
  assert.equal(view.originalNetDecimal, '9.3'); assert.equal(view.garbageDecimal, '0.2');
  assert.equal(view.recoverableDecimal, '0.5'); assert.equal(view.children.length, 1);
});

test('changing the same split entry preserves its child and every prior raw amount', () => {
  let visit = source(); visit = applyDemoMassEntry(visit, operation(visit, { amountRaw: '0' }));
  visit = applyDemoMassEntry(visit, operation(visit, { eventId: 'event-2', amountRaw: '0.5' }));
  const view = demoMassReading(visit, 'copper-original');
  assert.equal(view.children.length, 1); assert.equal(view.children[0].id, 'brass-derived');
  assert.deepEqual(view.history.map(row => row.amountRaw), ['0', '0.5']);
  assert.equal(view.history[1].supersedes, 'event-1');
});

test('several garbage entries can be appended, then one changed without overwriting the others', () => {
  let visit = source();
  const garbage = (eventId, entryId, amountRaw) => operation(visit, { eventId, entryId, kind: 'garbage', amountRaw, targetReadingId: null, targetName: null });
  visit = applyDemoMassEntry(visit, garbage('d1', 'dust1', '0.2'));
  visit = applyDemoMassEntry(visit, garbage('d2', 'dust2', '0.3'));
  visit = applyDemoMassEntry(visit, garbage('d3', 'dust1', '0.1'));
  const view = demoMassReading(visit, 'copper-original');
  assert.equal(view.garbageDecimal, '0.4'); assert.equal(view.originalNetDecimal, '9.6');
  assert.deepEqual(view.history.map(row => row.amountRaw), ['0.2', '0.3', '0.1']);
});

test('legacy single deduction is retained as an explicit local opening balance only once', () => {
  let visit = source(); visit.items[0].deductions = [1];
  visit = applyDemoMassEntry(visit, operation(visit));
  visit = applyDemoMassEntry(visit, operation(visit, { eventId: 'event-2', amountRaw: '1' }));
  const view = demoMassReading(visit, 'copper-original');
  assert.equal(view.originalNetDecimal, '8'); assert.equal(view.garbageDecimal, '1');
  assert.equal(view.history.filter(row => row.eventId.startsWith('local-opening:')).length, 1);
  assert.deepEqual(visit.items[0].deductions, [1]);
});

test('counted items, missing identities, unknown names and over-allocation are refused without mutation', () => {
  const visit = source(), before = JSON.stringify(visit);
  assert.throws(() => applyDemoMassEntry(visit, operation(visit, { targetName: 'not-a-catalog-name' })));
  assert.throws(() => applyDemoMassEntry(visit, operation(visit, { amountRaw: '10.1' })));
  assert.throws(() => applyDemoMassEntry(visit, operation(visit, { targetReadingId: 'copper-original' })));
  const counted = { items: [{ name: 'タイヤ小（12-13インチ）', weights: [4], readingIds: ['copper-original'] }] };
  assert.throws(() => applyDemoMassEntry(counted, operation(counted)));
  assert.throws(() => demoMassReading({ items: [{ name: '銅A', weights: [10] }] }, 'copper-original'));
  assert.equal(JSON.stringify(visit), before);
});

test('stale visit snapshots and altered original measurement are not silently rewritten', () => {
  const visit = source(), input = operation(visit);
  const newer = { ...visit, items: [...visit.items, { name: '鉄くず', weights: [2], readingIds: ['other-reading'] }] };
  assert.throws(() => applyDemoMassEntry(newer, input));
  const allocated = applyDemoMassEntry(visit, input);
  assert.throws(() => demoMassReading({ ...allocated, items: [{ ...allocated.items[0], weights: [9] }] }, 'copper-original'));
});

test('replay of the original event never creates another child or deduction', () => {
  const visit = source(), input = operation(visit), allocated = applyDemoMassEntry(visit, input);
  const replay = applyDemoMassEntry(allocated, { ...input, expectedSnapshot: demoMassSnapshot(allocated) });
  assert.equal(demoMassReading(replay, 'copper-original').children.length, 1);
  assert.equal(demoMassReading(replay, 'copper-original').originalNetDecimal, '9.5');
  assert.throws(() => applyDemoMassEntry(allocated, { ...input, amountRaw: '1', expectedSnapshot: demoMassSnapshot(allocated) }));
});

test('an already measured brass reading can be explicitly linked without creating or replacing it', () => {
  const visit = source();
  visit.items.push({ name: '真鍮A（付物無）', weights: [0.5], readingIds: ['brass-original'], by: 'existing-demo' });
  const after = applyDemoMassEntry(visit, operation(visit, { targetReadingId: 'brass-original' }));
  assert.deepEqual(after.items, visit.items);
  const child = demoMassReading(after, 'copper-original').children[0];
  assert.equal(child.id, 'brass-original'); assert.equal(child.measured, true);
  assert.equal(demoMassReading(after, 'copper-original').originalNetDecimal, '9.5');
  assert.throws(() => applyDemoMassEntry(visit, operation(visit, { targetReadingId: 'brass-original', amountRaw: '0.6' })));
});

test('an old accepted replay cannot roll back the latest entry shown to the operator', () => {
  const visit = source(), first = operation(visit);
  let allocated = applyDemoMassEntry(visit, first);
  allocated = applyDemoMassEntry(allocated, operation(allocated, { eventId: 'event-2', amountRaw: '1' }));
  allocated = applyDemoMassEntry(allocated, { ...first, expectedSnapshot: demoMassSnapshot(allocated) });
  const view = demoMassReading(allocated, 'copper-original');
  assert.equal(view.originalNetDecimal, '9');
  assert.equal(view.children[0].amountRaw, '1');
  assert.equal(view.entries.find(entry => entry.entryId === 'entry-1').amountRaw, '1');
});

test('a pending draft cannot be consumed as a derived target and a linked target cannot be reallocated', () => {
  const pending = { ...source(), fieldDraftReadings: [{ id: 'brass-derived', name: '', weight: '0.5', deduction: '' }] };
  assert.throws(() => applyDemoMassEntry(pending, operation(pending)));
  const visit = source(); visit.items.push({ name: '真鍮A（付物無）', weights: [0.5], readingIds: ['brass-original'] });
  const linked = applyDemoMassEntry(visit, operation(visit, { targetReadingId: 'brass-original' }));
  assert.throws(() => applyDemoMassEntry(linked, operation(linked, { sourceReadingId: 'brass-original', targetReadingId: 'third-reading', entryId: 'entry-2', eventId: 'event-2', amountRaw: '0.1' })));
});

test('derived metal remains in net totals while garbage leaves the measured mass', () => {
  let visit = source(); visit = applyDemoMassEntry(visit, operation(visit));
  visit = applyDemoMassEntry(visit, operation(visit, { kind: 'garbage', entryId: 'dust', eventId: 'dust-event', amountRaw: '0.2', targetReadingId: null, targetName: null }));
  const total = demoMassTotals(visit).find(row => row.unit === 'kg');
  assert.deepEqual(total, { unit: 'kg', gross: 10, deduction: 0.2, recovered: 0.5, remeasured: 0, net: 9.8 });
});

test('already measured derived metal is explicitly remeasured, not counted twice in net totals', () => {
  const visit = source(); visit.items.push({ name: '真鍮A（付物無）', weights: [0.5], readingIds: ['brass-original'] });
  const after = applyDemoMassEntry(visit, operation(visit, { targetReadingId: 'brass-original' }));
  assert.deepEqual(demoMassTotals(after), [{ unit: 'kg', gross: 10.5, deduction: 0, recovered: 0.5, remeasured: 0.5, net: 10 }]);
  assert.equal(demoMassBound(after, 'copper-original'), true);
  assert.equal(demoMassBound(after, 'brass-original'), true);
  assert.equal(demoMassBound(after, 'unrelated'), false);
});

test('without an allocation ledger totals retain every original unit and original deduction', () => {
  const visit = source(); visit.items[0].deductions = [1];
  visit.items.push({ name: 'タイヤ小（12-13インチ）', weights: [3] });
  assert.deepEqual(demoMassTotals(visit), [
    { unit: 'kg', gross: 10, deduction: 1, recovered: 0, remeasured: 0, net: 9 },
    { unit: '本', gross: 3, deduction: 0, recovered: 0, remeasured: 0, net: 3 },
  ]);
});
