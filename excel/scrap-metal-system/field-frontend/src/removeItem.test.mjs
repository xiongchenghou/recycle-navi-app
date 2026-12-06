import test from 'node:test';
import assert from 'node:assert/strict';
import { removeVisitItem } from './removeItem.mjs';
const visit={status:'内場待ち',items:[{name:'鉄くず',weights:[12,3],by:'外場'},{name:'銅A',weights:[2],by:'内場'}]};
test('remove the whole selected item, retain original readings in audit and keep yellow status',()=>{
 const next=removeVisitItem(visit,'鉄くず',JSON.stringify(visit.items),'内場');
 assert.deepEqual(next.items.map(r=>r.name),['銅A']);
 assert.deepEqual(next.removedItems[0].item.weights,[12,3]);
 assert.equal(next.removedItems[0].actor,'内場');
 assert.equal(next.status,'内場待ち');
 assert.equal(visit.items.length,2);
});
test('stale, missing and archived targets cannot be removed',()=>{
 assert.throws(()=>removeVisitItem(visit,'鉄くず','old','外場'));
 assert.throws(()=>removeVisitItem(visit,'missing',JSON.stringify(visit.items),'外場'));
 assert.throws(()=>removeVisitItem({...visit,archived:true},'鉄くず',JSON.stringify(visit.items),'外場'));
});
