import test from 'node:test';
import assert from 'node:assert/strict';
import { topItems } from './fieldItemUsage.mjs';
import * as usage from './fieldItemUsage.mjs';

const items = ['a', 'b', 'c', 'd'].map((name, i) => ({ productId: String(i + 1), name, unitCode: 'kg' }));
test('most used first, ties and unused in catalog order, capped at n', () => {
  assert.deepEqual(topItems(items, { 3: 5, 2: 5, 4: 1 }, 3).map(i => i.name), ['b', 'c', 'd']);
});
test('no usage data: the first catalog items; items without a unit are never offered', () => {
  assert.deepEqual(topItems([{ productId: '9', name: 'x', unitCode: '' }, ...items], {}, 2).map(i => i.name), ['a', 'b']);
  assert.deepEqual(topItems(undefined, {}), []);
});

const recentKey='jinwa-field-recent-items-v1',countKey='jinwa-field-item-usage-v1';
function storage(t,initial={}){
 const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),values=new Map(Object.entries(initial));
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)}});
 t.after(()=>old?Object.defineProperty(globalThis,'localStorage',old):delete globalThis.localStorage);
 return values;
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('recent has no fabricated history from legacy counts or catalog order',t=>{
 storage(t,{[countKey]:JSON.stringify({'1':100})});
 assert.equal(typeof usage.readRecentItemIds,'function','a separate local recent history is available');
 assert.deepEqual(usage.readRecentItemIds(),[]);assert.deepEqual(usage.recentItems(items),[]);
 assert.deepEqual(usage.readItemUsage(),{'1':100});
});
test('recent stores only eight unique successful product IDs in last-use order',t=>{
 const values=storage(t,{[countKey]:JSON.stringify({'1':100})});
 assert.equal(typeof usage.rememberRecentItem,'function');
 for(let i=1;i<=10;i++)usage.rememberRecentItem(String(i));
 usage.rememberRecentItem('5');usage.rememberRecentItem('');usage.rememberRecentItem(null);
 assert.deepEqual(usage.readRecentItemIds(),['5','10','9','8','7','6','4','3']);
 assert.deepEqual(JSON.parse(values.get(recentKey)),['5','10','9','8','7','6','4','3']);
 assert.deepEqual(JSON.parse(values.get(countKey)),{'1':100},'the legacy count store is not migrated or changed');
});
test('recent resolves current catalog references and excludes removed or unitless IDs',t=>{
 const values=storage(t,{[recentKey]:JSON.stringify(['3','gone','3',7,'','2','1'])});
 assert.equal(typeof usage.recentItems,'function');
 const catalog=[items[0],{...items[1],unitCode:null},items[2]];
 assert.deepEqual(usage.readRecentItemIds(),['3','gone','2','1']);
 const recent=usage.recentItems(catalog);assert.deepEqual(recent,[items[2],items[0]]);assert.equal(recent[0],items[2]);
 values.set(recentKey,'bad json');assert.deepEqual(usage.readRecentItemIds(),[]);
 values.set(recentKey,JSON.stringify({'1':100}));assert.deepEqual(usage.readRecentItemIds(),[]);
 assert.deepEqual(usage.recentItems(undefined,['1']),[]);
});
test('recent observes the original successful result, never false, undefined or rejected results',async t=>{
 storage(t);assert.equal(typeof usage.rememberSuccessfulItemSelection,'function');
 assert.equal(usage.rememberSuccessfulItemSelection(false,'1'),false);
 assert.equal(usage.rememberSuccessfulItemSelection(undefined,'2'),undefined);
 const refused=Promise.reject(new Error('original refusal'));
 assert.equal(usage.rememberSuccessfulItemSelection(refused,'3'),refused);
 await flush();assert.deepEqual(usage.readRecentItemIds(),[]);
 let accept;const pending=new Promise(resolve=>{accept=resolve;});
 assert.equal(usage.rememberSuccessfulItemSelection(pending,'4',()=>true),pending,'the original action return value is preserved');
 await flush();assert.deepEqual(usage.readRecentItemIds(),[],'queued or pending is not success');
 accept(true);await flush();assert.deepEqual(usage.readRecentItemIds(),['4'],'the captured successful product is used');
 usage.rememberSuccessfulItemSelection(true,'1',()=>true);await flush();assert.deepEqual(usage.readRecentItemIds(),['1','4']);
});
test('local storage failure never changes an original successful selection result',async t=>{
 storage(t);assert.equal(typeof usage.rememberSuccessfulItemSelection,'function');
 globalThis.localStorage.getItem=()=>{throw new Error('storage unavailable');};
 globalThis.localStorage.setItem=()=>{throw new Error('storage unavailable');};
 assert.deepEqual(usage.readRecentItemIds(),[]);assert.doesNotThrow(()=>usage.rememberRecentItem('1'));
 const accepted=Promise.resolve(true);assert.equal(usage.rememberSuccessfulItemSelection(accepted,'1',()=>true),accepted);
 assert.equal(await accepted,true);await flush();
});

test('an accepted local intent is not recent without captured controller confirmation',async t=>{
 storage(t);usage.rememberSuccessfulItemSelection(true,'1');
 usage.rememberSuccessfulItemSelection(Promise.resolve(true),'2',()=>false);
 usage.rememberSuccessfulItemSelection(true,'3',()=>{throw new Error('retired controller');});
 await flush();assert.deepEqual(usage.readRecentItemIds(),[]);
 let resolve;const result=new Promise(ok=>{resolve=ok;});let confirmed=true;
 usage.rememberSuccessfulItemSelection(result,'4',()=>confirmed);confirmed=false;resolve(true);
 await flush();assert.deepEqual(usage.readRecentItemIds(),[],'a later changed controller cannot qualify the old result');
});
