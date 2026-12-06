import test from 'node:test';
import assert from 'node:assert/strict';
import { appendVisitReading, deductionAmounts } from './visitRecords.mjs';
import { correctVisitReading } from './correctReading.mjs';
import { removeVisitItem } from './removeItem.mjs';

test('small scale retains gross and individual deductions across repeated readings', () => {
  const first = appendVisitReading({items:[]}, '鉄くず', '55', 'field', '2');
  const next = appendVisitReading(first, '鉄くず', '12', 'field');
  assert.deepEqual(next.items[0].weights, [55,12]);
  assert.deepEqual(next.items[0].deductions, [2,0]);
  assert.deepEqual(deductionAmounts(next.items[0]), {gross:67,deduction:2,net:65});
  assert.deepEqual(deductionAmounts(next.items[0], 0), {gross:55,deduction:2,net:53});
  assert.deepEqual(first.items[0].weights, [55]);
});
test('legacy correction callers preserve deduction and clearing is an audited change', () => {
  const visit = {items:[{name:'鉄くず',weights:[55],deductions:[2],by:'field'}]};
  const edit = {expectedItems:JSON.stringify(visit.items),sourceName:'鉄くず',index:0,name:'鉄くず',weight:'54'};
  assert.deepEqual(correctVisitReading(visit, edit, 'office').items[0].deductions, [2]);
  const cleared = correctVisitReading(visit, {...edit,weight:'55',deduction:''}, 'field');
  assert.deepEqual(cleared.items[0].deductions, [0]);
  assert.equal(cleared.corrections[0].before.deduction, 2);
  assert.equal(cleared.corrections[0].after.deduction, 0);
  assert.throws(() => correctVisitReading(cleared, edit, 'field'), /更新/);
});
test('deleting a deducted item retains an independent original snapshot', () => {
  const visit = {items:[{name:'鉄くず',weights:[55,12],deductions:[2,1],by:'field'}]};
  const removed = removeVisitItem(visit,'鉄くず',JSON.stringify(visit.items),'field');
  assert.deepEqual(removed.removedItems[0].item.deductions, [2,1]);
  assert.notEqual(removed.removedItems[0].item.deductions, visit.items[0].deductions);
  assert.deepEqual(deductionAmounts(removed.removedItems[0].item), {gross:67,deduction:3,net:64});
});
test('deduction boundaries preserve old data and separate counted units', () => {
  assert.deepEqual(deductionAmounts({weights:[12.5,13]}), {gross:25.5,deduction:0,net:25.5});
  for (const value of ['-1','56','Infinity','abc','.'])
    assert.throws(() => appendVisitReading({items:[]}, '鉄くず', '55', 'field', value));
  assert.deepEqual(deductionAmounts(appendVisitReading({items:[]}, '鉄くず', '55', 'field', '55').items[0]), {gross:55,deduction:55,net:0});
  assert.throws(() => appendVisitReading({items:[]}, 'タイヤ小（12-13インチ）', '4', 'field', '1'));
  assert.deepEqual(deductionAmounts(appendVisitReading({items:[]}, '鉄くず', '0.3', 'field', '0.1').items[0]), {gross:0.3,deduction:0.1,net:0.2});
});
test('correction preserves and moves the selected deduction with its original reading', () => {
  const visit = {items:[{name:'鉄くず',weights:[55,12],deductions:[2,1],by:'field'}, {name:'銅A',weights:[7],by:'office'}]};
  const edit = {expectedItems:JSON.stringify(visit.items),sourceName:'鉄くず',index:0,name:'銅A',weight:'55',deduction:'3'};
  const updated = correctVisitReading(visit, edit, 'office', 'now');
  assert.deepEqual(updated.items[0].deductions, [1]);
  assert.deepEqual(updated.items[1].deductions, [0,3]);
  assert.equal(updated.corrections[0].before.deduction, 2);
  assert.equal(updated.corrections[0].after.deduction, 3);
  assert.deepEqual(visit.items[0].deductions, [2,1]);
  assert.throws(() => correctVisitReading(visit, {...edit,weight:'1'}, 'office'));
  const unchanged = correctVisitReading(visit, {...edit,name:'鉄くず',deduction:'2'}, 'office');
  assert.equal(unchanged, visit);
});
