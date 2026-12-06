import test from 'node:test';
import assert from 'node:assert/strict';
import { completedVisits } from './completedVisits.mjs';
const visits = [
  {id:'a',status:'現場完了',completedDate:'2026-01-01',plate:{number:'998',region:'相模'}},
  {id:'b',status:'現場完了',completedDate:'2025-12-31',plate:{number:'998',region:'横浜'}},
  {id:'c',status:'内場待ち',completedDate:'2026-01-01',plate:{number:'998'}},
  {id:'d',status:'現場完了',completedDate:'2026-01-01',plate:{number:'8359'}}
];
const select=options=>completedVisits(visits,{today:'2026-01-01',yesterday:'2025-12-31',...options}).map(v=>v.id);
test('today default excludes yesterday and unfinished visits',()=>assert.deepEqual(select({}),['a','d']));
test('yesterday and inclusive year-crossing ranges do not drop boundary dates',()=>{
  assert.deepEqual(select({period:'yesterday'}),['b']);
  assert.deepEqual(select({period:'range',from:'2025-12-31',to:'2026-01-01'}),['a','b','d']);
  assert.deepEqual(select({period:'range',from:'2026-01-01',to:'2026-01-01'}),['a','d']);
  assert.deepEqual(select({period:'range',from:'2026-01-02',to:'2026-01-01'}),[]);
});
test('plate search keeps distinct same-number vehicles and supports printed format',()=>{
  assert.deepEqual(select({period:'all',query:'998'}),['a','b']);
  assert.deepEqual(select({period:'all',query:'横浜'}),['b']);
  assert.deepEqual(select({period:'all',query:'83-59'}),['d']);
  assert.deepEqual(select({period:'all',query:'9999'}),[]);
});
