import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldWorkListReceiver } from './fieldWorkListReceiver.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const row=(n,extra={})=>({workId:id(n),callDate:'2026-10-03',callNumber:n,plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null,lifecycle:'open',epoch:1,seq:0,...extra});
const page=(items,nextToken=null)=>({items,nextToken});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
function setup(reader){const calls=[];const receiver=createFieldWorkListReceiver({client:{readWorks:c=>{calls.push(c);return reader(c,calls.length);}}});return{receiver,calls};}
test('discovery starts unread and does not request data by constructing/subscribing',async()=>{
 const h=setup(async()=>page([]));h.receiver.subscribe(()=>{});assert.equal(h.calls.length,0);assert.equal(h.receiver.getSnapshot().complete,false);
 await h.receiver.loadFirst();assert.equal(h.receiver.getSnapshot().status,'ready');assert.equal(h.receiver.getSnapshot().complete,true);assert.equal(h.receiver.getSnapshot().error,null);
});
test('only complete validated pages append; zero and duplicate plate works remain separate',async()=>{
 const h=setup(async(_,n)=>n===1?page([row(1)],'next'):page([row(2)]));await h.receiver.loadFirst();
 assert.equal(h.receiver.getSnapshot().status,'partial');assert.equal(h.receiver.getSnapshot().items.length,1);await h.receiver.loadMore();
 assert.deepEqual(h.receiver.getSnapshot().items.map(r=>r.workId),[id(1),id(2)]);assert.ok(h.receiver.getSnapshot().items.every(r=>r.plate.number==='0'));
 assert.deepEqual(h.calls,[{afterToken:null,limit:100},{afterToken:'next',limit:100}]);assert.ok(!JSON.stringify(h.receiver.getSnapshot()).includes('nextToken'));
});
test('repeated read during flight shares one promise and publishes loading without losing old items',async()=>{
 const d=deferred(),h=setup(async(_,n)=>n===1?page([row(1)],'next'):d.promise);await h.receiver.loadFirst();
 const a=h.receiver.loadMore(),b=h.receiver.loadMore();assert.strictEqual(a,b);await Promise.resolve();assert.equal(h.calls.length,2);
 assert.equal(h.receiver.getSnapshot().status,'loading');assert.equal(h.receiver.getSnapshot().items.length,1);d.resolve(page([row(2)]));await a;
});
test('lost page preserves prior rows, publishes sanitized failure and retries the same token explicitly',async()=>{
 let fail=true;const h=setup(async(_,n)=>{if(n===1)return page([row(1)],'next');if(fail)throw Error('private detail');return page([row(2)]);});
 await h.receiver.loadFirst();await assert.rejects(h.receiver.loadMore());const s=h.receiver.getSnapshot();assert.equal(s.status,'error');assert.equal(s.items.length,1);
 assert.equal(s.complete,false);assert.ok(!JSON.stringify(s).includes('private detail'));fail=false;await h.receiver.loadMore();assert.equal(h.calls[2].afterToken,'next');
});
test('malformed second row rejects entire page instead of partly adding the first row',async()=>{
 const h=setup(async(_,n)=>n===1?page([row(1)],'next'):page([row(2),row(3,{plate:{number:'a'.repeat(33),region:null,class:null,kana:null}})]));
 await h.receiver.loadFirst();await assert.rejects(h.receiver.loadMore());assert.deepEqual(h.receiver.getSnapshot().items.map(r=>r.workId),[id(1)]);
});
test('cross-page ordering compares date and numeric call number, not plate or lexicographic number',async()=>{
 const h=setup(async(_,n)=>n===1?page([row(1,{callNumber:2})],'next'):page([row(2,{callNumber:10})]));await h.receiver.loadFirst();await h.receiver.loadMore();assert.equal(h.receiver.getSnapshot().items.length,2);
 const bad=setup(async(_,n)=>n===1?page([row(1,{callNumber:10})],'next'):page([row(2,{callNumber:2})]));await bad.receiver.loadFirst();await assert.rejects(bad.receiver.loadMore());assert.equal(bad.receiver.getSnapshot().items.length,1);
});
test('cross-page duplicate UUID with a later tuple and repeated token both fail',async()=>{
 for(const follow of [page([row(1,{callDate:'2026-10-04'})]),page([row(2)],'next')]){
 const h=setup(async(_,n)=>n===1?page([row(1)],'next'):follow);await h.receiver.loadFirst();await assert.rejects(h.receiver.loadMore());assert.equal(h.receiver.getSnapshot().items.length,1);}
});
test('successful explicit restart replaces rather than appends previous pages; failed restart keeps them stale',async()=>{
 let mode=0;const h=setup(async()=>{if(mode===0)return page([row(1)],'old');if(mode===1)throw Error('lost');return page([row(3)]);});
 await h.receiver.loadFirst();mode=1;await assert.rejects(h.receiver.loadFirst());assert.equal(h.receiver.getSnapshot().items[0].workId,id(1));
 mode=2;await h.receiver.loadFirst();assert.deepEqual(h.receiver.getSnapshot().items.map(r=>r.workId),[id(3)]);assert.equal(h.calls[2].afterToken,null);
});
test('qualification invalidation clears discovery and late response cannot resurrect rows',async()=>{
 const d=deferred(),h=setup(()=>d.promise),p=h.receiver.loadFirst();await Promise.resolve();h.receiver.invalidate();
 d.resolve(page([row(1)]));await assert.rejects(p);assert.equal(h.receiver.getSnapshot().status,'idle');assert.equal(h.receiver.getSnapshot().items.length,0);
 await assert.rejects(h.receiver.loadFirst());assert.equal(h.calls.length,1);
});
test('loading publication may invalidate before fetch; completed pagination never issues another request',async()=>{
 const h=setup(async()=>page([row(1)]));h.receiver.subscribe(()=>{if(h.receiver.getSnapshot().status==='loading')h.receiver.invalidate();});await assert.rejects(h.receiver.loadFirst());assert.equal(h.calls.length,0);
 const done=setup(async()=>page([]));await done.receiver.loadFirst();await assert.rejects(done.receiver.loadMore());assert.equal(done.calls.length,1);
});
