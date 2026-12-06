import test from 'node:test';
import assert from 'node:assert/strict';
import {createFieldCatalogReceiver} from './fieldCatalogReceiver.mjs';
const item=id=>({productId:id,name:'銅',categoryId:null,category:null,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:null,masterRevision:'a'.repeat(64)});
const page=(ids,nextToken=null)=>({items:ids.map(item),nextToken});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function setup(read){const calls=[];const receiver=createFieldCatalogReceiver({client:{readCatalog:q=>{calls.push(q);return read(q);}}});return {receiver,calls};}
test('first page publishes independent frozen rows and hides private pagination token',async()=>{
 const input=page(['9007199254740993'],'opaque.first'),h=setup(async()=>input);await h.receiver.loadFirst();
 const s=h.receiver.getSnapshot();assert.equal(s.status,'partial');assert.equal(s.complete,false);assert.deepEqual(h.calls,[{afterToken:null,limit:100}]);
 assert.deepEqual(Object.keys(s).sort(),['complete','error','items','names','status']);assert.deepEqual(s.names,{});assert.equal(JSON.stringify(s).includes('opaque.first'),false);
 assert.ok(Object.isFrozen(s.items[0]));input.items[0].name='changed';assert.equal(s.items[0].name,'銅');
});
test('next page follows original opaque token and only null marks completed pagination',async()=>{
 let n=0;const h=setup(async()=>++n===1?page(['9007199254740993'],'next'):page(['9223372036854775807']));
 await h.receiver.loadFirst();await h.receiver.loadMore();assert.equal(h.receiver.getSnapshot().status,'ready');assert.equal(h.receiver.getSnapshot().complete,true);
 assert.deepEqual(h.receiver.getSnapshot().items.map(x=>x.productId),['9007199254740993','9223372036854775807']);assert.equal(h.calls[1].afterToken,'next');
 await assert.rejects(h.receiver.loadMore());assert.equal(h.calls.length,2);
});
test('short or empty pages never infer completion from item count',async()=>{
 const h=setup(async()=>page(['1'],'next'));await h.receiver.loadFirst();assert.equal(h.receiver.getSnapshot().complete,false);
 const empty=setup(async()=>page([]));await empty.receiver.loadFirst();assert.equal(empty.receiver.getSnapshot().complete,true);assert.equal(empty.receiver.getSnapshot().status,'ready');
});
test('failed page keeps earlier rows and original next token for explicit retry without automatic network',async()=>{
 let n=0;const h=setup(async()=>{n++;if(n===2)throw Error('private field1.key');return n===1?page(['1'],'next'):page(['2']);});
 await h.receiver.loadFirst();await assert.rejects(h.receiver.loadMore());assert.equal(h.calls.length,2);
 assert.equal(h.receiver.getSnapshot().status,'error');assert.deepEqual(h.receiver.getSnapshot().items.map(x=>x.productId),['1']);
 assert.equal(JSON.stringify(h.receiver.getSnapshot()).includes('private'),false);await h.receiver.loadMore();assert.equal(h.calls[2].afterToken,'next');assert.equal(h.receiver.getSnapshot().complete,true);
});
test('duplicate or backward row across pages rejects the whole new page, retaining prior rows',async()=>{
 for(const ids of [['1'],['2','3']]){let n=0;const h=setup(async()=>++n===1?page(['3'],'next'):page(ids));
  await h.receiver.loadFirst();await assert.rejects(h.receiver.loadMore());assert.deepEqual(h.receiver.getSnapshot().items.map(x=>x.productId),['3']);assert.equal(h.receiver.getSnapshot().complete,false);
 }
});
test('repeated token and token cycle cannot create an endless page loop',async()=>{
 let n=0;const h=setup(async()=>++n===1?page(['1'],'A'):n===2?page(['2'],'B'):page(['3'],'A'));
 await h.receiver.loadFirst();await h.receiver.loadMore();await assert.rejects(h.receiver.loadMore());assert.deepEqual(h.receiver.getSnapshot().items.map(x=>x.productId),['1','2']);
 const repeated=setup(async()=>page(['1'],'same'));await repeated.receiver.loadFirst();await assert.rejects(repeated.receiver.loadMore());assert.equal(repeated.calls.length,2);
});
test('malformed next page is rejected before partially appending valid rows',async()=>{
 let n=0;const h=setup(async()=>{if(++n===1)return page(['1'],'next');const p=page(['2','3']);p.items[1].masterRevision='bad';return p;});
 await h.receiver.loadFirst();await assert.rejects(h.receiver.loadMore());assert.deepEqual(h.receiver.getSnapshot().items.map(x=>x.productId),['1']);
});
test('reload retains prior display while waiting but successful first page replaces rather than appends old rows',async()=>{
 const d=deferred();let n=0;const h=setup(()=>++n===1?Promise.resolve(page(['2'])):d.promise);
 await h.receiver.loadFirst();const p=h.receiver.loadFirst();assert.equal(h.receiver.getSnapshot().status,'loading');assert.equal(h.receiver.getSnapshot().complete,false);
 assert.deepEqual(h.receiver.getSnapshot().items.map(x=>x.productId),['2']);d.resolve(page(['1'],'fresh'));await p;
 assert.deepEqual(h.receiver.getSnapshot().items.map(x=>x.productId),['1']);assert.equal(h.calls[1].afterToken,null);
});
test('concurrent and reentrant page load has one flight and never fetches the next page implicitly',async()=>{
 const d=deferred(),h=setup(()=>d.promise);let reentrant;
 h.receiver.subscribe(()=>{if(h.receiver.getSnapshot().status==='loading')reentrant=h.receiver.loadFirst();});
 const a=h.receiver.loadFirst(),b=h.receiver.loadFirst();assert.strictEqual(a,b);assert.strictEqual(a,reentrant);
 d.resolve(page(['1'],'next'));await a;assert.equal(h.calls.length,1);
});
test('qualification invalidation fences a late page and cannot attach it to a new owner',async()=>{
 const d=deferred(),h=setup(()=>d.promise);const p=h.receiver.loadFirst();await Promise.resolve();assert.equal(h.calls.length,1);
 h.receiver.invalidate();d.resolve(page(['1']));await assert.rejects(p);assert.equal(h.receiver.getSnapshot().items.length,0);await assert.rejects(h.receiver.loadFirst());
});
test('missing first page or empty nonnull token fails explicitly, not as an empty successful catalog',async()=>{
 const h=setup(async()=>page(['1']));await assert.rejects(h.receiver.loadMore());assert.equal(h.calls.length,0);
 const bad=setup(async()=>page(['1'],''));await assert.rejects(bad.receiver.loadFirst());assert.equal(bad.receiver.getSnapshot().status,'error');assert.equal(bad.receiver.getSnapshot().complete,false);
});
test('subscriber failures cannot turn an accepted page into a false failed or mutable display',async()=>{
 const h=setup(async()=>page(['1']));h.receiver.subscribe(()=>{throw Error('consumer');});await h.receiver.loadFirst();assert.equal(h.receiver.getSnapshot().status,'ready');
 assert.throws(()=>{h.receiver.getSnapshot().items.push(item('2'));});
});
