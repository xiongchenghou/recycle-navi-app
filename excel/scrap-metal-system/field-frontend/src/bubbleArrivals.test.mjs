import test from 'node:test';
import assert from 'node:assert/strict';
import { arrivalIds } from './bubbleArrivals.mjs';
const v = {id:'A',status:'現場作業中'};
test('initial load and unchanged records are not messages',()=>{
  assert.deepEqual(arrivalIds(null,[v]),[]);
  assert.deepEqual(arrivalIds([v],[{...v,plate:{number:'1234'}}]),[]);
});
test('new visit, submission and return arrive; claiming and restoration do not',()=>{
  assert.deepEqual(arrivalIds([], [v]),['A']);
  assert.deepEqual(arrivalIds([v],[{...v,status:'内場待ち'}]),['A']);
  assert.deepEqual(arrivalIds([v],[{...v,status:'内場待ち',officeStarted:true}]),[]);
  assert.deepEqual(arrivalIds([{...v,status:'内場待ち'}],[{...v,status:'要修正'}]),['A']);
  assert.deepEqual(arrivalIds([{...v,archived:true}],[v]),[]);
});
