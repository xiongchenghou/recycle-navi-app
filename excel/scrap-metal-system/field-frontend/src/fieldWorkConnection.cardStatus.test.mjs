import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createFieldWorkConnection} from './fieldWorkConnection.mjs';
import {workSummariesToVisits} from './fieldViewModels.mjs';
import {visitState,bubbleLines} from './visitState.mjs';

const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const row=(n,seq=20)=>({...structuredClone(fixture.kernel.result.summary),workId:id(n),callNumber:n,epoch:2,seq});
function view(workId,seq=20,part='complete',version=2){
 const v=structuredClone(fixture),k=v.kernel.result;
 v.workId=k.workId=k.state.workId=k.summary.workId=workId;
 v.atCursor.seq=k.cursor.seq=k.state.seq=k.summary.seq=seq;
 k.state.lines={};k.leases=[];v.fieldState.sourceStates=[];v.readingSources=[];
 v.fieldState.fieldPart={status:part,version,changedAtCursor:{epoch:2,seq}};
 return v;
}
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(reader){
 let status='paired',error=null;const listeners=new Set(),calls=[];let writes=0;
 const makeClient=read=>({readWorks:async()=>({items:[],nextToken:null}),readSnapshotV2:c=>{calls.push(structuredClone(c));return read(c);},
  prepare(){writes++;throw Error('must not write');},send(){writes++;throw Error('must not write');},queryOutcome(){writes++;throw Error('must not query a business write');}});
 let client=makeClient(reader);
 const session={getSnapshot:()=>({status,error}),getWorkClient:()=>client,subscribe:f=>{listeners.add(f);return()=>listeners.delete(f);}};
 const connection=createFieldWorkConnection({session});
 const get=()=>{assert.equal(typeof connection.getWorkCardStatusController,'function','connection must expose a qualified read-only card status receiver');return connection.getWorkCardStatusController();};
 return{connection,get,calls,writes:()=>writes,set(next,read=null,nextError=null){status=next;error=nextError;if(read)client=makeClient(read);for(const f of listeners)f();}};
}
const cards=receiver=>receiver.getSnapshot().byWork;
const project=(receiver,items,extra={})=>workSummariesToVisits(items,{cardStates:cards(receiver),...extra});

// Break: relying on sentWorks memory instead of the qualified server fieldPart after a fresh connection.
test('fresh qualification displays authoritative complete with no send button despite empty local sent memory',async()=>{
 const h=setup(c=>Promise.resolve(view(c.workId))),receiver=h.get(),items=[row(1)];
 assert.strictEqual(h.connection.getWorkListController().getCardStatusController(),receiver);
 assert.equal(h.calls.length,0,'construction/subscription does not read');
 await receiver.load(items);
 assert.deepEqual(h.calls,[{workId:id(1),minCursor:{epoch:2,seq:20}}]);
 const [v]=project(receiver,items,{cargoByWork:{[id(1)]:[{name:'鉄',value:74,unit:'kg'}]}});
 assert.equal(visitState(v,'field').label,'内場へ送信済み');assert.equal(bubbleLines(v,'field','2026-10-05').state,'内場へ送信済み');
 assert.equal(v.sendable,false);assert.equal(h.writes(),0);
 assert.ok(!JSON.stringify(receiver.getSnapshot()).includes('kernel'),'public card state carries no whole work or private capability');
});
test('a newer weighing version removes sent state and local draft flags do not rename the business stage',async()=>{
 const h=setup(c=>Promise.resolve(view(c.workId,c.minCursor.seq,c.minCursor.seq===20?'complete':'weighing',c.minCursor.seq===20?2:3))),r=h.get();
 await r.load([row(1)]);await r.load([row(1,21)]);
 const [v]=project(r,[row(1,21)],{inProgressByWork:{[id(1)]:1},cargoByWork:{[id(1)]:[{name:'鉄',value:74,unit:'kg'}]}});
 assert.equal(visitState(v,'field').label,'現場作業中');assert.equal(bubbleLines(v,'field','2026-10-05').state,'現場作業中');assert.equal(v.sendable,true);
});
test('a late old-cursor response is not published after the list floor advances; requests for one work merge',async()=>{
 const a=defer(),b=defer();const h=setup(()=>h.calls.length===1?a.promise:b.promise),r=h.get();
 const first=r.load([row(1)]);await tick();const advanced=r.load([row(1,21)]);
 a.resolve(view(id(1)));await tick();
 assert.notEqual(cards(r)[id(1)].status,'ready','the old completed cut must not flash as authoritative');
 assert.deepEqual(h.calls.map(c=>c.minCursor.seq),[20,21]);
 b.resolve(view(id(1),21,'weighing',3));await Promise.all([first,advanced]);
 assert.equal(cards(r)[id(1)].fieldPartStatus,'weighing');assert.equal(cards(r)[id(1)].atCursor.seq,21);
});
test('same-floor reads merge and total concurrency is bounded to two without render-driven polling',async()=>{
 const waits=new Map();let active=0,maximum=0;
 const h=setup(c=>{active++;maximum=Math.max(maximum,active);const d=defer();waits.set(c.workId,d);return d.promise.finally(()=>active--);}),r=h.get();
 const items=[1,2,3,4,5].map(n=>row(n));const pending=r.load(items);
 const repeated=Array.from({length:20},()=>r.load(structuredClone(items)));await tick();assert.equal(h.calls.length,2);
 for(let n=1;n<=5;n++){await tick();waits.get(id(n)).resolve(view(id(n)));}
 await Promise.all([pending,...repeated]);assert.equal(maximum,2);assert.equal(h.calls.length,5);
 await r.load(structuredClone(items));assert.equal(h.calls.length,5,'a settled same-floor render uses verified cache');
});
test('qualification replacement clears and fences old cards and late responses cannot poison the new receiver',async()=>{
 const d=defer(),h=setup(()=>d.promise),old=h.get(),pending=old.load([row(1)]);await tick();
 h.set('paired',c=>Promise.resolve(view(c.workId,21,'weighing',3)));const fresh=h.get();
 assert.notStrictEqual(fresh,old);assert.deepEqual(Object.keys(cards(old)),[]);
 await fresh.load([row(1,21)]);d.resolve(view(id(1)));await assert.rejects(pending);
 assert.equal(cards(fresh)[id(1)].fieldPartStatus,'weighing');assert.deepEqual(Object.keys(cards(old)),[]);
});
test('failed or leaving qualification provides no card-status capability and sends no queued read',async()=>{
 const h=setup(c=>Promise.resolve(view(c.workId)));h.set('paired',null,'FIELD_QUALIFICATION_FAILED');assert.equal(h.get(),null);
 h.set('leaving');assert.equal(h.get(),null);assert.equal(h.calls.length,0);
});
test('a same-client qualification failure clears already verified evidence and fences queued reads',async()=>{
 const h=setup(c=>Promise.resolve(view(c.workId))),r=h.get();await r.load([row(1)]);
 h.set('paired',null,'FIELD_QUALIFICATION_FAILED');assert.equal(h.get(),null);assert.deepEqual(Object.keys(cards(r)),[]);
 await assert.rejects(r.load([row(2)]));assert.equal(h.calls.length,1);
});
test('read failure is explicitly unknown, has a retry outlet, does not switch the current work and makes no business write',async()=>{
 let fail=false;const h=setup(c=>fail?Promise.reject(Error('secret credential detail')):Promise.resolve(view(c.workId))),parent=h.connection.getController();
 await parent.openWork(row(9));const current=parent.getSnapshot().workId;fail=true;const r=h.get();
 await assert.rejects(r.load([row(1)]));const [v]=project(r,[row(1)],{cargoByWork:{[id(1)]:[{name:'鉄',value:74,unit:'kg'}]}});
 assert.equal(bubbleLines(v,'field','2026-10-05').state,'状態未確認');assert.equal(v.sendable,false);
 assert.equal(parent.getSnapshot().workId,current);assert.equal(h.writes(),0);assert.ok(!JSON.stringify(r.getSnapshot()).includes('secret'));
 const count=h.calls.length;await assert.rejects(r.load([row(1)]));assert.equal(h.calls.length,count,'failure is not retried by a render');
 fail=false;await r.retry([row(1)]);assert.equal(cards(r)[id(1)].status,'ready');assert.equal(parent.getSnapshot().workId,current);
});
test('a response below the requested list cursor and a regressed fieldPart version fail closed',async()=>{
 let seq=19,version=2;const h=setup(c=>Promise.resolve(view(c.workId,seq,'complete',version))),r=h.get();
 await assert.rejects(r.load([row(1)]));assert.equal(cards(r)[id(1)].status,'error');
 seq=20;await r.retry([row(1)]);seq=21;version=1;await assert.rejects(r.load([row(1,21)]));
 assert.equal(cards(r)[id(1)].status,'error');assert.equal(cards(r)[id(1)].fieldPartVersion,2,'keep the last verified evidence, not a lower part version');
});
test('qualified lifecycle evidence cannot reopen a reviewing work in the same epoch or revive a final work',async()=>{
 let lifecycle='open';const h=setup(c=>{const v=view(c.workId,c.minCursor.seq);v.kernel.result.state.lifecycle=v.kernel.result.summary.lifecycle=lifecycle;return Promise.resolve(v);}),r=h.get();
 await assert.rejects(r.load([{...row(1),lifecycle:'reviewing'}]),'a qualified reviewing list floor fences same-epoch open');
 lifecycle='final';await r.retry([row(1)]);assert.equal(cards(r)[id(1)].lifecycle,'final');
 lifecycle='open';await assert.rejects(r.load([row(1,21)]),'a later cursor cannot revive already final evidence');
 assert.equal(cards(r)[id(1)].lifecycle,'final');assert.equal(cards(r)[id(1)].status,'error');
});
test('leaving qualification rejects pending cards and prevents queued work reads from starting',async()=>{
 const waits=[],h=setup(()=>{const d=defer();waits.push(d);return d.promise;}),r=h.get();
 const pending=assert.rejects(r.load([1,2,3,4].map(n=>row(n))));await tick();assert.equal(h.calls.length,2);
 h.set('leaving');await pending;waits.forEach((d,i)=>d.resolve(view(id(i+1))));await tick();
 assert.equal(h.calls.length,2);assert.deepEqual(Object.keys(cards(r)),[]);assert.equal(h.writes(),0);
});
