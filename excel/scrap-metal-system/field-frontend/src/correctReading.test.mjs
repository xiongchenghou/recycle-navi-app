import test from 'node:test';
import assert from 'node:assert/strict';
import { correctVisitReading } from './correctReading.mjs';
const fixture=()=>({id:'test',status:'内場待ち',items:[{name:'鉄くず',weights:[55,12],by:'original'},{name:'銅A',weights:[7],by:'other'}]});
const edit=(v,extra={})=>({expectedItems:JSON.stringify(v.items),sourceName:'鉄くず',index:0,name:'鉄くず',weight:50,...extra});
test('correct one reading, preserve others, source evidence and yellow state',()=>{const v=fixture();const updated=correctVisitReading(v,edit(v),'editor','time');assert.deepEqual(updated.items[0].weights,[50,12]);assert.deepEqual(v.items[0].weights,[55,12]);assert.equal(updated.status,'内場待ち');assert.equal(updated.changedAfterHandoff,true);assert.deepEqual(updated.corrections[0].before,{name:'鉄くず',weight:55});assert.equal(updated.corrections[0].actor,'editor');});
test('wrong item correction moves only selected reading into existing item',()=>{const v=fixture();const updated=correctVisitReading(v,edit(v,{name:'銅A',weight:50}),'editor');assert.deepEqual(updated.items[0].weights,[12]);assert.deepEqual(updated.items[1].weights,[7,50]);assert.deepEqual(updated.items[1].recorders,['other','original']);assert.equal(updated.items.reduce((n,r)=>n+r.weights.length,0),3);});
test('reject stale edits and invalid weights without changing source',()=>{const v=fixture();const stale=edit(v);const changed=correctVisitReading(v,edit(v),'editor');assert.throws(()=>correctVisitReading(changed,stale,'editor'),/更新/);for(const weight of [0,-1,'abc',Infinity])assert.throws(()=>correctVisitReading(v,edit(v,{weight}),'editor'));assert.deepEqual(v.items[0].weights,[55,12]);});
test('same-value save creates no false correction history',()=>{const v=fixture();assert.equal(correctVisitReading(v,edit(v,{weight:55}),'editor'),v);});
test('correction cannot create an item outside the shared catalog',()=>{const v=fixture();assert.throws(()=>correctVisitReading(v,edit(v,{name:'架空商品'}),'editor'));});
test('item correction moves the stable reading ID with its original gross and deduction identity',()=>{
 const v=fixture();v.items[0].readingIds=['a','b'];v.items[1].readingIds=['c'];
 const next=correctVisitReading(v,edit(v,{name:'銅A',weight:55}),'editor');
 assert.deepEqual(next.items[0].readingIds,['b']);
 assert.deepEqual(next.items[1].readingIds,['c','a']);
 assert.equal(next.corrections[0].readingId,'a');
});
