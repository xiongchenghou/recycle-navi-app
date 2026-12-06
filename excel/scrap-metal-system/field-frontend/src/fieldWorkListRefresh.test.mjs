import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldWorkListReceiver } from './fieldWorkListReceiver.mjs';

// Production 2026-10-12: a visit ended elsewhere (PC / administrator, lifecycle final) stayed on DT3's 来場一覧 until a reload,
// because the home read the list once. The home now re-reads it quietly at the work-read rhythm (receiver.refresh).
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const row=n=>({workId:id(n),callDate:'2026-10-03',callNumber:n,plate:{number:String(n),region:null,class:null,kana:null},vehicleHint:null,lifecycle:'open',epoch:1,seq:0});
const page=(items,nextToken=null)=>({items,nextToken});
function setup(){let items=[row(1),row(2)],fail=false;const calls=[];
 const receiver=createFieldWorkListReceiver({client:{readWorks:async c=>{calls.push(c);if(fail)throw Error('offline');return page(items);}}});
 return {receiver,calls,set:next=>{items=next;},fail:v=>{fail=v;}};}
test('a refresh drops a work the server no longer lists (ended elsewhere), without showing loading',async()=>{
 const h=setup();await h.receiver.loadFirst();const seen=[];h.receiver.subscribe(()=>seen.push(h.receiver.getSnapshot().status));
 h.set([row(1)]);assert.equal(await h.receiver.refresh(),true);
 assert.deepEqual(h.receiver.getSnapshot().items.map(r=>r.workId),[id(1)]);assert.deepEqual(seen,['ready'],'never loading');
});
test('an unchanged list publishes nothing (the cards keyed on the items are not read again)',async()=>{
 const h=setup();await h.receiver.loadFirst();const before=h.receiver.getSnapshot().items;let published=0;h.receiver.subscribe(()=>published++);
 assert.equal(await h.receiver.refresh(),false);assert.equal(published,0);assert.strictEqual(h.receiver.getSnapshot().items,before);
});
test('a failed refresh keeps the list on screen and shows no error (the person\'s own 再取得 still does)',async()=>{
 const h=setup();await h.receiver.loadFirst();h.fail(true);
 await assert.rejects(h.receiver.refresh());
 assert.equal(h.receiver.getSnapshot().status,'ready');assert.equal(h.receiver.getSnapshot().error,null);assert.equal(h.receiver.getSnapshot().items.length,2);
 await assert.rejects(h.receiver.loadFirst());assert.equal(h.receiver.getSnapshot().status,'error');
});
test('no refresh before the first load or over a person\'s load',async()=>{
 // A skipped re-read resolves null (no request, says nothing about the backend), not false (= the server answered unchanged).
 const h=setup();assert.equal(await h.receiver.refresh(),null);assert.equal(h.calls.length,0);
 const loading=h.receiver.loadFirst();assert.equal(await h.receiver.refresh(),null);await loading;assert.equal(h.calls.length,1);
});
